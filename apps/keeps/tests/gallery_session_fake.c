// Offline camera boundary for the real session implementation. No sockets/BLE.
#include "gallery_session.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static unsigned char payload[128] = {0xff, 0xd8, 0xff};
static const char *scenario;
static unsigned int reads;
static int original;
static struct PtpUserPriv priv = {.camera_state = 6, .transport = FUJI_FEATURE_XAPP_WIRELESS_COMM};
int ptp_set_prop_value16(struct PtpRuntime *r, int code, uint16_t value) {
    if (code != PTP_DPC_FUJI_CompressSmall_D226 || value != 0) return PTP_RUNTIME_ERR;
    original = 0;
    return 0;
}
fujipriv_t *fuji_get(struct PtpRuntime *r) { return &priv; }
void fuji_session_emit(const char *json) { printf("FUJI_EVENT %s\n", json); fflush(stdout); }
uint8_t *ptp_get_payload(struct PtpRuntime *r) { return payload; }
unsigned int ptp_get_payload_length(struct PtpRuntime *r) { return sizeof(payload); }
int ptp_get_object_info(struct PtpRuntime *r, uint32_t handle, struct PtpObjectInfo *oi) {
    memset(oi, 0, sizeof(*oi)); reads++;
    snprintf(oi->filename, sizeof(oi->filename), "photo-%d.JPG", handle);
    snprintf(oi->date_created, sizeof(oi->date_created), "20260913T120000");
    strcpy(oi->keywords, "Orientation: 8");
    oi->compressed_size = original ? 16 : (!strcmp(scenario, "changed") && reads > 1 ? 17 : 167936);
    if (original && !strcmp(scenario, "swapped")) strcpy(oi->filename, "other.JPG");
    oi->obj_format = 0x3801; oi->img_width = 6240; oi->img_height = 4160;
    return !strcmp(scenario, "metadata-error") ? PTP_IO_ERR : 0;
}
int fuji_get_thumb_after_info(struct PtpRuntime *r, int handle, unsigned int *offset, unsigned int *length) {
    *offset = 0; *length = !strcmp(scenario, "empty-thumb") ? 0 : sizeof(payload); return 0;
}
int fuji_download_file_ex(struct PtpRuntime *r, int handle,
    int (*info)(void *, struct PtpObjectInfo *),
    int (*chunk)(void *, void *, unsigned int, unsigned int, unsigned int), void *arg) {
    static int transfers;
    if (!strcmp(scenario, "reuse") && transfers++) return PTP_IO_ERR;
    original = 1;
    struct PtpObjectInfo oi; ptp_get_object_info(r, handle, &oi);
    if (info(arg, &oi)) return PTP_RUNTIME_ERR;
    if (chunk(arg, payload, 8, 0, 16)) return PTP_CANCELED;
    if (!strcmp(scenario, "stall")) sleep(30); // Cancellation fixture; tests terminate this child.
    if (!strcmp(scenario, "short")) return 0;
    if (!strcmp(scenario, "oversized")) return chunk(arg, payload, 9, 8, 16) ? PTP_CANCELED : 0;
    return chunk(arg, payload, 8, 8, 16) ? PTP_CANCELED : 0;
}
int main(int argc, char **argv) {
    if (argc != 4) return 2;
    scenario = argv[3];
    if (!strcmp(scenario, "trace")) {
        puts("FUJI_LINK scan\nFUJI_LINK link\nFUJI_LINK services\nFUJI_LINK confirm\nFUJI_LINK register");
        puts("Camera WiFi SSID: test-private-network\nFUJI_LINK network_read\nFUJI_LINK ap_start\nFUJI_LINK ap_rejected\nFUJI_LINK ap_busy\nFUJI_LINK ap_retry\nFUJI_LINK ap_ready");
        puts("FUJI_LINK wifi_join\nFUJI_LINK wifi_join\nPHASE tcp_connect\nPTP: Connection refused - probably invalid IP\nPHASE tcp_connect\nAPP: PHASE initialize");
        puts("APP: PHASE session_open\nAPP: PHASE access_wait\nAPP: PHASE gallery_setup\nPHASE object_list");
    }
    struct PtpArray *handles = calloc(1, sizeof(*handles) + 2 * sizeof(uint32_t));
    handles->length = !strcmp(scenario, "empty") ? 0 : 2;
    handles->data[0] = 7; handles->data[1] = 42;
    int rc = fuji_gallery_session(NULL, handles, argv[1], argv[2]);
    alarm(0); free(handles); return rc;
}
