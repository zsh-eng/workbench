#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <errno.h>
#include <limits.h>
#include <time.h>
#include <libpict.h>
#include <fuji.h>
#include <app.h>
#include <fp.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#include <sys/wait.h>
#include "gallery_session.h"

void nothing(int x) {}

pid_t child_pid = -1;
static FILE *probe_log_file = NULL;
static char probe_log_path[512];
static int probe_log_fd = -1;

// Last-resort process deadline: closes sockets through process exit even if a
// library call never returns. A hard exit is not a graceful CloseSession.
static void probe_timeout(int sig) {
	(void)sig;
	static const char message[] = "FUJI_EVENT {\"event\":\"fatal\",\"message\":\"Operation deadline exceeded; session closed\"}\n";
	write(STDOUT_FILENO, message, sizeof(message) - 1);
	if (probe_log_fd >= 0) write(probe_log_fd, message, sizeof(message) - 1);
	_Exit(124);
}

enum ProbeTransferMode {
	PROBE_TRANSFER_NONE,
	PROBE_TRANSFER_THUMBNAIL,
	PROBE_TRANSFER_ORIGINAL,
};

struct ProbeTransfer {
	enum ProbeTransferMode mode;
	unsigned int handle;
	const char *output_path;
	FILE *file;
	unsigned int bytes_written;
	unsigned int total_size;
	char filename[256];
};

enum ProbeBatchMode {
	PROBE_BATCH_NONE,
	PROBE_BATCH_GALLERY,
	PROBE_BATCH_DOWNLOADS,
	PROBE_BATCH_SESSION,
};

struct ProbeBatch {
	enum ProbeBatchMode mode;
	const char *output_dir;
	const char *download_dir;
	unsigned int *handles;
	size_t handle_count;
};

static void probe_vprint(FILE *stream, const char *prefix, const char *fmt, va_list args, int newline) {
	va_list log_args;
	if (probe_log_file != NULL) va_copy(log_args, args);

	fputs(prefix, stream);
	vfprintf(stream, fmt, args);
	if (newline) fputc('\n', stream);
	fflush(stream);

	if (probe_log_file != NULL) {
		fputs(prefix, probe_log_file);
		vfprintf(probe_log_file, fmt, log_args);
		if (newline) fputc('\n', probe_log_file);
		fflush(probe_log_file);
		va_end(log_args);
	}
}

static void probe_print(FILE *stream, const char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	probe_vprint(stream, "", fmt, args, 0);
	va_end(args);
}

static int probe_log_start(int argc, char **argv) {
	if (mkdir("probe-logs", 0755) == -1 && errno != EEXIST) {
		fprintf(stderr, "Warning: cannot create probe-logs: %s\n", strerror(errno));
		return -1;
	}

	time_t now = time(NULL);
	struct tm local_time;
	localtime_r(&now, &local_time);
	char timestamp[64];
	strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H-%M-%S%z", &local_time);
	snprintf(probe_log_path, sizeof(probe_log_path), "probe-logs/%s-%ld.log", timestamp, (long)getpid());
	probe_log_file = fopen(probe_log_path, "w");
	if (probe_log_file == NULL) {
		fprintf(stderr, "Warning: cannot create attempt log: %s\n", strerror(errno));
		return -1;
	}
	setvbuf(probe_log_file, NULL, _IOLBF, 0);
	probe_log_fd = fileno(probe_log_file);
	fprintf(probe_log_file, "Started: %s\nCommand:", timestamp);
	for (int i = 0; i < argc; i++) fprintf(probe_log_file, " %s", argv[i]);
	fputc('\n', probe_log_file);
	probe_print(stdout, "Attempt log: %s\n", probe_log_path);
	return 0;
}

static int probe_log_finish(int rc) {
	if (probe_log_file != NULL) {
		time_t now = time(NULL);
		struct tm local_time;
		localtime_r(&now, &local_time);
		char timestamp[64];
		strftime(timestamp, sizeof(timestamp), "%Y-%m-%dT%H:%M:%S%z", &local_time);
		fprintf(probe_log_file, "Finished: %s\nExit status: %d\n", timestamp, rc);
		probe_log_fd = -1;
		fclose(probe_log_file);
		probe_log_file = NULL;
	}
	return rc;
}

static int probe_parse_positive_u32(const char *text, unsigned int *value) {
	char *end = NULL;
	unsigned long parsed = strtoul(text, &end, 10);
	if (text[0] == '\0' || *end != '\0' || parsed == 0 || parsed > UINT32_MAX) return -1;
	*value = (unsigned int)parsed;
	return 0;
}

