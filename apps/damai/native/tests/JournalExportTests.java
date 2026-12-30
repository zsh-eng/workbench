package app.zsheng.damai;

import java.io.ByteArrayInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;

// Host JVM, Android SDK on the classpath. Exercise the actual writer using
// real file descriptors and synthetic bytes, without an Android provider.
public final class JournalExportTests {
    private static final byte[] DATA = {1, 2, 3};

    private static void reject(Documents documents, FileOutputStream out, int length, String message)
            throws IOException {
        try {
            documents.writeBackup(new ByteArrayInputStream(DATA), out, length);
            throw new AssertionError("Unexpected success: " + message);
        } catch (IOException expected) {
            if (!expected.getMessage().contains(message)) throw expected;
        }
    }

    public static void main(String[] args) throws IOException {
        Documents.requireBackupName("Holiday.TAR");
        for (String name : new String[]{null, "Holiday", "Holiday.backup", ".hidden.tar", "a/b.tar", "a\\b.tar"}) {
            try {
                Documents.requireBackupName(name);
                throw new AssertionError("Invalid backup name accepted.");
            } catch (IOException expected) {}
        }
        Path folder = Files.createTempDirectory("damai-journal-export-");
        Path file = folder.resolve("Journal.tar");
        Path moved = folder.resolve("moved.tar");
        try (Documents documents = new Documents(null, folder.toFile())) {
            try (FileOutputStream out = new FileOutputStream(file.toFile())) {
                documents.writeBackup(new ByteArrayInputStream(DATA), out, DATA.length);
            }
            try (FileOutputStream out = new FileOutputStream(file.toFile(), true)) {
                reject(documents, out, DATA.length, "empty");
            }
            if (!Arrays.equals(Files.readAllBytes(file), DATA)) throw new AssertionError("Existing file changed.");

            try (FileOutputStream out = new FileOutputStream(file.toFile())) {
                reject(documents, out, DATA.length + 1, "interrupted");
            }
            if (Files.size(file) != 0) throw new AssertionError("Short copy left private bytes.");

            try (FileOutputStream out = new FileOutputStream(file.toFile()) {
                @Override public void write(byte[] data, int start, int length) throws IOException {
                    super.write(data, start, 1);
                    Files.move(file, moved);
                    Files.write(file, DATA);
                    throw new IOException("Storage full");
                }
            }) {
                reject(documents, out, DATA.length, "Storage full");
            }
            if (Files.size(moved) != 0 || !Arrays.equals(Files.readAllBytes(file), DATA))
                throw new AssertionError("Cleanup must only clear the original descriptor.");

            try (FileOutputStream out = new FileOutputStream(file.toFile()) {
                @Override public void write(byte[] data, int start, int length) throws IOException {
                    super.write(data, start, 1);
                    close();
                    throw new IOException("Device disconnected");
                }
            }) {
                reject(documents, out, DATA.length, "clear the partial backup");
            }
        } finally {
            Files.deleteIfExists(file);
            Files.deleteIfExists(moved);
            Files.deleteIfExists(folder);
        }
    }
}
