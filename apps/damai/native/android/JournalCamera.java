package app.zsheng.damai;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;

/** One private cache file, shared with the system camera via a temporary URI grant. */
public final class JournalCamera extends ContentProvider {
    private static final Uri BASE = Uri.parse("content://app.zsheng.damai.journal-camera");
    static final int GRANT = Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION;
    private static final String NAME = "photo-[0-9]+\\.jpg";

    private static File directory(Context context) {
        return new File(context.getCacheDir(), "journal-camera");
    }

    static Uri create(Context context) throws IOException {
        File folder = directory(context);
        if (!folder.mkdirs() && !folder.isDirectory()) throw new IOException("Missing camera folder.");
        File photo = File.createTempFile("photo-", ".jpg", folder);
        return BASE.buildUpon().appendPath(photo.getName()).build();
    }

    static void discard(Context context, Uri uri) {
        if (uri == null) return;
        try {
            photo(context, uri).delete();
        } catch (FileNotFoundException ignored) {
            // Android can reclaim the cache at any time.
        }
    }

    private static File photo(Context context, Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches(NAME) ||
            !BASE.buildUpon().appendPath(name).build().equals(uri)) throw new FileNotFoundException();
        File file = new File(directory(context), name);
        if (!file.isFile()) throw new FileNotFoundException();
        return file;
    }

    @Override public boolean onCreate() {
        // Recover after process death during a previous capture.
        File[] files = directory(getContext()).listFiles((dir, name) -> name.matches(NAME));
        if (files != null) for (File file : files) file.delete();
        return true;
    }

    @Override public String getType(Uri uri) { return "image/jpeg"; }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        return ParcelFileDescriptor.open(photo(getContext(), uri),
            ParcelFileDescriptor.parseMode(mode) & ~ParcelFileDescriptor.MODE_CREATE);
    }

    @Override public Cursor query(Uri uri, String[] fields, String selection, String[] args, String order) {
        try {
            File file = photo(getContext(), uri);
            if (fields == null) fields = new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE };
            MatrixCursor cursor = new MatrixCursor(fields, 1);
            MatrixCursor.RowBuilder row = cursor.newRow();
            for (String field : fields) {
                if (OpenableColumns.DISPLAY_NAME.equals(field)) row.add(file.getName());
                else if (OpenableColumns.SIZE.equals(field)) row.add(file.length());
                else row.add(null);
            }
            return cursor;
        } catch (FileNotFoundException missing) {
            return null;
        }
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String where, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String where, String[] args) { throw new UnsupportedOperationException(); }
}
