// Play Books page numbers refer to the source file. Approximate its pagination
// per spine item, then calibrate against independent quotes in this edition.
export interface Position {
  spine: number;
  pageEstimate: number;
  partial: boolean;
}
interface Located {
  mark: { source: string; page?: number; pageBand?: number; edition?: string; text: string };
  hits: Position[];
  overflow: boolean;
}

export function playLocations<T extends Located>(queries: T[]) {
  const out = new Map<T, T["hits"][number][]>();
  const groups = new Map<string, T[]>();
  for (const q of queries) {
    if (q.mark.source !== "Play Books" || !q.mark.page || q.overflow || !q.hits.length) continue;
    const key = q.mark.edition ?? "";
    const group = groups.get(key) ?? [];
    group.push(q);
    groups.set(key, group);
  }
  for (const group of groups.values()) {
    const center = (q: T) =>
      q.mark.page! + (q.mark.pageBand === undefined ? 0.5 : (q.mark.pageBand + 0.5) / 5);
    const anchors = group
      .flatMap((q) => {
        const h = q.hits[0]!;
        if (q.hits.length !== 1 || h.partial || q.mark.text.trim().length < 4) return [];
        const delta = center(q) - h.pageEstimate;
        if (
          Math.abs(delta) > 12 ||
          Math.abs(delta - Math.round(delta)) > (q.mark.pageBand === undefined ? 0.4 : 0.23)
        )
          return [];
        return [
          {
            spine: h.spine,
            delta: Math.round(delta),
            page: q.mark.page!,
            estimate: h.pageEstimate,
          },
        ];
      })
      .sort((a, b) => a.estimate - b.estimate);
    // Refuse disordered editions or incompatible page scales.
    if (
      anchors.some(
        (a, i) =>
          i > 0 &&
          (a.page < anchors[i - 1]!.page ||
            (a.spine === anchors[i - 1]!.spine && a.delta !== anchors[i - 1]!.delta)),
      )
    )
      continue;
    for (const q of group) {
      const others = anchors.filter((a) => a.page !== q.mark.page);
      if (new Set(others.map((a) => a.page)).size < 4 || others.at(-1)!.page - others[0]!.page < 10)
        continue;
      const choices = q.hits.filter((h) => {
        const before = [...others].reverse().find((a) => a.spine <= h.spine);
        const after = others.find((a) => a.spine >= h.spine);
        const left = before ?? after!,
          right = after ?? before!;
        const pad = q.mark.pageBand === undefined ? 0.62 : 0.22;
        const gap = !before || !after;
        const min = Math.min(left.delta, right.delta) - (gap ? 1 : 0);
        const max = Math.max(left.delta, right.delta) + (gap ? 1 : 0);
        const shift = center(q) - h.pageEstimate;
        return (
          shift >= min - pad && shift <= max + pad && Math.abs(shift - Math.round(shift)) <= pad
        );
      });
      out.set(q, choices);
    }
  }
  return out;
}
