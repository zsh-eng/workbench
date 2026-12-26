import { useState } from "react";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { useSyncDeviceNames } from "@/features/sync-history/device-names";
import { MonitorSmartphone, Smartphone, Tablet, Laptop } from "lucide-react";
import { handoffDevice, deviceWords } from "./handoff";
import "./handoff.css";

// Only the chosen device and finish load. The outline works offline even
// if this browser has never downloaded the corresponding model.
const urls = import.meta.glob<string>("./devices/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});
function useDevice(id: string) {
  const names = useSyncDeviceNames({ enabled: false });
  return handoffDevice(names.pill(id));
}
export function HandoffDevice({ id }: { id: string }) {
  const kind = useDevice(id);
  const { settings } = useReaderSettings();
  const dark =
    settings.theme === "dark" || settings.theme === "night" || settings.theme === "flexoki-dark";
  const url = urls["./devices/" + kind + "-" + (dark ? "dark" : "light") + ".webp"];
  const [loaded, done] = useState("");
  const Glyph =
    kind === "iphone" || kind === "phone"
      ? Smartphone
      : kind === "ipad" || kind === "tablet"
        ? Tablet
        : kind === "macbook" || kind === "laptop"
          ? Laptop
          : MonitorSmartphone;
  return (
    <span className="handoff-device">
      {loaded !== url && <Glyph />}
      <img
        key={url}
        alt=""
        draggable={false}
        src={url}
        onLoad={() => done(url)}
        hidden={loaded !== url}
      />
    </span>
  );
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
