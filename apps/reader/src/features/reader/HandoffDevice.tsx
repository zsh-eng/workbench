import { DeviceModel } from "@/features/devices/DeviceModel";
import { useSyncDeviceNames } from "@/features/sync-history/device-names";
import { handoffDevice, deviceWords } from "./handoff";
import "./handoff.css";

function useDevice(id: string) {
  const names = useSyncDeviceNames({ enabled: false });
  return handoffDevice(names.pill(id));
}
export function HandoffDevice({ id }: { id: string }) {
  return <DeviceModel kind={useDevice(id)} className="handoff-device" motion="notice" />;
}
export function HandoffWords({ id, page }: { id: string; page?: number }) {
  const name = deviceWords[useDevice(id)];
  return page === undefined ? (
    <>Resumed from {name}</>
  ) : (
    <>
      Page {page} on {name}
    </>
  );
}
