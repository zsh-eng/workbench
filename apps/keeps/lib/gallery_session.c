// Single-owner IPC. No automatic reconnect or camera deletion.
#include "gallery_session.h"
#include <errno.h>
#include <fcntl.h>
#include <limits.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <unistd.h>

struct Event { FILE *file; char *bytes; size_t size; };
static void begin(struct Event *e) {
    memset(e, 0, sizeof(*e));
    e->file = open_memstream(&e->bytes, &e->size);
    if (!e->file) exit(1);
}
static void end(struct Event *e) {
    if (fclose(e->file)) exit(1);
    fuji_session_emit(e->bytes); free(e->bytes);
}
static void string(FILE *file, const char *s) {
    fputc('"', file);
    for (const unsigned char *p = (const unsigned char *)s; *p; p++) {
        if (*p == '"' || *p == '\\') fprintf(file, "\\%c", *p);
        else if (*p < 32 || *p >= 127) fprintf(file, "\\u%04x", *p);
        else fputc(*p, file);
    }
    fputc('"', file);
}
static void result(const char *event, unsigned int request, int code, const char *message) {
    struct Event e; begin(&e);
    fprintf(e.file, "{\"event\":\"%s\",\"request\":%u,\"code\":%d,\"message\":", event, request, code);
    string(e.file, message); fputc('}', e.file); end(&e);
}
static int path(char *out, const char *dir, const char *name) {
    int n = snprintf(out, PATH_MAX, "%s/%s", dir, name);
    return n < 0 || n >= PATH_MAX;
}
static int directory(const char *name) {
    struct stat s;
    if (!mkdir(name, 0700)) return 0;
    return errno != EEXIST || stat(name, &s) || !S_ISDIR(s.st_mode);
}
static int number(const char *text, unsigned int *value) {
    if (!text[0]) return 1;
    for (const char *p = text; *p; p++) if (*p < '0' || *p > '9') return 1;
    errno = 0;
    unsigned long long parsed = strtoull(text, NULL, 10);
    if (errno || parsed > UINT32_MAX) return 1;
    *value = (unsigned int)parsed; return 0;
}
static int same_photo(const struct PtpObjectInfo *a, const struct PtpObjectInfo *b) {
    return a->storage_id == b->storage_id && a->obj_format == b->obj_format &&
        a->img_width == b->img_width && a->img_height == b->img_height &&
        !strcmp(a->filename, b->filename) && !strcmp(a->date_created, b->date_created);
}
struct Transfer {
    FILE *file;
    const struct PtpObjectInfo *expected;
    unsigned int request, written, original_size;
    const char *preview_name;
};
static int info(void *arg, struct PtpObjectInfo *oi) {
    struct Transfer *t = arg;
    // X-T30 III reports a common size in gallery mode. Only the metadata
    // after D226=2 gives the transfer length. Other identity fields must match.
    if (!same_photo(t->expected, oi) || !oi->compressed_size ||
        oi->compressed_size == UINT32_MAX || t->original_size) return PTP_RUNTIME_ERR;
    t->original_size = oi->compressed_size;
    return 0;
}
static int chunk(void *arg, void *data, unsigned int size, unsigned int offset, unsigned int total) {
    struct Transfer *t = arg;
    if (total != t->original_size || offset != t->written ||
        offset > total || !size || size > total - offset) return 1;
    if (fwrite(data, 1, size, t->file) != size) return 1;
    t->written += size;
    struct Event e; begin(&e);
    fprintf(e.file, "{\"event\":\"progress\",\"request\":%u,\"bytes\":%u,\"total\":%u",
        t->request, t->written, total);
    // Let the viewer look for an embedded JPEG in bytes already received.
    // The camera transfer must continue sequentially to its normal end.
    if (t->preview_name && !offset && size < total) {
        if (fflush(t->file)) { fclose(e.file); free(e.bytes); return 1; }
        fputs(",\"thumbnail\":", e.file); string(e.file, t->preview_name);
    }
    fputc('}', e.file); end(&e); return 0;
}
// One session-local original. Never trust a file from an earlier session.
struct FocusFile { char path[PATH_MAX]; unsigned int handle, size; };
static void clear_focus(struct FocusFile *focus) {
    if (focus->path[0]) unlink(focus->path);
    memset(focus, 0, sizeof(*focus));
}
static int save_original(struct PtpRuntime *r, unsigned int handle, unsigned int request,
    const struct PtpObjectInfo *expected, const char *dir, struct FocusFile *focus, int preview) {
    if (!expected->compressed_size || expected->compressed_size == UINT32_MAX || expected->obj_format != 0x3801) {
        result("error", request, 2, "Only known-size JPEG originals are supported"); return 0;
    }
    if (preview) clear_focus(focus);
    char temporary[PATH_MAX];
    if (path(temporary, dir, ".fuji-XXXXXX.partial")) return PTP_IO_ERR;
    int fd = mkstemps(temporary, 8);
    if (fd < 0) return PTP_IO_ERR;
    struct Transfer t = {.file = fdopen(fd, "wb"), .expected = expected, .request = request};
    if (preview) t.preview_name = strrchr(temporary, '/') + 1;
    if (!t.file) { close(fd); unlink(temporary); return PTP_IO_ERR; }
    int rc = 0;
    if (!preview && focus->handle == handle && focus->path[0]) {
        // The caller verified the live metadata again. Copy to a separate
        // inode so the Downloads file cannot change our private preview.
        int src = open(focus->path, O_RDONLY | O_NOFOLLOW);
        struct stat st;
        if (src < 0 || fstat(src, &st) || !S_ISREG(st.st_mode) || st.st_size != focus->size) {
            rc = PTP_IO_ERR;
        } else {
            t.original_size = focus->size;
            unsigned char data[65536];
            while (t.written < focus->size) {
                ssize_t n = read(src, data, sizeof(data));
                if (n <= 0 || fwrite(data, 1, n, t.file) != (size_t)n) { rc = PTP_IO_ERR; break; }
                t.written += n;
            }
            if (!rc) {
                struct Event e; begin(&e);
                fprintf(e.file, "{\"event\":\"progress\",\"request\":%u,\"bytes\":%u,\"total\":%u}",
                    request, t.written, t.original_size); end(&e);
            }
        }
        if (src >= 0) close(src);
    } else {
        rc = fuji_download_file_ex(r, handle, info, chunk, &t);
    }
    if ((!t.original_size || t.written != t.original_size) && !rc) rc = PTP_IO_ERR;
    if (fflush(t.file) || (!preview && fsync(fd))) rc = PTP_IO_ERR;
    if (fclose(t.file)) rc = PTP_IO_ERR;
    if (preview) {
        if (rc) { unlink(temporary); return rc; }
        strcpy(focus->path, temporary);
        focus->handle = handle;
        focus->size = t.written;
        result("focused", request, 0, strrchr(temporary, '/') + 1);
        return 0;
    }
    if (rc) return rc; // Retain an explicitly named partial for diagnosis.
    char safe[256], final[PATH_MAX];
    snprintf(safe, sizeof(safe), "%s", expected->filename);
    if (!safe[0] || !strcmp(safe, ".") || !strcmp(safe, "..") || strchr(safe, '/') || strchr(safe, '\\'))
        snprintf(safe, sizeof(safe), "photo-%u.JPG", handle);
    int published = 0;
    for (unsigned int i = 0; i < 10000; i++) {
        char candidate[300];
        if (i) snprintf(candidate, sizeof(candidate), "%u-%s", i, safe);
        else snprintf(candidate, sizeof(candidate), "%s", safe);
        if (path(final, dir, candidate)) return PTP_IO_ERR;
        // Atomic non-overwrite publication, including concurrent filename races.
        if (!link(temporary, final)) { published = 1; break; }
        if (errno != EEXIST) return PTP_IO_ERR;
    }
    if (!published) return PTP_IO_ERR;
    unlink(temporary); // Failure leaves an extra partial, not a lost original.
    result("saved", request, 0, final); return 0;
}

