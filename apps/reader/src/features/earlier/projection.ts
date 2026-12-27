import { useMemo, useState } from "react";
import type { Highlight } from "@/types/highlight";
import { sameRange } from "./match";
import type { Edition } from "./store";

// A later Reader mark owns its editing tools and full ink. The older
// evidence remains available on the same margin button.
export function projectHighlights(
  edition: Edition | undefined,
  native: Highlight[],
  visit?: string,
) {
  const visible = new Map<string, Edition["passages"][number]>();
  const overlays: Highlight[] = [];
  if (edition && !edition.separate) {
    for (const p of edition.passages) {
      if (edition.hidden && visit !== p.highlight.id) continue;
      const existing = native.find((h) => h.color !== "invisible" && sameRange(p.highlight, h));
      visible.set(existing?.id ?? p.highlight.id, p);
      if (!existing) overlays.push(p.highlight);
    }
  }
  return { visible, rendered: overlays.length ? [...overlays, ...native] : native };
}

// A direct visit can temporarily reveal one mark if the edition was hidden
// when the visit began. Explicitly hiding it during the visit takes priority.
export function useProjection(edition: Edition | undefined, native: Highlight[], visit?: string) {
  const key = edition && visit ? edition.key + ":" + visit : undefined;
  const [reveal, setReveal] = useState({ key, active: !!edition?.hidden });
  const active = key === reveal.key ? reveal.active && !!edition?.hidden : !!edition?.hidden;
  if (key !== reveal.key || active !== reveal.active) setReveal({ key, active });
  return useMemo(
    () => projectHighlights(edition, native, active ? visit : undefined),
    [edition, native, active, visit],
  );
}
