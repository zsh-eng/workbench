import { useEffect, useRef, useState } from "react";
import type { Mounted } from "pele/lazy";

/**
 * Draws `source` with Pele into the element that takes `hostRef`. Pele is an
 * imperative renderer that loads on demand, so an effect mounts the diagram
 * and destroys it when the source changes or the component leaves.
 * `error` is the reason that the current source could not be drawn.
 */
export function usePeleDiagram(source: string) {
  const hostRef = useRef<HTMLDivElement>(null);
  const [failure, setFailure] = useState<{ source: string; message: string } | null>(null);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    let cancelled = false;
    let mounted: Mounted | undefined;
    host.innerHTML = "";
    void import("pele/lazy")
      .then(async (pele) => {
        const type = pele.detectType(source);
        if (type && !pele.registered(type)) await pele.load(type);
        if (cancelled || !host.isConnected) return;
        mounted = pele.mount(host, source, {
          fontSize: 12.5,
          padding: 8,
          links: false,
          images: false,
        });
        // This source draws now: an earlier failure of it is over.
        setFailure(null);
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        setFailure({
          source,
          message: err instanceof Error ? err.message : "Could not draw diagram.",
        });
      });
    return () => {
      cancelled = true;
      mounted?.destroy();
    };
  }, [source]);

  // A failure belongs to its source: a new source starts with none.
  return { hostRef, error: failure?.source === source ? failure.message : null };
}
