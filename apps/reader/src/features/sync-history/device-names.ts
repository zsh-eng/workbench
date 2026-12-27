import { getLabRuntime } from "@/features/sync-lab/runtime";
import { useAuth } from "@/hooks/use-auth";
import { honoClient } from "@/lib/api";
import { getOrCreateDeviceId } from "@/lib/device";
import { SHARED_STORAGE_SUFFIX } from "@/lib/shared-api";
import type { DeviceType } from "@/types/session";
import { deviceHere, type DevicePillNamer } from "./device-pill";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";

/** A device that syncs this account, by the ID its records carry. */
export interface SyncDevice {
  clientId: string;
  /** "iPhone", "Mac or iPad", or "" when its user agent says too little. */
  label: string;
  browser: string;
  deviceType: DeviceType | null;
  lastActiveAt: string | null;
}

export interface SyncDeviceNames extends DevicePillNamer {
  devices: readonly SyncDevice[];
  /** "this device", "your iPhone", or "another device". */
  name(deviceId: string | null): string;
  type(deviceId: string | null): DeviceType | null;
  /** This device's ID, as its records carry it. */
  localId: string;
}

const CACHE_KEY = "reader-sync-device-names-v2" + SHARED_STORAGE_SUFFIX;

interface DeviceAgent {
  os?: string | null;
  browser?: string | null;
  deviceType?: string | null;
  deviceName?: string | null;
}

/**
 * iPadOS Safari, and Reader on an iPad's Home Screen, send a Mac's user
 * agent, and the server keeps nothing else about a device: an iPad could
 * report its touch points, but only to itself. Only a browser that names
 * itself as no iPad browser does, Chrome or Firefox for macOS, proves a
 * Mac. Edge sends the same name on both.
 */
function macOrIPad(device: DeviceAgent): boolean {
  const os = (device.os ?? "").toLowerCase();
  const browser = device.browser ?? "";
  return os.includes("mac") && browser !== "Chrome" && browser !== "Firefox";
}

/**
 * The name the server made up from the user agent ("Mobile Safari on iOS",
 * "Unknown Device"), which says less than the plain names below.
 */
function serverGuess(device: DeviceAgent): boolean {
  return (
    device.deviceName === `${device.browser} on ${device.os}` ||
    device.deviceName === "Unknown Device"
  );
}

/** A plain name from the user agent's OS and form, as Apple names its devices. */
function deviceLabel(device: DeviceAgent): string {
  if (device.deviceName && !serverGuess(device)) return device.deviceName;
  const os = (device.os ?? "").toLowerCase();
  const tablet = device.deviceType === "tablet";
  if (os.includes("ios")) return tablet ? "iPad" : "iPhone";
  if (os.includes("ipados")) return "iPad";
  if (macOrIPad(device)) return "Mac or iPad";
  if (os.includes("mac")) return "Mac";
  if (os.includes("android")) return tablet ? "Android tablet" : "Android phone";
  if (os.includes("windows")) return "Windows PC";
  if (os.includes("chrom")) return "Chromebook";
  if (os.includes("linux") || os.includes("ubuntu")) return "Linux computer";
  return "";
}

const deviceType = (value: unknown): DeviceType | null =>
  value === "mobile" || value === "tablet" || value === "desktop" ? value : null;

/**
 * Two devices with one name get their browsers: "iPhone (Chrome)". Two
 * that still match keep the name; the times beside them tell them apart.
 */
function distinguish(devices: readonly SyncDevice[]) {
  const first = new Map<string, string>();
  const multiple = new Set<string>();
  for (const { label, browser } of devices) {
    if (!first.has(label)) first.set(label, browser);
    else if (first.get(label) !== browser) multiple.add(label);
  }
  return devices.map((device) =>
    device.label && device.browser && multiple.has(device.label)
      ? { ...device, label: `${device.label} (${device.browser})` }
      : device,
  );
}

type DeviceEntry = DeviceAgent & { clientId: string; lastActiveAt?: string | null };

function normalize(device: DeviceEntry): SyncDevice {
  return {
    clientId: device.clientId,
    label: deviceLabel(device),
    browser:
      device.browser && device.browser !== "Unknown" ? device.browser.replace(/^Mobile /, "") : "",
    deviceType:
      (!device.deviceName || serverGuess(device)) && macOrIPad(device)
        ? null
        : deviceType(device.deviceType),
    lastActiveAt: device.lastActiveAt ?? null,
  };
}

function readCache(key: string): SyncDevice[] | undefined {
  try {
    const saved = localStorage.getItem(key);
    if (!saved) return;
    const rows: SyncDevice[] = JSON.parse(saved);
    if (
      Array.isArray(rows) &&
      rows.every(
        (row) =>
          typeof row?.clientId === "string" &&
          typeof row.label === "string" &&
          typeof row.browser === "string" &&
          deviceType(row.deviceType) === row.deviceType &&
          (row.lastActiveAt === null || typeof row.lastActiveAt === "string"),
      )
    )
      return rows;
  } catch {
    // A broken cache should not prevent a fresh request.
  }
}

/** Devices are keyed by sync client ID. A browser session has no such ID. */
export function useSyncDevices(enabled = true) {
  const { user, isAuthenticated, isLoading } = useAuth();
  const userId = !isLoading && isAuthenticated && !getLabRuntime() ? user?.id : undefined;
  const key = CACHE_KEY + ":" + userId;
  return useQuery({
    networkMode: "online",
    queryKey: ["sync-devices", userId],
    enabled: enabled && !!userId,
    initialData: () => (userId ? readCache(key) : undefined),
    initialDataUpdatedAt: 0,
    staleTime: 5 * 60_000,
    queryFn: async (): Promise<SyncDevice[]> => {
      const response = await honoClient.api.devices.$get();
      if (!response.ok) throw new Error("Could not load devices");
      const { devices } = (await response.json()) as { devices: DeviceEntry[] };
      const named = devices.map(normalize);
      try {
        localStorage.setItem(key, JSON.stringify(named));
      } catch {
        // A full or blocked store names devices only while online.
      }
      return named;
    },
  });
}

export function useSyncDeviceNames({
  enabled = true,
}: {
  /** False keeps to the remembered names and asks the server for none. */
  enabled?: boolean;
} = {}): SyncDeviceNames {
  const { data } = useSyncDevices(enabled);
  return useMemo(() => {
    const localId = getOrCreateDeviceId();
    const here = deviceHere();
    const devices = distinguish(data ?? []);
    const byId = new Map(devices.map((device) => [device.clientId, device]));
    return {
      pill(deviceId) {
        if (deviceId === null || deviceId === localId)
          return { words: `this ${here.label}`, type: here.type, here: true };
        const device = byId.get(deviceId);
        return {
          words: device?.label ? `your ${device.label}` : "another device",
          type: device?.deviceType ?? null,
          here: false,
        };
      },
      devices,
      localId,
      name(deviceId) {
        if (deviceId === null || deviceId === localId) return "this device";
        const label = byId.get(deviceId)?.label;
        return label ? `your ${label}` : "another device";
      },
      type(deviceId) {
        if (deviceId === null || deviceId === localId) return null;
        return byId.get(deviceId)?.deviceType ?? null;
      },
    };
  }, [data]);
}
