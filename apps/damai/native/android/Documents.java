package app.zsheng.damai;

import android.content.ClipData;
import android.content.ContentResolver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.database.Cursor;
import android.graphics.Bitmap;
import android.graphics.ImageDecoder;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.os.Process;
import android.provider.DocumentsContract;
import android.provider.DocumentsContract.Document;
import android.provider.MediaStore;
import android.provider.OpenableColumns;
import android.system.ErrnoException;
import android.system.Os;
import android.system.OsConstants;
import android.system.StructStat;
import android.util.Base64;
import android.util.Size;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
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
    static final int MAX_PHOTOS = 12;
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
        final long modified, size, limit, takenAt;
        final boolean photo;

        Item(Uri uri, String path, String mime, long modified, long size) {
            this(uri, path, mime, modified, size, false, 0);
        }

        Item(Uri uri, String path, String mime, long modified, long size, boolean photo, long takenAt) {
            this.photo = photo;
            this.takenAt = takenAt;
            this.uri = uri;
            this.path = path;
            this.mime = mime;
            this.modified = modified;
            this.size = size;
            String lower = path.toLowerCase(java.util.Locale.ROOT);
            boolean text = lower.endsWith(".md") || lower.endsWith(".markdown") || lower.endsWith(".txt");
            this.limit = (photo ? 32 : text ? 8 : 128) * 1024 * 1024;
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
    private boolean journalExport;
    private long exportSize;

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

    private static long number(Cursor row, String column, long fallback) {
        int index = row.getColumnIndex(column);
        return index < 0 || row.isNull(index) ? fallback : row.getLong(index);
    }

    private static void requireDocument(Context context, Uri uri, int permission) throws IOException {
        if (uri == null || !ContentResolver.SCHEME_CONTENT.equals(uri.getScheme()) ||
            uri.getUserInfo() != null || DocumentsContract.isTreeUri(uri) ||
            !DocumentsContract.isDocumentUri(context, uri) ||
            context.checkUriPermission(uri, Process.myPid(), Process.myUid(), permission)
                != PackageManager.PERMISSION_GRANTED) throw new IOException("Invalid document.");
    }

    // Restore and Save select one document. A provider may repeat that
    // selection in ClipData, but neither representation takes precedence.
    static Uri singleDocument(Intent data) throws IOException {
        Uri direct = data.getData();
        ClipData clip = data.getClipData();
        if (clip == null && direct != null) return direct;
        int count = clip == null ? 0 : clip.getItemCount();
        return singleClip(direct, count, count == 1 ? clip.getItemAt(0).getUri() : null);
    }

    static <T> T singleClip(T direct, int count, T selected) throws IOException {
        if (count != 1 || selected == null || (direct != null && !direct.equals(selected)))
            throw new IOException("Choose one document.");
        return selected;
    }

    // Never pass arbitrary intent URIs (including private camera content)
    // into Chromium. Require one explicit SAF grant and a regular local file.
    Uri journalBackup(Context context, Intent data) throws IOException {
        Uri uri = singleDocument(data);
        requireDocument(context, uri, Intent.FLAG_GRANT_READ_URI_PERMISSION);
        long reported = backupMetadata(uri);
        try (ParcelFileDescriptor file = resolver.openFileDescriptor(uri, "r")) {
            long size = regularSize(file);
            if (size <= 0 || (reported >= 0 && size != reported)) throw new IOException("Invalid backup size.");
        }
        return uri;
    }

    private static long regularSize(ParcelFileDescriptor file) throws IOException {
        if (file == null) throw new IOException("Choose a regular local file.");
        try {
            StructStat stat = Os.fstat(file.getFileDescriptor());
            if (!OsConstants.S_ISREG(stat.st_mode)) throw new IOException("Choose a regular local file.");
            return stat.st_size;
        } catch (ErrnoException error) {
            throw new IOException("Couldn’t check the backup file.", error);
        }
    }

    static void requireBackupName(String name) throws IOException {
        if (name == null || name.startsWith(".") || name.contains("/") || name.contains("\\") ||
            name.indexOf('\0') >= 0 || !name.toLowerCase(java.util.Locale.ROOT).endsWith(".tar")) {
            throw new IOException("Choose a visible file with a .tar extension.");
        }
    }

    private long backupMetadata(Uri uri) throws IOException {
        String[] columns = { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE,
                             Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS };
        try (Cursor row = resolver.query(uri, columns, null, null, null)) {
            if (row == null || !row.moveToFirst() || row.getCount() != 1 ||
                Document.MIME_TYPE_DIR.equals(row.getString(2)) ||
                (row.getInt(3) & Document.FLAG_VIRTUAL_DOCUMENT) != 0) throw new IOException("Invalid backup.");
            requireBackupName(row.getString(0));
            return row.isNull(1) ? -1 : row.getLong(1);
        }
    }

    void photos(List<Uri> urls, boolean camera) throws IOException {
        close();
        if (urls.size() > MAX_PHOTOS) throw new IOException("Choose up to 12 photos at a time.");
        for (Uri url : urls) {
            if (!ContentResolver.SCHEME_CONTENT.equals(url.getScheme())) throw new IOException("Invalid photo.");
            try (Cursor row = resolver.query(url, null, null, null, null)) {
                if (row == null || !row.moveToFirst()) throw new IOException("This photo is unavailable.");
                int index = row.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                String name = index < 0 ? null : row.getString(index);
                long takenAt = camera ? System.currentTimeMillis() : number(row, MediaStore.MediaColumns.DATE_TAKEN, 0);
                if (camera) name = "Camera-" + takenAt + ".jpg";
                if (name == null || name.isEmpty() || name.contains("/") || name.contains("\\") ||
                    name.indexOf('\0') >= 0) throw new IOException("Invalid photo name.");
                String mime = resolver.getType(url);
                if (mime == null || mime.equals("application/octet-stream")) mime = LocalSite.mime(name);
                if (!mime.startsWith("image/") || mime.equals("image/svg+xml")) throw new IOException("Choose a photo.");
                long size = number(row, OpenableColumns.SIZE, -1);
                if (size == 0) throw new IOException("This photo is empty. Choose another photo.");
                long modified = number(row, Document.COLUMN_LAST_MODIFIED, takenAt);
                pending.addLast(new Item(url, name, mime, modified, size, true, takenAt));
            }
        }
    }

    // Chromium may not decode HEIC. Supply a bounded, orientation-aware JPEG
    // alongside the unmodified original. Never put this preview in the vault as the source file.
    private void preview(Item photo, JSONObject part) throws JSONException {
        if (!"image/heic".equals(photo.mime) && !"image/heif".equals(photo.mime)) return;
        try {
            ImageDecoder.Source source = ImageDecoder.createSource(resolver, photo.uri);
            Size[] original = new Size[1];
            Bitmap bitmap = ImageDecoder.decodeBitmap(source, (decoder, info, ignored) -> {
                original[0] = info.getSize();
                int w = original[0].getWidth(), h = original[0].getHeight();
                float ratio = Math.min(1f, 960f / Math.max(w, h));
                decoder.setTargetSize(Math.max(1, Math.round(w * ratio)), Math.max(1, Math.round(h * ratio)));
                decoder.setAllocator(ImageDecoder.ALLOCATOR_SOFTWARE);
            });
            try {
                ByteArrayOutputStream output = new ByteArrayOutputStream();
                for (int quality : new int[] { 82, 62, 40, 20 }) {
                    output.reset();
                    if (bitmap.compress(Bitmap.CompressFormat.JPEG, quality, output) && output.size() <= CHUNK) {
                        part.put("width", original[0].getWidth()).put("height", original[0].getHeight())
                            .put("preview", Base64.encodeToString(output.toByteArray(), Base64.NO_WRAP));
                        return;
                    }
                }
            } finally {
                bitmap.recycle();
            }
        } catch (IOException | RuntimeException ignored) {
            // The browser still gets the original and can try its own decoder.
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
                parts.put(problem(item.size, item.photo ? "Each photo can be up to 32 MiB." : "File exceeds the import limit."));
                item = null;
                continue;
            }
            int n = input.read(buffer, 0, remaining);
            received += Math.max(0, n);
            if (received > item.limit || (n < 0 && item.size >= 0 && item.size != received)) {
                parts.put(problem(received, item.photo && received > item.limit ?
                    "Each photo can be up to 32 MiB." : "The file changed during import. Try again."));
                input.close();
                input = null;
                item = null;
                continue;
            }
            boolean more = n > 0;
            JSONObject part = new JSONObject().put("path", item.path).put("modified", item.modified)
                .put("type", item.mime).put("more", more)
                .put("data", more ? Base64.encodeToString(buffer, 0, n, Base64.NO_WRAP) : "");
            parts.put(part);
            if (more) remaining -= n;
            else {
                input.close();
                input = null;
                if (item.photo) {
                    if (item.takenAt > 0) part.put("takenAt", item.takenAt);
                    preview(item, part);
                }
                item = null;
            }
            // A photo's final message may carry a full chunk of preview bytes.
            if ((item != null && item.photo) || part.has("preview")) break;
        }
        return new JSONObject().put("parts", parts).put("done", pending.isEmpty() && input == null);
    }

    private JSONObject problem(long size, String description) throws JSONException {
        return new JSONObject().put("path", item.path).put("modified", item.modified)
            .put("type", item.mime).put("size", size).put("error", description);
    }

    void begin(String name, boolean journalBackup) throws IOException {
        if (name.isEmpty() || name.startsWith(".") || name.contains("/") || name.contains("\\") ||
            name.indexOf('\0') >= 0) throw new IOException("Choose a valid file name.");
        if (journalBackup) requireBackupName(name);
        close();
        filename = name;
        journalExport = journalBackup;
        staged = File.createTempFile("damai-export-", ".tmp", cache);
        output = new FileOutputStream(staged);
    }

    void write(String base64) throws IOException {
        byte[] bytes = Base64.decode(base64, Base64.NO_WRAP);
        if (output == null || bytes.length > CHUNK) throw new IOException("Invalid export block.");
        output.write(bytes);
    }

    String finish(long expected) throws IOException {
        if (output == null) throw new IOException("No active export.");
        output.close();
        output = null;
        if (expected < 0 || (journalExport && expected == 0) || staged.length() != expected)
            throw new IOException("The export was interrupted.");
        exportSize = expected;
        return filename;
    }

    void save(Context context, Uri destination) throws IOException {
        if (!ContentResolver.SCHEME_CONTENT.equals(destination.getScheme())) {
            throw new IOException("Invalid export destination.");
        }
        if (journalExport) {
            // ACTION_CREATE_DOCUMENT should supply a new, empty file. Open
            // without truncation so a faulty provider cannot destroy an old backup.
            requireDocument(context, destination, Intent.FLAG_GRANT_WRITE_URI_PERMISSION);
            // EXTRA_TITLE is only a suggestion. Check the actual provider name
            // using the same rules as Restore before writing any private bytes.
            if (backupMetadata(destination) > 0) throw new IOException("Choose a new empty local file.");
            try (InputStream from = new FileInputStream(staged);
                 ParcelFileDescriptor file = resolver.openFileDescriptor(destination, "rw")) {
                if (regularSize(file) != 0) throw new IOException("Choose a new empty local file.");
                try (FileOutputStream stream = new ParcelFileDescriptor.AutoCloseOutputStream(file)) {
                    writeBackup(from, stream, exportSize);
                }
            }
        } else {
            try (InputStream from = new FileInputStream(staged);
                 OutputStream to = resolver.openOutputStream(destination, "wt")) {
                if (to == null) throw new IOException("The file provider did not allow writing.");
                copyTo(from, to, exportSize);
            }
        }
    }

    void writeBackup(InputStream from, FileOutputStream to, long expected) throws IOException {
        if (expected <= 0 || to.getChannel().size() != 0 || to.getChannel().position() != 0)
            throw new IOException("Choose a new empty local file.");
        try {
            copyTo(from, to, expected);
            to.getFD().sync();
            if (to.getChannel().size() != expected) throw new IOException("The backup was not fully written.");
        } catch (IOException | RuntimeException failure) {
            // Only clear this open, previously empty file. Never reopen the
            // provider URI or remove a document the user may have replaced.
            try {
                to.getChannel().truncate(0);
                to.getFD().sync();
                if (to.getChannel().size() != 0) throw new IOException("Incomplete cleanup.");
            } catch (IOException | RuntimeException cleanup) {
                throw new IOException("Couldn’t clear the partial backup. Check the selected file.", cleanup);
            }
            throw failure;
        }
    }

    private void copyTo(InputStream from, OutputStream to, long expected) throws IOException {
        long copied = 0;
        int n;
        while ((n = from.read(buffer)) != -1) {
            to.write(buffer, 0, n);
            copied += n;
        }
        if (copied != expected) throw new IOException("The export was interrupted.");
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
