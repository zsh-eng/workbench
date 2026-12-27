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
  let rendered = native;
  if (edition && !edition.separate) {
    for (const p of edition.passages) {
      if (edition.hidden && visit !== p.highlight.id) continue;
      const existing =
        native.find((h) => h.color !== "invisible" && sameRange(p.highlight, h)) ??
        native.find((h) => sameRange(p.highlight, h));
      visible.set(existing?.id ?? p.highlight.id, p);
      if (!existing) overlays.push(p.highlight);
      else if (existing.color === "invisible") {
        // A note already owns this exact range. Paint the earlier ink on that
        // anchor so taps open the note, without saving a new colour or nesting
        // a second target whose tap priority would depend on UUID ordering.
        if (rendered === native) rendered = [...native];
        rendered[native.indexOf(existing)] = { ...existing, color: p.highlight.color };
      }
    }
  }
  return { visible, rendered: overlays.length ? [...overlays, ...rendered] : rendered };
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
