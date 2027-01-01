import { useState, type ComponentProps } from "react";
import { coverSource, keepCover } from "./coverCache";
import { isCover } from "./text";

// WebKit can report the rendered dimensions of an SVG thumbnail.
function sizedByBox(image: HTMLImageElement) {
  return (
    image.naturalWidth === image.clientWidth ||
    image.naturalHeight === image.clientHeight
  );
}

export function Cover({
  src,
  eager,
  persist = false,
  onFail,
}: {
  src: string;
  eager: boolean;
  persist?: boolean;
  onFail: () => void;
}) {
  const [failed, setFailed] = useState<string>();
  const kind = persist ? "resume" : "preview";
  const source = failed !== src ? coverSource(src, kind) : src;
  const cached = source !== src;
  return (
    <img
      src={source}
      alt=""
      draggable={false}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
      decoding="async"
      referrerPolicy="no-referrer"
      // A cover already in memory shows at once; one from the network fades in.
      ref={(image) => {
        // Reject known icons before paint. Leave ambiguous sizes to onLoad.
        // Reattaching the ref during a resize must not reclassify a cover
        // whose intrinsic size we already checked.
        if (
          !image?.complete ||
          !image.naturalWidth ||
          image.hasAttribute("data-loaded")
        )
          return;
        if (isCover(image)) loaded(image);
        else if (image.clientWidth && !sizedByBox(image)) onFail();
      }}
      onLoad={(event) => {
        const image = event.currentTarget;
        if (!isCover(image)) {
          // Check its intrinsic size before rejecting it as a publisher icon.
          if (!sizedByBox(image)) return onFail();
          const probe = new Image();
          probe.referrerPolicy = "no-referrer";
          probe.onload = () => {
            if (!image.isConnected || image.src !== probe.src) return;
            if (!isCover(probe)) return onFail();
            loaded(image);
            if (failed !== src)
              void keepCover(image, src, kind).catch(() => {});
          };
          probe.onerror = onFail;
          probe.src = image.src;
          return;
        }
        loaded(image);
        if (failed !== src) void keepCover(image, src, kind).catch(() => {});
      }}
      onError={() => {
        if (!cached) return onFail();
        setFailed(src);
      }}
    />
  );
}

function loaded(image: HTMLImageElement) {
  image.dataset.loaded = "";
}

// Magazine covers and favicons may be smaller than an article preview.
export function CachedImage({
  src,
  kind,
  onError,
  ...props
}: ComponentProps<"img"> & { src: string; kind: "icon" | "magazine" }) {
  const [failed, setFailed] = useState<string>();
  const source = failed !== src ? coverSource(src, kind) : src;
  return (
    <img
      {...props}
      src={source}
      onLoad={(e) => {
        if (failed !== src)
          void keepCover(e.currentTarget, src, kind).catch(() => {});
      }}
      onError={(e) => {
        if (source !== src) setFailed(src);
        else onError?.(e);
      }}
    />
  );
}