static int probe_ensure_directory(const char *path) {
	if (mkdir(path, 0755) == 0) return 0;
	if (errno == EEXIST) {
		struct stat info;
		if (stat(path, &info) == 0 && S_ISDIR(info.st_mode)) return 0;
	}
	probe_print(stderr, "Cannot create directory '%s': %s\n", path, strerror(errno));
	return 2;
}

static int probe_join_path(char *output, size_t output_size, const char *directory, const char *name) {
	int length = snprintf(output, output_size, "%s/%s", directory, name);
	if (length < 0 || (size_t)length >= output_size) {
		probe_print(stderr, "Output path is too long: %s/%s\n", directory, name);
		return 2;
	}
	return 0;
}

static void probe_json_string(FILE *file, const char *text) {
	fputc('"', file);
	for (const unsigned char *p = (const unsigned char *)text; *p != '\0'; p++) {
		switch (*p) {
		case '"': fputs("\\\"", file); break;
		case '\\': fputs("\\\\", file); break;
		case '\b': fputs("\\b", file); break;
		case '\f': fputs("\\f", file); break;
		case '\n': fputs("\\n", file); break;
		case '\r': fputs("\\r", file); break;
		case '\t': fputs("\\t", file); break;
		default:
			if (*p < 0x20) fprintf(file, "\\u%04x", *p);
			else fputc(*p, file);
		}
	}
	fputc('"', file);
}

static int probe_contains_handle(const struct PtpArray *handles, unsigned int handle) {
	for (unsigned int i = 0; i < handles->length; i++) {
		if (handles->data[i] == handle) return 1;
	}
	return 0;
}

static int probe_parse_handle_list(const char *text, struct ProbeBatch *batch) {
	char *copy = strdup(text);
	if (copy == NULL) return 1;

	char *save = NULL;
	for (char *token = strtok_r(copy, ",", &save); token != NULL; token = strtok_r(NULL, ",", &save)) {
		unsigned int handle = 0;
		if (probe_parse_positive_u32(token, &handle)) {
			probe_print(stderr, "Invalid object handle '%s' in handle list\n", token);
			free(copy);
			return 2;
		}
		for (size_t i = 0; i < batch->handle_count; i++) {
			if (batch->handles[i] == handle) {
				probe_print(stderr, "Duplicate object handle %u in handle list\n", handle);
				free(copy);
				return 2;
			}
		}
		unsigned int *resized = realloc(batch->handles,
			(batch->handle_count + 1) * sizeof(*batch->handles));
		if (resized == NULL) {
			free(copy);
			return 1;
		}
		batch->handles = resized;
		batch->handles[batch->handle_count++] = handle;
	}
	free(copy);
	if (batch->handle_count == 0) {
		probe_print(stderr, "The handle list is empty\n");
		return 2;
	}
	return 0;
}

static FILE *probe_open_output(const char *path) {
	FILE *file = fopen(path, "wbx");
	if (file == NULL) {
		if (errno == EEXIST) {
			probe_print(stderr, "Output file already exists; refusing to overwrite: %s\n", path);
		} else {
			probe_print(stderr, "Cannot create output file '%s': %s\n", path, strerror(errno));
		}
	}
	return file;
}

static int probe_download_info(void *arg, struct PtpObjectInfo *oi) {
	struct ProbeTransfer *transfer = arg;
	transfer->total_size = oi->compressed_size;
	snprintf(transfer->filename, sizeof(transfer->filename), "%s", oi->filename);
	probe_print(stdout, "Downloading handle %u (%s, %u bytes)...\n", transfer->handle,
		oi->filename, oi->compressed_size);
	return 0;
}

static int probe_download_add(void *arg, void *buf, unsigned int len, unsigned int offset, unsigned int total_size) {
	struct ProbeTransfer *transfer = arg;
	if (offset != transfer->bytes_written) {
		probe_print(stderr, "Download offset mismatch: expected %u, received %u\n",
			transfer->bytes_written, offset);
		return 1;
	}
	if (fwrite(buf, 1, len, transfer->file) != len) {
		probe_print(stderr, "Failed to write '%s': %s\n", transfer->output_path, strerror(errno));
		return 1;
	}
	transfer->bytes_written += len;
	transfer->total_size = total_size;
	probe_print(stdout, "Downloaded %u/%u bytes.\n", transfer->bytes_written, total_size);
	return 0;
}

