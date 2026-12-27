import { showLiftToast } from "@/components/ui/lift-toast";
import { DeviceModel, type DeviceKind } from "@/features/devices/DeviceModel";
import { deviceWords } from "@/features/reader/handoff";

/** Only the sample position changes. Never look up the visitor's devices. */
export function showSamplePlace(kind: DeviceKind, page: number | undefined, jump: () => void) {
  const name = deviceWords[kind];
  return showLiftToast({
    icon: () => <DeviceModel kind={kind} className="handoff-device" motion="notice" />,
    message: page === undefined ? "Resumed from " + name : "Page " + page + " on " + name,
    duration: page === undefined ? 6000 : 10000,
    action: { label: page === undefined ? "Undo" : "Continue", onSelect: jump },
  });
}
