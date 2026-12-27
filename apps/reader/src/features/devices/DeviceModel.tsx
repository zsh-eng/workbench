import { useState } from "react";
import { isNightPaper } from "@/lib/reader-papers";
import { useReaderSettings } from "@/hooks/use-reader-settings";
import { MonitorSmartphone, Smartphone, Tablet, Laptop } from "lucide-react";
import type { deviceWords } from "@/features/reader/handoff";
import "./device-model.css";

export type DeviceKind = keyof typeof deviceWords;

// Only the chosen device and finish load. The outline works offline even
// if this browser has never downloaded the corresponding model.
const urls = import.meta.glob<string>("../reader/devices/*.webp", {
  eager: true,
  query: "?url",
  import: "default",
});

export function DeviceGlyph({ kind }: { kind: DeviceKind }) {
  const Glyph =
    kind === "iphone" || kind === "phone"
      ? Smartphone
      : kind === "ipad" || kind === "tablet"
        ? Tablet
        : kind === "macbook" || kind === "laptop"
          ? Laptop
          : MonitorSmartphone;
  return <Glyph className="size-[18px]" aria-hidden />;
}

export function DeviceModel({
  kind,
  animate = false,
  className,
}: {
  kind: DeviceKind;
  animate?: boolean;
  className: string;
}) {
  const { settings } = useReaderSettings();
  const dark = isNightPaper(settings.theme);
  const url = urls["../reader/devices/" + kind + "-" + (dark ? "dark" : "light") + ".webp"];
  const [loaded, done] = useState("");
  return (
    <span
      aria-hidden="true"
      className={className}
      data-device-model={kind}
      data-animate={animate || undefined}
    >
      {loaded !== url && <DeviceGlyph kind={kind} />}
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
