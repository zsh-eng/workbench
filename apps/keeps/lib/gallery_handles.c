#include "gallery_session.h"
#include <stdlib.h>
#include <string.h>

static uint32_t word(const uint8_t *p) {
    return (uint32_t)p[0] | (uint32_t)p[1] << 8 | (uint32_t)p[2] << 16 | (uint32_t)p[3] << 24;
}
static int compare(const void *a, const void *b) {
    uint32_t x = *(const uint32_t *)a, y = *(const uint32_t *)b;
    return (x > y) - (x < y);
}
int fuji_decode_gallery_handles(const uint8_t *bytes, size_t size, struct PtpArray **out) {
    *out = NULL;
    if (!bytes || size < 4) return PTP_RUNTIME_ERR;
    uint32_t count = word(bytes);
    // Client resource limit, not a camera capability claim.
    if (count > 100000 || size != 4 + (size_t)count * 4) return PTP_RUNTIME_ERR;
    struct PtpArray *list = malloc(sizeof(*list) + (size_t)count * sizeof(list->data[0]));
    uint32_t *sorted = malloc((count ? count : 1) * sizeof(uint32_t));
    if (!list || !sorted) { free(list); free(sorted); return PTP_RUNTIME_ERR; }
    list->length = count;
    for (uint32_t i = 0; i < count; i++) {
        uint32_t handle = word(bytes + 4 + i * 4);
        if (!handle || handle == UINT32_MAX) { free(list); free(sorted); return PTP_RUNTIME_ERR; }
        sorted[i] = list->data[i] = handle;
    }
    qsort(sorted, count, sizeof(*sorted), compare);
    for (uint32_t i = 1; i < count; i++) {
        if (sorted[i] == sorted[i - 1]) { free(list); free(sorted); return PTP_RUNTIME_ERR; }
    }
    free(sorted); *out = list; return 0;
}
