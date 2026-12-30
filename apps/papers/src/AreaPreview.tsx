import { useEffect, useRef } from "react";
import type { Mark } from "./model";
import { usePapers } from "./context";

export function AreaPreview({ item }: { item: Mark }) {
  const { library, data } = usePapers();
  const host = useRef<HTMLSpanElement>(null);
  const anchor = item.anchors[0];
  const pdf = data.editions.find((e) => e.id === item.editionId)?.pdf;
  const present = pdf && data.available.has(pdf.id);
  useEffect(() => {
    const node = host.current;
    if (!node || !present || !pdf || !anchor?.rects.length) return;
    let url: string | undefined;
    let controller: AbortController | undefined;
    function release() {
      controller?.abort();
      if (url) URL.revokeObjectURL(url);
      url = undefined;
      node?.replaceChildren();
    }
    const observer = new IntersectionObserver(
      ([entry]) => {
        release();
        if (!entry.isIntersecting) return;
        controller = new AbortController();
        const signal = controller.signal;
        void import("./reader/clips")
          .then(({ crop }) => crop(library, pdf, anchor, signal))
          .then((blob) => {
            if (signal.aborted) return;
            const image = new Image();
            image.alt = "Selected area on page " + anchor.page;
            url = URL.createObjectURL(blob);
            image.src = url;
            node.replaceChildren(image);
          })
          .catch(() => {
            if (!signal.aborted) node.textContent = "View area in PDF";
          });
      },
      { rootMargin: "150px" },
    );
    observer.observe(node);
    return () => {
      observer.disconnect();
      release();
    };
  }, [library, anchor, pdf, present]);
  if (!present || !anchor?.rects.length) return <span>Selected area</span>;
  const [x1, y1, x2, y2] = anchor.rects[0];
  const ratio = Math.abs(x2 - x1) / Math.abs(y2 - y1);
  return (
    <span
      ref={host}
      className="area-preview-image"
      style={{ aspectRatio: ratio > 0 && Number.isFinite(ratio) ? String(ratio) : "2" }}
    />
  );
}