static int probe_transfer_thumbnail(struct PtpRuntime *r, struct ProbeTransfer *transfer) {
	unsigned int offset = 0;
	unsigned int length = 0;
	int rc = fuji_get_thumb(r, (int)transfer->handle, &offset, &length);
	if (rc) {
		probe_print(stderr, "Failed to get thumbnail for handle %u (%d)\n", transfer->handle, rc);
		return rc;
	}

	unsigned int payload_length = ptp_get_payload_length(r);
	if (length == 0 || offset > payload_length || length > payload_length - offset) {
		probe_print(stderr, "Camera returned no valid thumbnail for handle %u\n", transfer->handle);
		return PTP_RUNTIME_ERR;
	}

	transfer->file = probe_open_output(transfer->output_path);
	if (transfer->file == NULL) return 2;

	if (fwrite(ptp_get_payload(r) + offset, 1, length, transfer->file) != length) {
		probe_print(stderr, "Failed to write '%s': %s\n", transfer->output_path, strerror(errno));
		rc = PTP_IO_ERR;
	} else {
		transfer->bytes_written = length;
		probe_print(stdout, "Saved thumbnail for handle %u to %s (%u bytes).\n",
			transfer->handle, transfer->output_path, length);
	}

	if (fclose(transfer->file) != 0 && rc == 0) {
		probe_print(stderr, "Failed to close '%s': %s\n", transfer->output_path, strerror(errno));
		rc = PTP_IO_ERR;
	}
	transfer->file = NULL;
	return rc;
}

static int probe_transfer_original(struct PtpRuntime *r, struct ProbeTransfer *transfer) {
	transfer->file = probe_open_output(transfer->output_path);
	if (transfer->file == NULL) return 2;

	int rc = fuji_download_file_ex(r, (int)transfer->handle, probe_download_info,
		probe_download_add, transfer);
	if (fclose(transfer->file) != 0 && rc == 0) {
		probe_print(stderr, "Failed to close '%s': %s\n", transfer->output_path, strerror(errno));
		rc = PTP_IO_ERR;
	}
	transfer->file = NULL;

	if (rc) {
		probe_print(stderr, "Original transfer failed (%d). Partial output retained at %s (%u bytes).\n",
			rc, transfer->output_path, transfer->bytes_written);
		return rc;
	}

	probe_print(stdout, "Saved original %s to %s (%u bytes).\n",
		transfer->filename[0] == '\0' ? "object" : transfer->filename,
		transfer->output_path, transfer->bytes_written);
	return 0;
}

static int probe_write_gallery_thumbnail(struct PtpRuntime *r, unsigned int handle, const char *path) {
	unsigned int offset = 0;
	unsigned int length = 0;
	int rc = fuji_get_thumb_after_info(r, (int)handle, &offset, &length);
	if (rc) {
		probe_print(stderr, "Failed to get thumbnail for handle %u (%d)\n", handle, rc);
		return rc;
	}

	unsigned int payload_length = ptp_get_payload_length(r);
	if (length == 0 || offset > payload_length || length > payload_length - offset) {
		probe_print(stderr, "Camera returned no valid thumbnail for handle %u\n", handle);
		return PTP_RUNTIME_ERR;
	}

	FILE *file = fopen(path, "wb");
	if (file == NULL) {
		probe_print(stderr, "Cannot write gallery thumbnail '%s': %s\n", path, strerror(errno));
		return 2;
	}
	if (fwrite(ptp_get_payload(r) + offset, 1, length, file) != length) {
		probe_print(stderr, "Failed to write '%s': %s\n", path, strerror(errno));
		rc = PTP_IO_ERR;
	}
	if (fclose(file) != 0 && rc == 0) {
		probe_print(stderr, "Failed to close '%s': %s\n", path, strerror(errno));
		rc = PTP_IO_ERR;
	}
	return rc;
}

