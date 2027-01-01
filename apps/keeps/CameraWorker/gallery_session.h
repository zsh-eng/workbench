#ifndef FUJI_GALLERY_SESSION_H
#define FUJI_GALLERY_SESSION_H
#include "fuji.h"
void fuji_session_emit(const char *json);
int fuji_decode_gallery_handles(const uint8_t *bytes, size_t size, struct PtpArray **out);
int fuji_gallery_session(struct PtpRuntime *r, const struct PtpArray *handles,
    const char *cache_dir, const char *download_dir);
#endif
