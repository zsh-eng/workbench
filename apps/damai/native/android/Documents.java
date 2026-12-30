package app.zsheng.damai;

import android.content.ContentResolver;
import android.database.Cursor;
import android.net.Uri;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.Closeable;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.IOException;
import java.io.OutputStream;
import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** A single Storage Access Framework selection. Used only on a serial executor. */
final class Documents implements Closeable {
    private static final int CHUNK = 192 * 1024;
    private static final Set<String> SKIP = new HashSet<>(Arrays.asList(
            "node_modules", "__pycache__"));
    private static final String[] COLUMNS = {
        Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE,
        Document.COLUMN_LAST_MODIFIED, Document.COLUMN_SIZE
    };

    private static final class Item {
        final Uri uri;
        final String path;
        final String mime;
        final long modified, size, limit;

        Item(Uri uri, String path, String mime, long modified, long size) {
            this.uri = uri;
            this.path = path;
            this.mime = mime;
            this.modified = modified;
            this.size = size;
            String lower = path.toLowerCase(java.util.Locale.ROOT);
            boolean text = lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
            this.limit = (text ? 8 : 128) * 1024 * 1024;
        }
    }

    private final ContentResolver resolver;
    private final File cache;
    private final ArrayDeque<Item> pending = new ArrayDeque<>();
    private final Set<Uri> directories = new HashSet<>();
    private final byte[] buffer = new byte[CHUNK];
    private Item item;
    private long received;
    private InputStream input;
    private File staged;
    private FileOutputStream output;
    private String filename;

    Documents(ContentResolver resolver, File cache) {
        this.resolver = resolver;
        this.cache = cache;
    }

    void select(List<Uri> urls, boolean folder) throws IOException {
        close();
        for (Uri url : urls) {
            if (!ContentResolver.SCHEME_CONTENT.equals(url.getScheme())) throw new IOException("Invalid document.");
            Uri root = folder
                ? DocumentsContract.buildDocumentUriUsingTree(url, DocumentsContract.getTreeDocumentId(url))
                : url;
            list(root, "", false);
        }
    }

    // Provider IDs are opaque. Resolve children through DocumentsContract instead
    // of interpreting IDs as OS paths or requesting persistent storage access.
    private void list(Uri parent, String prefix, boolean children) throws IOException {
        Uri query = children ? DocumentsContract.buildChildDocumentsUriUsingTree(
            parent, DocumentsContract.getDocumentId(parent)) : parent;
        try (Cursor rows = resolver.query(query, COLUMNS, null, null, null)) {
            if (rows == null) throw new IOException("The selected document is unavailable.");
            if (rows.getExtras().getBoolean(DocumentsContract.EXTRA_LOADING, false)) {
                throw new IOException("The file provider is still loading. Try again after the folder is available.");
            }
            while (rows.moveToNext()) {
                String name = rows.getString(1);
                if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\") ||
                    name.indexOf('\0') >= 0) throw new IOException("The file provider returned an invalid name.");
                if (name.startsWith(".")) continue;
                String mime = rows.getString(2);
                if (Document.MIME_TYPE_DIR.equals(mime) && SKIP.contains(name)) continue;
                Uri url = children ? DocumentsContract.buildDocumentUriUsingTree(parent, rows.getString(0)) : parent;
                pending.addLast(new Item(url, prefix + name, mime != null ? mime : LocalSite.mime(name),
                                         rows.getLong(3), rows.isNull(4) ? -1 : rows.getLong(4)));
            }
        }
    }

    private void advance() throws IOException {
        while (!pending.isEmpty()) {
            Item next = pending.removeFirst();
            if (Document.MIME_TYPE_DIR.equals(next.mime)) {
                if (directories.add(next.uri)) list(next.uri, next.path + "/", true);
            } else {
                item = next;
                received = 0;
                if (item.size > item.limit) return;
                input = resolver.openInputStream(item.uri);
                if (input == null) throw new IOException("Cannot open " + item.path);
                break;
            }
        }
    }

    JSONObject read() throws IOException, JSONException {
        JSONArray parts = new JSONArray();
        int remaining = CHUNK;
        while (remaining > 0 && parts.length() < 128) {
            if (item == null) advance();
            if (item == null) break;
            if (item.size > item.limit) {
                parts.put(problem(item.size, "File exceeds the import limit."));
                item = null;
                continue;
            }
            int n = input.read(buffer, 0, remaining);
            received += Math.max(0, n);
            if (received > item.limit || (n < 0 && item.size >= 0 && item.size != received)) {
                parts.put(problem(received, "The file changed during import. Try again."));
                input.close();
                input = null;
                item = null;
                continue;
            }
            boolean more = n > 0;
            parts.put(new JSONObject().put("path", item.path).put("modified", item.modified)
                .put("type", item.mime).put("more", more)
                .put("data", more ? Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP) : ""));
            if (more) remaining -= n;
            else {
                input.close();
                input = null;
                item = null;
            }
        }
        return new JSONObject().put("parts", parts).put("done", pending.isEmpty() && input == null);
    }

    private JSONObject problem(long size, String description) throws JSONException {
        return new JSONObject().put("path", item.path).put("modified", item.modified)
            .put("type", item.mime).put("size", size).put("error", description);
    }

    void begin(String name) throws IOException {
        if (name.isEmpty() || name.startsWith(".") || name.contains("/") || name.contains("\\") ||
            name.indexOf('\0') >= 0) throw new IOException("Choose a valid file name.");
        close();
        filename = name;
        staged = File.createTempFile("damai-export-", ".tmp", cache);
        output = new FileOutputStream(staged);
    }

    void write(String base64) throws IOException {
        byte[] bytes = Base64.decode(base64, Base64.NO_WRAP);
        if (output == null || bytes.length > CHUNK) throw new IOException("Invalid export block.");
        output.write(bytes);
    }

    String finish() throws IOException {
        if (output == null) throw new IOException("No active export.");
        output.close();
        output = null;
        return filename;
    }

    void save(Uri destination) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(destination.getScheme())) {
            throw new IOException("Invalid export destination.");
        }
        try (InputStream from = new FileInputStream(staged);
             OutputStream to = resolver.openOutputStream(destination, "wt")) {
            if (to == null) throw new IOException("The file provider did not allow writing.");
            int n;
            while ((n = from.read(buffer)) != -1) to.write(buffer, 0, n);
        }
    }

    @Override public void close() {
        pending.clear();
        directories.clear();
        item = null;
        try {
            if (input != null) input.close();
            if (output != null) output.close();
        } catch (IOException ignored) {
            // Errors from an explicit save have already reached the import/export UI.
        }
        input = null;
        output = null;
        if (staged != null) staged.delete();
        staged = null;
    }
}