static int probe_build_gallery(struct PtpRuntime *r, const struct PtpArray *handles,
	unsigned int camera_state, unsigned int limit, const char *output_dir) {
	char thumbnails_dir[PATH_MAX];
	char manifest_path[PATH_MAX];
	char temporary_path[PATH_MAX];
	if (probe_ensure_directory(output_dir) ||
		probe_join_path(thumbnails_dir, sizeof(thumbnails_dir), output_dir, "thumbnails") ||
		probe_ensure_directory(thumbnails_dir) ||
		probe_join_path(manifest_path, sizeof(manifest_path), output_dir, "gallery.json") ||
		probe_join_path(temporary_path, sizeof(temporary_path), output_dir, "gallery.json.tmp")) {
		return 2;
	}

	FILE *manifest = fopen(temporary_path, "w");
	if (manifest == NULL) {
		probe_print(stderr, "Cannot create gallery manifest '%s': %s\n",
			temporary_path, strerror(errno));
		return 2;
	}

	unsigned int count = handles->length;
	if (limit != 0 && limit < count) count = limit;
	fprintf(manifest, "{\n  \"cameraState\": %u,\n  \"objectCount\": %u,\n  \"items\": [\n",
		camera_state, handles->length);

	int rc = 0;
	for (unsigned int i = 0; i < count; i++) {
		unsigned int handle = handles->data[i];
		struct PtpObjectInfo oi = {0};
		rc = ptp_get_object_info(r, handle, &oi);
		if (rc) {
			probe_print(stderr, "Failed to get object info for handle %u (%d)\n", handle, rc);
			break;
		}

		char thumbnail_name[64];
		char thumbnail_relative[96];
		char thumbnail_path[PATH_MAX];
		snprintf(thumbnail_name, sizeof(thumbnail_name), "%u.jpg", handle);
		snprintf(thumbnail_relative, sizeof(thumbnail_relative), "thumbnails/%s", thumbnail_name);
		if (probe_join_path(thumbnail_path, sizeof(thumbnail_path), thumbnails_dir, thumbnail_name)) {
			rc = 2;
			break;
		}
		rc = probe_write_gallery_thumbnail(r, handle, thumbnail_path);
		if (rc) break;

		if (i != 0) fputs(",\n", manifest);
		fprintf(manifest, "    {\"handle\": %u, \"filename\": ", handle);
		probe_json_string(manifest, oi.filename);
		fprintf(manifest, ", \"size\": %u, \"width\": %u, \"height\": %u, "
			"\"format\": %u, \"capturedAt\": ",
			oi.compressed_size, oi.img_width, oi.img_height, (unsigned int)oi.obj_format);
		probe_json_string(manifest, oi.date_created);
		fputs(", \"thumbnail\": ", manifest);
		probe_json_string(manifest, thumbnail_relative);
		fputc('}', manifest);
		probe_print(stdout, "Gallery item %u/%u: %u %s\n", i + 1, count, handle, oi.filename);
	}
	fputs("\n  ]\n}\n", manifest);
	if (fclose(manifest) != 0 && rc == 0) {
		probe_print(stderr, "Failed to close gallery manifest: %s\n", strerror(errno));
		rc = PTP_IO_ERR;
	}
	if (rc) {
		unlink(temporary_path);
		return rc;
	}
	if (rename(temporary_path, manifest_path) != 0) {
		probe_print(stderr, "Failed to publish gallery manifest '%s': %s\n",
			manifest_path, strerror(errno));
		unlink(temporary_path);
		return PTP_IO_ERR;
	}
	probe_print(stdout, "Saved gallery manifest with %u item%s to %s.\n",
		count, count == 1 ? "" : "s", manifest_path);
	return 0;
}

static int probe_safe_filename(const char *filename) {
	return filename[0] != '\0' && strcmp(filename, ".") && strcmp(filename, "..") &&
		strchr(filename, '/') == NULL && strchr(filename, '\\') == NULL;
}

static int probe_unique_download_path(char *output, size_t output_size, const char *directory,
	const char *filename, unsigned int handle) {
	if (probe_join_path(output, output_size, directory, filename)) return 2;
	if (access(output, F_OK) != 0) return 0;

	const char *extension = strrchr(filename, '.');
	size_t stem_length = extension != NULL ? (size_t)(extension - filename) : strlen(filename);
	for (unsigned int suffix = 0; suffix < 1000; suffix++) {
		int length;
		if (suffix == 0) {
			length = snprintf(output, output_size, "%s/%.*s-%u%s", directory,
				(int)stem_length, filename, handle, extension == NULL ? "" : extension);
		} else {
			length = snprintf(output, output_size, "%s/%.*s-%u-%u%s", directory,
				(int)stem_length, filename, handle, suffix, extension == NULL ? "" : extension);
		}
		if (length < 0 || (size_t)length >= output_size) return 2;
		if (access(output, F_OK) != 0) return 0;
	}
	probe_print(stderr, "Could not choose a unique output name for '%s'\n", filename);
	return 2;
}

static int probe_download_batch(struct PtpRuntime *r, const struct PtpArray *available,
	const struct ProbeBatch *batch) {
	if (probe_ensure_directory(batch->output_dir)) return 2;
	for (size_t i = 0; i < batch->handle_count; i++) {
		unsigned int handle = batch->handles[i];
		if (!probe_contains_handle(available, handle)) {
			probe_print(stderr, "Object handle %u is not present on the camera\n", handle);
			return 2;
		}

		struct PtpObjectInfo oi = {0};
		int rc = ptp_get_object_info(r, handle, &oi);
		if (rc) {
			probe_print(stderr, "Failed to get object info for handle %u (%d)\n", handle, rc);
			return rc;
		}
		char fallback[64];
		const char *filename = oi.filename;
		if (!probe_safe_filename(filename)) {
			snprintf(fallback, sizeof(fallback), "object-%u.bin", handle);
			filename = fallback;
		}
		char output_path[PATH_MAX];
		if (probe_unique_download_path(output_path, sizeof(output_path), batch->output_dir,
			filename, handle)) return 2;

		struct ProbeTransfer transfer = {
			.mode = PROBE_TRANSFER_ORIGINAL,
			.handle = handle,
			.output_path = output_path,
		};
		probe_print(stdout, "Downloading selected item %zu/%zu.\n", i + 1, batch->handle_count);
		rc = probe_transfer_original(r, &transfer);
		if (rc) return rc;
	}
	probe_print(stdout, "Downloaded %zu selected original%s to %s.\n",
		batch->handle_count, batch->handle_count == 1 ? "" : "s", batch->output_dir);
	return 0;
}

