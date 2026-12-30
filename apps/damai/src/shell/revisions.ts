import type { HistoryRow } from "../vault/history";

// Formatting can cost more than a frame if repeated during a long scrub.
// Prepare each label once. Repeated clock times need the daylight-saving
// abbreviation only where the day and wall clock alone would be ambiguous.
export function labels(rows: HistoryRow[], locale?: string, timeZone?: string) {
  const day = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone,
  });
  const time = (row: HistoryRow) => (row.source === "sample" ? row.exampleAt : row.at);
  // Keep the clock's width and precision steady while scrubbing. Use
  // seconds throughout a run only when minutes would hide a quick edit.
  const minutes = new Set<number>();
  const seconds = rows.some((row) => {
    const at = time(row);
    if (at === undefined) return false;
    const minute = Math.floor(at / 60000);
    if (minutes.has(minute)) return true;
    minutes.add(minute);
    return false;
  });
  const clock = new Intl.DateTimeFormat(locale, {
    timeStyle: seconds ? "medium" : "short",
    timeZone,
  });
  const zone = new Intl.DateTimeFormat(locale, { timeZone, timeZoneName: "short" });
  const seen = new Map<string, number>();
  const ambiguous = new Set<string>();
  const parts = rows.map((row, i) => {
    const at = time(row);
    if (at === undefined)
      return {
        title: row.source === "current" ? "Latest" : "Version " + (i + 1),
        caption: "Time not recorded",
        id: "",
      };
    const title = clock.format(at),
      caption = day.format(at);
    const id = caption + " " + title;
    const first = seen.get(id);
    if (first !== undefined && Math.abs(at - first) > 1000) ambiguous.add(id);
    else if (first === undefined) seen.set(id, at);
    return { title, caption, id };
  });
  return parts.map(({ title, caption, id }, i) => {
    const suffix = ambiguous.has(id)
      ? zone.formatToParts(time(rows[i])).find((p) => p.type === "timeZoneName")?.value
      : undefined;
    return { title, caption: suffix ? caption + " · " + suffix : caption };
  });
}

// Both phone dials describe the boundary on the oldest available stop.
export function phoneLabels(rows: HistoryRow[], limited: boolean) {
  const stamps = labels(rows);
  stamps.forEach((stamp, i) => {
    if (rows[i].source === "sample") stamp.caption += " · Sample";
  });
  if (limited && stamps.length) stamps[0].caption += " · Recent only";
  return stamps;
}

// Limit work on narrow screens. Each stroke represents the largest change
// within its interval. A square root scale keeps small revisions discernible next to
// a large first draft. Never synthesize points between recorded versions.
export function waveform(rows: HistoryRow[], width: number) {
  const n = Math.min(Math.max(1, Math.floor(width / 4)), rows.length);
  const peaks = Array<number>(n).fill(0);
  for (let i = 0; i < rows.length; i++) {
    const bin = Math.round((i * (n - 1)) / Math.max(1, rows.length - 1));
    peaks[bin] = Math.max(peaks[bin], Math.sqrt(rows[i].magnitude));
  }
  const max = Math.max(1, ...peaks);
  return peaks.map((value) => Math.round(6 + (32 * value) / max));
}

export function seek(x: number, width: number, max: number) {
  if (width <= 0 || max <= 0) return 0;
  return Math.round(Math.min(1, Math.max(0, x / width)) * max);
}
