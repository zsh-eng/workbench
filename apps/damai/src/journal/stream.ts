import { order, type Journal, type Head } from "./store";
import type { JournalBody, JournalEvent } from "./model";

export type Kind = JournalBody["kind"];
export type Filter = Kind | "all";
export type Slice = { rows: Head[]; earlier: boolean; later: boolean };
export const chunk = 40,
  capacity = chunk * 3;
export const emptySlice: Slice = { rows: [], earlier: false, later: false };

export async function latest(store: Journal, kind?: Kind, size = chunk): Promise<Slice> {
  const page = await store.page({ kind, limit: size });
  return { rows: page.rows, earlier: page.more, later: false };
}

// Re-read around a stable key, including a newly inserted item at either
// boundary. An edit does not move its message out of the reader’s sight.
export async function around(
  store: Journal,
  anchor: Head,
  kind?: Kind,
  left = chunk,
): Promise<Slice> {
  const edge = order(anchor);
  const [before, row, after] = await Promise.all([
    store.page({ kind, edge, limit: left }),
    store.head(anchor.event.message),
    store.page({ kind, edge, newer: true, limit: capacity - left - 1 }),
  ]);
  const center = row && (!kind || kind === row.event.body.kind) ? [row] : [];
  return {
    rows: [...before.rows, ...center, ...after.rows],
    earlier: before.more,
    later: after.more,
  };
}

// Fetch one extra row in the store to decide whether to show the next
// sentinel. Keep *both* directions bounded while paging through years.
export async function extend(
  store: Journal,
  current: Slice,
  newer: boolean,
  kind?: Kind,
): Promise<Slice> {
  if (!current.rows.length) return latest(store, kind);
  const edge = order(current.rows[newer ? current.rows.length - 1 : 0]);
  const page = await store.page({ kind, edge, newer, limit: chunk });
  const rows = newer ? [...current.rows, ...page.rows] : [...page.rows, ...current.rows];
  return newer
    ? {
        rows: rows.slice(-capacity),
        earlier: current.earlier || rows.length > capacity,
        later: page.more,
      }
    : {
        rows: rows.slice(0, capacity),
        earlier: page.more,
        later: current.later || rows.length > capacity,
      };
}

const fold = (value: string) => value.normalize("NFKC").toLowerCase();
// NFKC can expand a single ligature or combine many code units. Most
// matches have the same offset in the source. Locate the original range
// only on the slow path so the snippet still shows the author's spelling.
function sourceIndex(text: string, query: string) {
  const folded = fold(text);
  const index = folded.indexOf(query);
  if (index <= 0 || fold(text.slice(index, index + query.length)) === query) return index;
  let lo = 0,
    hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fold(text.slice(0, mid)).length <= index) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}
function summary(body: JournalBody) {
  switch (body.kind) {
    case "document":
      return body.text;
    case "photos":
      return body.text + "\n" + body.photos.map((p) => p.name).join("\n");
    case "place":
      return body.text + "\n" + (body.label ?? "") + " " + body.latitude + ", " + body.longitude;
    case "voice":
      return body.text + "\n" + (body.transcript ?? "");
    default:
      return body.text;
  }
}