__attribute__((weak))
void ptp_verbose_log(struct PtpRuntime *r, char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	probe_vprint(stdout, "PTP: ", fmt, args, 0);
	va_end(args);
}

__attribute__((weak))
void ptp_error_log(struct PtpRuntime *r, char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	probe_vprint(stderr, "ERR: ", fmt, args, 0);
	va_end(args);
}

void app_print(struct PtpRuntime *r, char *fmt, ...) {
	va_list args;
	va_start(args, fmt);
	probe_vprint(stdout, "APP: ", fmt, args, 1);
	va_end(args);
}

void app_send_cam_name(struct PtpRuntime *r, const char *name) {
	probe_print(stdout, "Got camera name '%s'\n", name);
}

__attribute__ ((noreturn))
void ptp_panic(char *fmt, ...) {
	printf("PTP abort: ");
	va_list args;
	va_start(args, fmt);
	vprintf(fmt, args);
	va_end(args);
	fflush(stdout);
	putchar('\n');
	abort();
}

int fuji_discovery_check_cancel(struct PtpRuntime *r) {return 0;}
void app_report_download_speed(struct PtpRuntime *r, long time, size_t size) {}
int app_check_thread_cancel(struct PtpRuntime *r) {return 0;}
void app_update_storage_info(struct PtpRuntime *r) {}
int app_queue_file_for_download(struct PtpRuntime *r, int object_id) {return 0;}
int plat_update_object_info(struct PtpRuntime *r, int handle, const struct PtpObjectInfo *oi) {return 0;}
int app_ptp_download_file(struct PtpRuntime *r, struct PtpObjectInfo *oi, int object_id, unsigned int max_chunk_size, int index) {
	// TODO: 
	return 0;
}

int fudge_usb_connect(struct PtpRuntime *r, int num) {
	static int attempts = 0;
	int rc = fujiusb_try_connect(r, num);
	if (rc) {
		const char *msg = "No Fujifilm device found";
		if (attempts) {
			printf("%s (%d)\n", msg, attempts);
		} else {
			printf("%s\n", msg);
		}
		attempts++;
		return rc;
	}
	attempts = 0;

	return 0;
}

int fudge_dump_usb(int devnum) {
	struct PtpRuntime *r = ptp_new(PTP_USB);
	int rc = fudge_usb_connect(r, devnum);
	if (rc) return rc;

	rc = fujiusb_setup(r);
	if (rc) return rc;

	printf("Camera mode: ");
	switch (fuji_get(r)->transport) {
	case FUJI_FEATURE_RAW_CONV:
		printf("USB RAW CONV./BACKUP RESTORE");
		break;
	case FUJI_FEATURE_USB_CARD_READER:
		printf("USB CARD READER");
		break;
	case FUJI_FEATURE_USB_TETHER_SHOOT:
		printf("USB TETHER SHOOTING");
		break;
	case FUJI_FEATURE_USB:
		printf("MTP");
		break;
	default:
		printf("Invalid %d", fuji_get(r)->transport);
		break;
	}
	printf("\n");

	struct PtpDeviceInfo oi;
	rc = ptp_get_device_info(r, &oi);
	if (rc) return rc;

	char buffer[4096];
	ptp_device_info_json(&oi, buffer, sizeof(buffer));
	printf("%s\n", buffer);

	for (int i = 0; i < oi.props_supported_length; i++) {
		printf("Get prop value %04x\n", oi.props_supported[i]);
		rc = ptp_get_prop_value(r, oi.props_supported[i]);
		if (rc == PTP_CHECK_CODE) continue;
		if (rc) return rc;
		printf("%04x = %x\n", oi.props_supported[i], ptp_parse_prop_value(r));
	}

	ptp_close_session(r);
	ptp_device_close(r);

	return rc;
}

