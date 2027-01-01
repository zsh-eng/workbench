// The pinned libpict no_usb.c omits these hooks. No USB context or device
// list exists in this build. TCP uses libpict's separate IP backend.
#include <libpict.h>
void ptpusb_free_device_list_entry(void *entry) {}
void ptp_comm_deinit(struct PtpRuntime *r) {}
