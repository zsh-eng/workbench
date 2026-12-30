import { it, expect } from "vite-plus/test";
import { labels, phoneLabels, waveform, seek } from "../src/shell/revisions";
import type { HistoryRow } from "../src/vault/history";
const row = (at?: number, magnitude = 0): HistoryRow => ({
  at,
  magnitude,
  key: "t",
  source: "loro",
});

it("disambiguates the repeated autumn hour without inventing a date for undated drafts", () => {
  const a = Date.parse("2026-11-01T05:15:03Z");
  const times = labels(
    [row(a), row(a + 3600000), row(), { ...row(), source: "sample" }],
    "en-US",
    "America/New_York",
  );
  expect(times[0].title).toMatch(/^1:15\sAM$/);
  expect(times[0].title).toBe(times[1].title);
  expect(times[0].caption).toContain("EDT");
  expect(times[1].caption).toContain("EST");
  expect(times[2].caption).toBe("Time not recorded");
  expect(times[3].caption).toBe("Time not recorded");
});
it("honors local midnight and spring-forward", () => {
  const start = Date.parse("2026-03-08T06:59:59Z");
  const series = labels([row(start), row(start + 1000)], "en-GB", "America/New_York");
  expect(series.map((r) => r.title)).toEqual(["01:59", "03:00"]);
  expect(
    labels([row(Date.parse("2026-03-07T16:00:00Z"))], "en-GB", "Asia/Singapore")[0].title,
  ).toBe("00:00");
});
it("keeps the peak in a crowded timeline and selects exact endpoints", () => {
  const revisions = Array.from({ length: 512 }, (_, i) => row(i, i === 29 ? 4096 : 0));
  expect(waveform(revisions, 320)).toHaveLength(80);
  expect(Math.max(...waveform(revisions, 320))).toBe(38);
  expect(waveform(revisions.slice(0, 2), 360)).toEqual([6, 6]);
  expect(seek(0, 0, 1)).toBe(0);
  for (const n of [0, 1, 2, 11, 79, 511]) {
    for (const w of [0.5, 24, 236.25, 553, 1153.12]) {
      expect(seek(-10, w, n)).toBe(0);
      expect(seek(w + 10, w, n)).toBe(n);
      for (let i = 0; i <= n; i++) expect(seek((i * w) / Math.max(1, n), w, n)).toBe(i);
    }
  }
});

it("qualifies the earliest phone stop only if the history was capped", () => {
  const revisions = [row(1000), row(2000)];
  expect(phoneLabels(revisions, false)).toEqual(labels(revisions));
  const shown = phoneLabels(revisions, true);
  expect(shown[0].caption).toEqual(labels(revisions)[0].caption + " · Recent only");
  expect(shown[1]).toEqual(labels(revisions)[1]);
});

it("uses a consistent, localized clock for close edits and labels only fixture dates as samples", () => {
  const at = Date.parse("2026-04-07T09:31:15Z");
  expect(
    labels([row(at), row(at + 5000), row(at + 120000)], "en-GB", "UTC").map((s) => s.title),
  ).toEqual(["09:31:15", "09:31:20", "09:33:15"]);
  const samples: HistoryRow[] = [{ ...row(), source: "sample", exampleAt: at }, row(at + 60000)];
  expect(labels(samples, "en-GB", "UTC").map((s) => s.title)).toEqual(["09:31", "09:32"]);
  const stamps = phoneLabels(samples, false);
  expect(stamps[0].caption).toContain("Sample");
  expect(stamps[1].caption).not.toContain("Sample");
});