int fudge_test_camera(const char *name) {
	signal(SIGUSR1, nothing);
	int pid = getpid();
	char thispid[16];
	sprintf(thispid, "%d", pid);
	const char *ip_addr = "0.0.0.0";

	child_pid = fork();
	if (child_pid == -1) {
		perror("fork failed");
		exit(1);
	}

	if (child_pid == 0) {
		int rc = execlp("vcam", "vcam", name, "tcp", "--ip", ip_addr, "--sig", thispid, NULL);
		printf("Return value: %d\n", rc);
		if (rc != 0x0) {
			kill(pid, SIGKILL);
		}
		exit(0);
	}

	printf("Waiting for vcam signal...\n");
	pause();

	int rc = 0;

	struct PtpRuntime *r = ptp_new(PTP_IP_USB);
	fuji_reset_ptp(r);
	fuji_get(r)->transport = FUJI_FEATURE_WIRELESS_COMM;
	strlcpy(r->priv->ip_address, ip_addr, sizeof(r->priv->ip_address));
	if (ptpip_connect(r, ip_addr, FUJI_CMD_IP_PORT, 0)) {
		printf("Error connecting to %s:%d\n", ip_addr, FUJI_CMD_IP_PORT);
		return -1;
	}

	rc = fuji_test_setup(r);
	if (rc) return rc;
	
	rc = fuji_test_filesystem(r);
	if (rc) return rc;
	
	rc = ptp_close_session(r);
	if (rc) return rc;
	
	ptpip_device_close(r);

	printf("Going to kill %d\n", child_pid);
	if (kill(child_pid, SIGINT) == -1) {
		perror("kill failed");
		return -1;
	}

	wait(NULL);
	printf("Child process terminated\n");
	return 0;
}

int fudge_test_all_cameras(void) {
	const char *models[] = {"fuji_x_h1", "fuji_x_a2", "fuji_x_t20", "fuji_x_t2", "fuji_x_s10", "fuji_x_f10", "fuji_x30", "fuji_x_dev"};
	const int len = sizeof(models) / sizeof(models[0]);

	for (int i = 0; i < len; i++) {
		int rc = fudge_test_camera(models[i]);
		if (rc) return rc;
	}

	return 0;
}

int fuji_test_discovery(struct PtpRuntime *r) {
	struct DiscoverInfo info = {0};

	printf("Listening...\n");
	int rc = fuji_discover_thread(r, &info, "libfuji");
	if (rc == FUJI_D_REGISTERED) {
		plat_dbg("Registered %s %s", info.camera_name, info.camera_model);
	} else if (rc == FUJI_D_GO_PTP) {
		usleep(100000); // TODO: Kind of have to wait before connecting

		printf("connecting to %s:%d\n", info.camera_ip, info.camera_port);
		fuji_reset_ptp(r);
		r->connection_type = PTP_IP_USB;
		fuji_get(r)->transport = info.transport;
		strcpy(fuji_get(r)->ip_address, info.camera_ip);
		if (ptpip_connect(r, info.camera_ip, info.camera_port, 0)) {
			printf("Error connecting to %s:%d\n", info.camera_ip, info.camera_port);
			return 0;
		}

		rc = fuji_setup(r, "fudge");
		if (rc) return rc;

		printf("Connected, ready to do stuff\n");

		ptpip_device_close(r);
	} else {
		printf("Response code: %d\n", rc);
	}

	return -1;
}

