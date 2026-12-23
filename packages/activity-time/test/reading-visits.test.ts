import { expect, it } from "bun:test";
import { readingVisits, summarizeTime, type TimedSession } from "../src";

function visit(start: number, duration: number, id = "book") {
  return {
    subject: { kind: "book", id },
    startedAt: start * 1000,
    activeMs: duration * 1000,
  };
}

it("ignores isolated glances without changing generic time totals", () => {
  const rows = [visit(0, 19.999), visit(300, 20), visit(400, 0)];
  expect(readingVisits(rows, 500_000)).toEqual([rows[1]]);
  expect(summarizeTime(rows, { to: 500_000 }).activeMs).toBe(39_999);
});

it("attaches nearby fragments once in either direction, without gaps or chains", () => {
  const anchor = Object.freeze(visit(200, 60));
  const rows = [
    visit(441, 8),
    visit(440, 9),
    anchor,
    visit(10, 10),
    visit(0, 9),
  ];
  expect(readingVisits(rows, 500_000)).toEqual([visit(200, 79)]);
  expect(anchor.activeMs).toBe(60_000);
});

it("uses the nearest visit of the same kind and id, excluding future starts", () => {
  const article: TimedSession = {
    ...visit(100, 5),
    subject: { kind: "article", id: "book" },
  };
  const rows = [
    visit(100, 5),
    visit(130, 20),
    visit(0, 20),
    visit(70, 4, "other"),
    article,
  ];
  expect(readingVisits(rows, 140_000)).toEqual([visit(0, 20), visit(130, 25)]);
  expect(readingVisits(rows, 120_000)).toEqual([visit(0, 25)]);
});

it("uses the latest actual activity even across interleaved visits on two devices", () => {
  const first = { ...visit(0, 60), lastActiveAt: 500_000 };
  const rows = [first, visit(100, 30), visit(680, 10)];
  expect(readingVisits(rows, 700_000)).toEqual([
    { ...first, activeMs: 70_000 },
    rows[1],
  ]);
});
