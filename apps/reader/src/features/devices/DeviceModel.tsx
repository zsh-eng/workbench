import { useMemo, useState, useSyncExternalStore } from "react";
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
  query: "?url&no-inline",
  import: "default",
});

// On a first visit the worker can take control before or after the image
// finishes. Observe the request at mount, then replay successful early loads
// through the worker using the browser's HTTP cache.
function cacheEarlyImage(image: HTMLImageElement | null) {
  const worker = navigator.serviceWorker;
  if (!image || !worker || worker.controller) return;
  image.addEventListener(
    "load",
    () => {
      const url = image.currentSrc;
      const cache = () => void fetch(url, { cache: "force-cache" }).catch(() => {});
      if (worker.controller) cache();
      else worker.addEventListener("controllerchange", cache, { once: true });
    },
    { once: true },
  );
}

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

// Pick a single URL before mounting the image. WebKit can fetch both the
// fallback still and the selected strip when React mounts a <picture>.
function useMatches(query: string | undefined) {
  const media = useMemo(() => (query ? window.matchMedia(query) : undefined), [query]);
  return useSyncExternalStore(
    (notify) => {
      media?.addEventListener("change", notify);
      return () => media?.removeEventListener("change", notify);
    },
    () => media?.matches ?? false,
  );
}

export function DeviceModel({
  kind,
  motion,
  className,
}: {
  kind: DeviceKind;
  motion?: "current" | "notice" | "preview";
  className: string;
}) {
  const { settings } = useReaderSettings();
  const dark = isNightPaper(settings.theme);
  const base = "../reader/devices/" + kind + "-" + (dark ? "dark" : "light");
  const canPlay = useMatches(motion && "(prefers-reduced-motion: no-preference)");
  const desktop = useMatches(
    motion === "current" ? "(min-width: 768px) and (min-resolution: 2dppx)" : undefined,
  );
  const frames = { notice: 128, current: desktop ? 224 : 192, preview: 320 };
  const [loaded, setLoaded] = useState("");
  const [failed, setFailed] = useState("");
  const animate = motion && canPlay && failed !== base;
  const size = animate ? frames[motion] : 256;
  const url = urls[base + "-" + size + ".webp"];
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
        ref={import.meta.env.PROD ? cacheEarlyImage : undefined}
        onLoad={() => setLoaded(url)}
        onError={() => {
          setLoaded("");
          setFailed(base);
        }}
        hidden={loaded !== url}
      />
    </span>
  );
}