static int fuji_probe_ip(const char *ip_addr, enum FujiTransport transport, const char *client_name,
	unsigned int limit, struct ProbeTransfer *transfer, struct ProbeBatch *batch) {
	signal(SIGALRM, probe_timeout);
	alarm(45);
	struct PtpRuntime *r = fuji_ptp_new(PTP_IP_USB);
	if (r == NULL) {
		probe_print(stderr, "Failed to create PTP runtime\n");
		return 1;
	}

	fuji_get(r)->transport = transport;
	snprintf(fuji_get(r)->ip_address, sizeof(fuji_get(r)->ip_address), "%s", ip_addr);

	probe_print(stdout, "Connecting to %s:%d in %s mode...\n", ip_addr, FUJI_CMD_IP_PORT,
		transport == FUJI_FEATURE_XAPP_WIRELESS_COMM ? "XApp" : "legacy wireless");
	probe_print(stdout, "PHASE tcp_connect\n");
	int rc = ptpip_connect(r, ip_addr, FUJI_CMD_IP_PORT, 1);
	if (rc) {
		probe_print(stderr, "TCP connection failed (%d)\n", rc);
		ptp_close(r);
		// EX_TEMPFAIL is reserved for a failure before sending any PTP bytes.
		return batch->mode == PROBE_BATCH_SESSION ? 75 : rc;
	}

	rc = batch->mode == PROBE_BATCH_SESSION ? fuji_setup_gallery_session(r, client_name)
	                                        : fuji_setup(r, client_name);
	if (rc) {
		probe_print(stderr, "Fuji PTP/IP handshake failed (%d)\n", rc);
		ptpip_device_close(r);
		ptp_close(r);
		return rc;
	}

	struct PtpArray *handles = NULL;
	probe_print(stdout, "PHASE object_list\n");
	if (batch->mode == PROBE_BATCH_SESSION) {
		// Do not fabricate 1..N for a persistent gallery. D621 supplies actual
		// handles, including gaps. An unsupported/malformed reply is an error.
		rc = ptp_get_prop_value(r, PTP_DPC_FUJI_ImageImportObjectHandles);
		if (!rc) rc = fuji_decode_gallery_handles(ptp_get_payload(r), ptp_get_payload_length(r), &handles);
	} else {
		rc = ptp_fuji_get_object_handles(r, &handles);
	}
	if (rc) {
		probe_print(stderr, "Failed to list object handles (%d)\n", rc);
	} else {
		alarm(300);
		probe_print(stdout, "PTP/IP handshake succeeded.\n");
		probe_print(stdout, "Camera state: %d\n", fuji_get(r)->camera_state);
		probe_print(stdout, "Object count: %u\n", handles->length);
		if (batch->mode == PROBE_BATCH_SESSION) {
			rc = fuji_gallery_session(r, handles, batch->output_dir, batch->download_dir);
		} else if (batch->mode == PROBE_BATCH_GALLERY) {
			rc = probe_build_gallery(r, handles, (unsigned int)fuji_get(r)->camera_state,
				limit, batch->output_dir);
		} else if (batch->mode == PROBE_BATCH_DOWNLOADS) {
			rc = probe_download_batch(r, handles, batch);
		} else if (transfer->mode != PROBE_TRANSFER_NONE) {
			if (!probe_contains_handle(handles, transfer->handle)) {
				probe_print(stderr, "Object handle %u is not present on the camera\n",
					transfer->handle);
				rc = 2;
			} else if (transfer->mode == PROBE_TRANSFER_THUMBNAIL) {
				rc = probe_transfer_thumbnail(r, transfer);
			} else {
				rc = probe_transfer_original(r, transfer);
			}
		} else {
			unsigned int to_list = handles->length;
			if (limit != 0 && limit < to_list) to_list = limit;
			probe_print(stdout, "Listing %u object%s:\n", to_list, to_list == 1 ? "" : "s");
			for (unsigned int i = 0; i < to_list; i++) {
				struct PtpObjectInfo oi;
				rc = ptp_get_object_info(r, (int)handles->data[i], &oi);
				if (rc) {
					probe_print(stderr, "Failed to get object info for handle %u (%d)\n", handles->data[i], rc);
					break;
				}
				probe_print(stdout, "%u\t%s\t%u bytes\t%ux%u\n", handles->data[i], oi.filename,
					oi.compressed_size, oi.img_width, oi.img_height);
			}
		}
	}

	free(handles);
	alarm(5);
	ptp_close_session(r);
	ptpip_device_close(r);
	ptp_close(r);
	alarm(0);
	return rc;
}

void fuji_session_emit(const char *json) { probe_print(stdout, "FUJI_EVENT %s\n", json); }

static int help(void) {
	printf("--probe-ip IP [--transport xapp|legacy] [--client-name NAME] [--limit N]\n");
	printf("              [--thumbnail HANDLE OUTPUT | --download HANDLE OUTPUT |\n");
	printf("               --gallery OUTPUT_DIR | --download-handles LIST OUTPUT_DIR]\n");
	printf("--test-wifi\n");
	printf("--probe-ip IP --session CACHE_DIR DOWNLOAD_DIR (persistent stdin commands)\n");
	printf("--dump-usb\n");
	printf("--test-discovery\n");
	return 0;
}

