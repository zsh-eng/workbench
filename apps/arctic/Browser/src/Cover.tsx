import { useState, type ComponentProps } from "react";
import { coverSource, keepCover } from "./coverCache";
import { isCover } from "./text";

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
        // A picture already in memory shows, or gives way, before paint.
        if (!image?.complete || !image.naturalWidth) return;
        if (isCover(image)) loaded(image);
        else onFail();
      }}
      onLoad={(event) => {
        const image = event.currentTarget;
        if (!isCover(image)) return onFail();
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

/** A picture that arrived; a square or tall one shows whole in a magazine. */
function loaded(image: HTMLImageElement) {
  if (image.naturalWidth / image.naturalHeight < 1.6)
    image.dataset.shape = "upright";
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