export type Found = { head: Head; excerpt: string; highlight?: readonly [number, number] };
const graphemes = new Intl.Segmenter(undefined, { granularity: "grapheme" });
export function matchRange(text: string, raw: string) {
  const query = fold(raw.trim());
  if (!query) return;
  const start = sourceIndex(text, query);
  if (start < 0) return;
  let end = start + query.length;
  if (fold(text.slice(start, end)) !== query) {
    // Only called on compact result labels and excerpts. Keep the
    // original graphemes in place even when normalization changes length.
    end = start;
    const segments = graphemes.segment(text.slice(start));
    for (const { segment } of segments) {
      end += segment.length;
      if (fold(text.slice(start, end)).includes(query)) break;
    }
  }
  const glyphs = graphemes.segment(text);
  const last = glyphs.containing(end - 1);
  return [
    glyphs.containing(start)?.index ?? start,
    last ? last.index + last.segment.length : end,
  ] as const;
}
export async function recentMatches(store: Journal, kind?: Kind): Promise<Found[]> {
  const { rows } = await store.page({ kind, limit: 8 });
  return rows.reverse().map((head) => ({ head, excerpt: excerpt(summary(head.event.body)) }));
}
// The card quotes the first prose paragraph. Markdown stays in the
// separate file. Limit work here to a small prefix even on book-length notes.
export function summaryText(markdown: string) {
  const blocks = markdown
    .slice(0, 4096)
    .trim()
    .split(/\r?\n\s*\r?\n/);
  const first = blocks.find((p) => !/^#{1,6}\s|^---$|^\x60\x60\x60/.test(p)) ?? blocks[0];
  const plain = first
    .replace(/^\s*(?:#{1,6}|[-+*>]|\d+\.)\s+/gm, "")
    .replace(/!?\[([^\]\n]{0,300})\]\([^)\n]{1,1000}\)/g, "$1")
    .replace(/(?:\*\*|__|~~|\x60)/g, "")
    .trim();
  return excerpt(plain);
}
export function excerpt(text: string, offset = 0) {
  const a = Math.max(0, offset - 46);
  return (
    (a ? "…" : "") +
    text
      .slice(a, a + 156)
      .trim()
      .replace(/\s+/g, " ") +
    (a + 156 < text.length ? "…" : "")
  ).toWellFormed();
}

// A match deep in a document should not collect the previous heading
// and next list. Keep the original line, including literal code and spaces.
// Bound both lookups even for book-length Markdown without line breaks.
function passage(text: string, at: number, query: string) {
  const origin = Math.max(0, at - 96);
  const sample = text.slice(origin, at + 320);
  // A pasted URL can be longer than the entire preview. Give the hit
  // priority, then carry its visible range through clipping.
  const [start, end] = matchRange(sample, query) ?? [at - origin, sample.length];
  const newline = /[\r\n\u2028\u2029]/;
  const before = sample.slice(0, start).split(newline).at(-1)!;
  const after = sample.slice(end).split(newline, 1)[0];
  const glyphs = graphemes.segment(sample);
  const room = Math.max(0, 156 - (end - start));
  const left = start - Math.min(before.length, 46, room);
  const from = glyphs.containing(left)?.index ?? left;
  const last = glyphs.containing(from + 155);
  const to = Math.min(end + after.length, last ? last.index + last.segment.length : sample.length);
  const prefix = (from > start - before.length ? "…" : "") + sample.slice(from, start).trimStart();
  const marked = sample.slice(start, Math.min(end, to));
  const suffix = sample.slice(end, to).trimEnd() + (to < end + after.length ? "…" : "");
  return {
    excerpt: prefix + marked + suffix,
    highlight: [prefix.length, prefix.length + marked.length] as const,
  };
}

export async function* results(store: Journal, raw: string, signal: AbortSignal, kind?: Kind) {
  const query = fold(raw.trim());
  if (!query) return;
  let edge;
  do {
    const page = await store.page({ kind, edge, limit: 96 });
    if (signal.aborted) return;
    const found: Found[] = [];
    for (let i = page.rows.length - 1; i >= 0; i--) {
      const head = page.rows[i],
        e = head.event;
      const text = summary(e.body);
      const index = sourceIndex(text, query);
      if (index >= 0 || (e.body.kind === "document" && fold(e.body.title).includes(query))) {
        found.push({ head, excerpt: excerpt(text, Math.max(index, 0)) });
      } else if (e.body.kind === "document") {
        const content = await store.documentText(e.body.file);
        if (signal.aborted) return;
        if (content === undefined) continue;
        const at = sourceIndex(content, query);
        if (at >= 0) found.push({ head, ...passage(content, at, query) });
      }
    }
    yield found;
    edge = page.more && page.rows.length ? order(page.rows[0]) : undefined;
  } while (edge && !signal.aborted);
}

const day = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});
const hm = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  timeZone: "UTC",
});
const moment = new Intl.DateTimeFormat(undefined, {
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
  timeZone: "UTC",
});
export const timeOf = (event: JournalEvent) => hm.format(event.createdAt + event.offset * 60000);
export const revisionTime = (event: JournalEvent) =>
  moment.format(event.editedAt + event.offset * 60000);
export const dayLabel = (iso: string, today: string) => {
  if (iso === today) return "Today";
  if (Date.parse(today) - Date.parse(iso) === 86400000) return "Yesterday";
  return day.format(Date.parse(iso));
};
export const elapsed = (ms: number) =>
  Math.floor(ms / 60000) + ":" + String(Math.floor(ms / 1000) % 60).padStart(2, "0");
export const describe = (e: unknown) =>
  e instanceof Error ? e.message : "Couldn’t complete the journal action.";
