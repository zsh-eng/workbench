#include "gallery_session.h"
#ifdef NDEBUG
#undef NDEBUG
#endif
#include <assert.h>
#include <stdlib.h>
#include <stdio.h>
int main(void) {
    const uint8_t bytes[] = {2,0,0,0,42,0,0,0,7,0,0,0};
    struct PtpArray *out = NULL;
    assert(!fuji_decode_gallery_handles(bytes, sizeof(bytes), &out));
    assert(out->length == 2 && out->data[0] == 42 && out->data[1] == 7); free(out);
    for (size_t n = 0; n < sizeof(bytes); n++) {
        assert(fuji_decode_gallery_handles(bytes, n, &out)); assert(out == NULL);
    }
    const uint8_t empty[] = {0,0,0,0};
    assert(!fuji_decode_gallery_handles(empty, 4, &out)); assert(!out->length); free(out);
    const uint8_t bad[][12] = {
        {2,0,0,0,42,0,0,0,42,0,0,0}, // duplicate
        {2,0,0,0,42,0,0,0,0,0,0,0}, // invalid zero
        {2,0,0,0,42,0,0,0,255,255,255,255}, // sentinel
        {255,255,255,255}, // overflow/count cap
        {0}, // undeclared trailing bytes
    };
    for (size_t i = 0; i < sizeof(bad)/sizeof(bad[0]); i++) assert(fuji_decode_gallery_handles(bad[i], 12, &out));
    puts("D621 decoder: order, gaps, empty, truncation, duplicate, sentinel and bounds checks passed");
    return 0;
}
