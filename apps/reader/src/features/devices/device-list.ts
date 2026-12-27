import type { SyncDevice } from "@/features/sync-history/device-names";
import type { DeviceKind } from "./DeviceModel";

const DAY = 86_400_000;
export const RECENT_MS = 30 * DAY;

export function modelFor({
  label,
  deviceType,
}: Pick<SyncDevice, "label" | "deviceType">): DeviceKind {
  if (label === "Mac or iPad") return "other";
  if (label === "Mac" || label === "MacBook") return "macbook";
  if (label === "iPhone") return "iphone";
  if (label === "iPad") return "ipad";
  if (deviceType === "tablet" || label === "Android tablet") return "tablet";
  if (deviceType === "mobile" || label === "Android phone") return "phone";
  if (deviceType === "desktop" && label) return "laptop";
  return "other";
}

export type OtherDevice = SyncDevice & { lastSeen: number | null };

/** Use elapsed time, including through clock changes. Keep undated devices
 * visible: we can't establish that they're older than the cutoff. */
export function groupDevices(devices: readonly SyncDevice[], localId: string, now: number) {
  const recent: OtherDevice[] = [];
  const older: OtherDevice[] = [];
  let current: SyncDevice | undefined;
  let nextChange = Infinity;
  for (const device of devices) {
    if (device.clientId === localId) {
      current = device;
      continue;
    }
    const stamp = Date.parse(device.lastActiveAt ?? "");
    const lastSeen = Number.isFinite(stamp) ? stamp : null;
    const entry = { ...device, lastSeen };
    if (lastSeen !== null && lastSeen < now - RECENT_MS) {
      older.push(entry);
    } else {
      recent.push(entry);
      if (lastSeen !== null) nextChange = Math.min(nextChange, lastSeen + RECENT_MS + 1);
    }
  }
  const latestFirst = (a: OtherDevice, b: OtherDevice) =>
    (b.lastSeen ?? -Infinity) - (a.lastSeen ?? -Infinity) || a.clientId.localeCompare(b.clientId);
  return { current, recent: recent.sort(latestFirst), older: older.sort(latestFirst), nextChange };
}