int main(int argc, char **argv) {
	if (argc >= 2 && !strcmp(argv[1], "--probe-ip")) {
		if (!getenv("FRAME_LINK_TRACE_ONLY")) probe_log_start(argc, argv);
		if (argc < 3) {
			probe_print(stderr, "--probe-ip requires a camera IP address\n");
			return probe_log_finish(2);
		}

		const char *ip_addr = argv[2];
		const char *client_name = "libfuji-mac";
		enum FujiTransport transport = FUJI_FEATURE_XAPP_WIRELESS_COMM;
		unsigned int limit = 20;
		struct ProbeTransfer transfer = {0};
		struct ProbeBatch batch = {0};
		for (int i = 3; i < argc; i++) {
			if (!strcmp(argv[i], "--transport")) {
				if (++i >= argc) {
					probe_print(stderr, "--transport requires xapp or legacy\n");
					return probe_log_finish(2);
				}
				if (!strcmp(argv[i], "xapp")) {
					transport = FUJI_FEATURE_XAPP_WIRELESS_COMM;
				} else if (!strcmp(argv[i], "legacy")) {
					transport = FUJI_FEATURE_WIRELESS_COMM;
				} else {
					probe_print(stderr, "Unknown transport '%s'\n", argv[i]);
					return probe_log_finish(2);
				}
			} else if (!strcmp(argv[i], "--client-name")) {
				if (++i >= argc) {
					probe_print(stderr, "--client-name requires a value\n");
					return probe_log_finish(2);
				}
				client_name = argv[i];
			} else if (!strcmp(argv[i], "--limit")) {
				if (++i >= argc) {
					probe_print(stderr, "--limit requires a non-negative integer\n");
					return probe_log_finish(2);
				}
				char *end = NULL;
				unsigned long value = strtoul(argv[i], &end, 10);
				if (argv[i][0] == '\0' || *end != '\0' || value > UINT32_MAX) {
					probe_print(stderr, "Invalid limit '%s'\n", argv[i]);
					return probe_log_finish(2);
				}
				limit = (unsigned int)value;
			} else if (!strcmp(argv[i], "--thumbnail") || !strcmp(argv[i], "--download")) {
				const char *option = argv[i];
				if (transfer.mode != PROBE_TRANSFER_NONE || batch.mode != PROBE_BATCH_NONE) {
					probe_print(stderr, "Only one transfer option can be used per probe\n");
					return probe_log_finish(2);
				}
				if (i + 2 >= argc) {
					probe_print(stderr, "%s requires an object handle and output path\n", option);
					return probe_log_finish(2);
				}
				if (probe_parse_positive_u32(argv[++i], &transfer.handle)) {
					probe_print(stderr, "Invalid object handle '%s'\n", argv[i]);
					return probe_log_finish(2);
				}
				transfer.output_path = argv[++i];
				transfer.mode = !strcmp(option, "--thumbnail")
					? PROBE_TRANSFER_THUMBNAIL : PROBE_TRANSFER_ORIGINAL;
			} else if (!strcmp(argv[i], "--session")) {
				if (i + 2 >= argc || transfer.mode != PROBE_TRANSFER_NONE || batch.mode != PROBE_BATCH_NONE) return probe_log_finish(2);
				batch.mode = PROBE_BATCH_SESSION;
				batch.output_dir = argv[++i];
				batch.download_dir = argv[++i];
			} else if (!strcmp(argv[i], "--gallery")) {
				if (transfer.mode != PROBE_TRANSFER_NONE || batch.mode != PROBE_BATCH_NONE) {
					probe_print(stderr, "Only one transfer option can be used per probe\n");
					return probe_log_finish(2);
				}
				if (++i >= argc) {
					probe_print(stderr, "--gallery requires an output directory\n");
					return probe_log_finish(2);
				}
				batch.mode = PROBE_BATCH_GALLERY;
				batch.output_dir = argv[i];
			} else if (!strcmp(argv[i], "--download-handles")) {
				if (transfer.mode != PROBE_TRANSFER_NONE || batch.mode != PROBE_BATCH_NONE) {
					probe_print(stderr, "Only one transfer option can be used per probe\n");
					return probe_log_finish(2);
				}
				if (i + 2 >= argc) {
					probe_print(stderr, "--download-handles requires a comma-separated handle list and output directory\n");
					return probe_log_finish(2);
				}
				batch.mode = PROBE_BATCH_DOWNLOADS;
				if (probe_parse_handle_list(argv[++i], &batch)) {
					free(batch.handles);
					return probe_log_finish(2);
				}
				batch.output_dir = argv[++i];
			} else {
				probe_print(stderr, "Unknown probe option '%s'\n", argv[i]);
				return probe_log_finish(2);
			}
		}
		int rc = fuji_probe_ip(ip_addr, transport, client_name, limit, &transfer, &batch);
		free(batch.handles);
		return probe_log_finish(rc);
	}

	int devnum = -1;
	for (int i = 1; i < argc; i++) {
		if (!strcmp(argv[i], "--test-wifi")) {
			int rc = fudge_test_all_cameras();
			plat_dbg("Result: %d\n", rc);
			return rc;
		}
		if (!strcmp(argv[i], "--dump-usb")) {
			return fudge_dump_usb(devnum);
		}
		if (!strcmp(argv[i], "--test-discovery")) {
			fuji_test_discovery(ptp_new(PTP_USB));
			return 1;
		}
		if (!strcmp(argv[i], "--help")) {
			return help();
		}
		printf("Invalid arg '%s'\n", argv[i]);
		return -1;
	}

	help();

	return 0;
}