int fuji_gallery_session(struct PtpRuntime *r, const struct PtpArray *handles,
    const char *cache_dir, const char *download_dir) {
    if (directory(cache_dir) || directory(download_dir)) return PTP_IO_ERR;
    struct PtpObjectInfo *seen = calloc(handles->length ? handles->length : 1, sizeof(*seen));
    if (!seen) return PTP_RUNTIME_ERR;
    struct Event e; begin(&e);
    fprintf(e.file, "{\"event\":\"ready\",\"cameraState\":%d,\"handles\":[", fuji_get(r)->camera_state);
    for (unsigned int i = 0; i < handles->length; i++) fprintf(e.file, "%s%u", i ? "," : "", handles->data[i]);
    fputs("]}", e.file); end(&e);
    struct FocusFile focus = {0};
    char line[128]; int rc = 0; unsigned int last_request = 0;
    while (1) {
        alarm(120); // Explicit idle timeout; no speculative keepalive operation.
        if (!fgets(line, sizeof(line), stdin)) break;
        char verb[16], request_text[16], handle_text[16], extra; unsigned int request, handle;
        if (!strchr(line, '\n') || sscanf(line, "%15s %15s %15s %c", verb, request_text, handle_text, &extra) != 3 ||
            number(request_text, &request) || number(handle_text, &handle) || request <= last_request ||
            (!strcmp(verb, "quit") && handle != 0)) {
            result("fatal", 0, 2, "Malformed session command"); rc = 2; break;
        }
        last_request = request;
        int check = !strcmp(verb, "check");
        int preview = !strcmp(verb, "focus");
        int original = preview || !strcmp(verb, "download");
        alarm(original ? 300 : 30);
        if (!strcmp(verb, "quit")) { result("done", request, 0, "Disconnected"); break; }
        unsigned int index = 0;
        while (index < handles->length && handles->data[index] != handle) index++;
        if (index == handles->length || (strcmp(verb, "thumb") && !check && !original)) {
            result("error", request, 2, "Unknown operation or handle in this session"); continue;
        }
        struct PtpObjectInfo oi = {0};
        rc = ptp_get_object_info(r, handle, &oi);
        if (rc) break;
        if (original) {
            if (!seen[index].filename[0] || !same_photo(&seen[index], &oi) ||
                seen[index].compressed_size != oi.compressed_size) {
                result("fatal", request, 2, "Photo identity changed or was not checked; reconnect and select again");
                rc = 2; break;
            }
            int reused = !preview && focus.handle == handle && focus.path[0];
            rc = save_original(r, handle, request, &oi, preview ? cache_dir : download_dir, &focus, preview);
            if (rc) break;
            // The next identity check must run in the same mode as the preview.
            if (!reused && fuji_get(r)->transport == FUJI_FEATURE_XAPP_WIRELESS_COMM) {
                rc = ptp_set_prop_value16(r, PTP_DPC_FUJI_CompressSmall_D226, 0);
                if (rc) break;
            }
            result("done", request, 0, "Request ended");
        } else {
            char name[64] = "";
            if (!check) {
                unsigned int offset, length;
                rc = fuji_get_thumb_after_info(r, handle, &offset, &length);
                if (rc) break;
                unsigned int payload = ptp_get_payload_length(r);
                if (!length || offset > payload || length > payload - offset) {
                    result("error", request, 2, "No valid thumbnail for this object"); continue;
                }
                char output[PATH_MAX];
                snprintf(name, sizeof(name), "%u.jpg", handle);
                if (path(output, cache_dir, name)) { rc = PTP_IO_ERR; break; }
                int fd = open(output, O_WRONLY | O_CREAT | O_EXCL, 0600);
                if (fd < 0) { rc = PTP_IO_ERR; break; }
                FILE *file = fdopen(fd, "wb");
                if (!file) { close(fd); rc = PTP_IO_ERR; break; }
                int failed = fwrite(ptp_get_payload(r) + offset, 1, length, file) != length;
                if (fclose(file)) failed = 1;
                if (failed) { rc = PTP_IO_ERR; break; }
            }
            seen[index] = oi;
            begin(&e);
            fprintf(e.file, "{\"event\":\"item\",\"request\":%u,\"handle\":%u,\"size\":%u,\"width\":%u,\"height\":%u,\"format\":%u,\"filename\":",
                request, handle, oi.compressed_size, oi.img_width, oi.img_height, oi.obj_format);
            string(e.file, oi.filename); fputs(",\"capturedAt\":", e.file); string(e.file, oi.date_created);
            // Only pass the known Fuji rotation tag, never arbitrary keywords.
            oi.keywords[sizeof(oi.keywords) - 1] = 0;
            int rotation = 0;
            if (sscanf(oi.keywords, "Orientation: %1d", &rotation) == 1 &&
                (rotation == 1 || rotation == 3 || rotation == 6 || rotation == 8))
                fprintf(e.file, ",\"orientation\":%d", rotation);
            fputs(",\"thumbnail\":", e.file); string(e.file, name); fputc('}', e.file); end(&e);
        }
    }
    if (rc) result("fatal", 0, rc, "Camera or local-file operation failed; session closed");
    clear_focus(&focus);
    free(seen); alarm(5); return rc;
}
