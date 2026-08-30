#include <stdio.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>
#include <stdarg.h>
#include <errno.h>
#include <time.h>
#include <libpict.h>
#include <fuji.h>
#include <app.h>
#include <fp.h>
#include <signal.h>
#include <sys/stat.h>
#include <unistd.h>
#include <sys/wait.h>

void nothing(int x) {}

pid_t child_pid = -1;
static FILE *probe_log_file = NULL;
static char probe_log_path[512];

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
		fclose(probe_log_file);
		probe_log_file = NULL;
	}
	return rc;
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

static int fuji_probe_ip(const char *ip_addr, enum FujiTransport transport, const char *client_name, unsigned int limit) {
	struct PtpRuntime *r = fuji_ptp_new(PTP_IP_USB);
	if (r == NULL) {
		probe_print(stderr, "Failed to create PTP runtime\n");
		return 1;
	}

	fuji_get(r)->transport = transport;
	snprintf(fuji_get(r)->ip_address, sizeof(fuji_get(r)->ip_address), "%s", ip_addr);

	probe_print(stdout, "Connecting to %s:%d in %s mode...\n", ip_addr, FUJI_CMD_IP_PORT,
		transport == FUJI_FEATURE_XAPP_WIRELESS_COMM ? "XApp" : "legacy wireless");
	int rc = ptpip_connect(r, ip_addr, FUJI_CMD_IP_PORT, 1);
	if (rc) {
		probe_print(stderr, "TCP connection failed (%d)\n", rc);
		ptp_close(r);
		return rc;
	}

	rc = fuji_setup(r, client_name);
	if (rc) {
		probe_print(stderr, "Fuji PTP/IP handshake failed (%d)\n", rc);
		ptpip_device_close(r);
		ptp_close(r);
		return rc;
	}

	struct PtpArray *handles = NULL;
	rc = ptp_fuji_get_object_handles(r, &handles);
	if (rc) {
		probe_print(stderr, "Failed to list object handles (%d)\n", rc);
	} else {
		probe_print(stdout, "PTP/IP handshake succeeded.\n");
		probe_print(stdout, "Camera state: %d\n", fuji_get(r)->camera_state);
		probe_print(stdout, "Object count: %u\n", handles->length);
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

	free(handles);
	ptp_close_session(r);
	ptpip_device_close(r);
	ptp_close(r);
	return rc;
}

static int help(void) {
	printf("--probe-ip IP [--transport xapp|legacy] [--client-name NAME] [--limit N]\n");
	printf("--test-wifi\n");
	printf("--dump-usb\n");
	printf("--test-discovery\n");
	return 0;
}

int main(int argc, char **argv) {
	if (argc >= 2 && !strcmp(argv[1], "--probe-ip")) {
		probe_log_start(argc, argv);
		if (argc < 3) {
			probe_print(stderr, "--probe-ip requires a camera IP address\n");
			return probe_log_finish(2);
		}

		const char *ip_addr = argv[2];
		const char *client_name = "libfuji-cli";
		enum FujiTransport transport = FUJI_FEATURE_XAPP_WIRELESS_COMM;
		unsigned int limit = 20;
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
			} else {
				probe_print(stderr, "Unknown probe option '%s'\n", argv[i]);
				return probe_log_finish(2);
			}
		}
		return probe_log_finish(fuji_probe_ip(ip_addr, transport, client_name, limit));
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
