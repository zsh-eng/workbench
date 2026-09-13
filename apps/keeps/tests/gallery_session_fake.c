// Offline camera boundary for the real session implementation. No sockets/BLE.
#include "gallery_session.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>
static unsigned char payload[128] = {0xff, 0xd8, 0xff};
static const char *scenario;
static unsigned int reads;
static struct PtpUserPriv priv = {.camera_state = 6};
fujipriv_t *fuji_get(struct PtpRuntime *r) { return &priv; }
void fuji_session_emit(const char *json) { printf("FUJI_EVENT %s\n", json); fflush(stdout); }
uint8_t *ptp_get_payload(struct PtpRuntime *r) { return payload; }
unsigned int ptp_get_payload_length(struct PtpRuntime *r) { return sizeof(payload); }
int ptp_get_object_info(struct PtpRuntime *r, uint32_t handle, struct PtpObjectInfo *oi) {
    memset(oi, 0, sizeof(*oi)); reads++;
    snprintf(oi->filename, sizeof(oi->filename), "photo-%d.JPG", handle);
    snprintf(oi->date_created, sizeof(oi->date_created), "20260913T120000");
    oi->compressed_size = !strcmp(scenario, "changed") && reads > 1 ? 17 : 16;
    oi->obj_format = 0x3801; oi->img_width = 6240; oi->img_height = 4160;
    return !strcmp(scenario, "metadata-error") ? PTP_IO_ERR : 0;
}
int fuji_get_thumb(struct PtpRuntime *r, int handle, unsigned int *offset, unsigned int *length) {
    *offset = 0; *length = !strcmp(scenario, "empty-thumb") ? 0 : sizeof(payload); return 0;
}
int fuji_download_file_ex(struct PtpRuntime *r, int handle,
    int (*info)(void *, struct PtpObjectInfo *),
    int (*chunk)(void *, void *, unsigned int, unsigned int, unsigned int), void *arg) {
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
    struct PtpArray *handles = calloc(1, sizeof(*handles) + 2 * sizeof(uint32_t));
    handles->length = !strcmp(scenario, "empty") ? 0 : 2;
    handles->data[0] = 7; handles->data[1] = 42;
    int rc = fuji_gallery_session(NULL, handles, argv[1], argv[2]);
    alarm(0); free(handles); return rc;
}
