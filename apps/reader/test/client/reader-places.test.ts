import { expect, it, vi } from "vite-plus/test";
import { visibleDeadline } from "@workbench/elements/lift-toast";
import type { ReadingCheckpoint } from "@/lib/db";
import type { SpreadIntent } from "@/lib/pagination-v2";
import {
  checkpointAnchor,
  handoffDevice,
  movement,
  openingHandoff,
} from "@/features/reader/handoff";
import { ReaderJumpHistoryController } from "@/features/reader/jump-history";
import { advanceTrail, quietTrail } from "@/features/reader/return-trail";

function rng(seed: number) {
  let value = seed;
  return (max: number) => {
    value = (Math.imul(value, 1664525) + 1013904223) >>> 0;
    return Math.floor((value / 2 ** 32) * max);
  };
}
const anchor = (n: number) => ({ type: "block" as const, chapterIndex: 0, blockId: "line-" + n });
function place(deviceId: string, n: number, at: number): ReadingCheckpoint {
  return {
    id: "resume:" + deviceId + ":book",
    bookId: "book",
    deviceId,
    sourceFileId: "edition",
    currentSpineIndex: 0,
    anchor: anchor(n),
    scrollProgress: n / 10,
    lastRead: at,
    movedAt: at,
  };
}
it("rejects damaged, unrelated and ambiguous places", () => {
  const local = place("a", 0, 1);
  const remote = place("b", 3, 2);
  const pick = (p: Partial<ReadingCheckpoint>) =>
    openingHandoff("book", 3, "edition", [{ ...remote, ...p }], "a", local);
  for (const p of [
    { bookId: "x" },
    { sourceFileId: "other" },
    { currentSpineIndex: 3 },
    { scrollProgress: NaN },
    { scrollProgress: Infinity },
    { lastRead: 1 },
    { movedAt: 1 },
    { deviceId: "a" },
    { anchor: local.anchor },
  ])
    expect(pick(p)).toBeUndefined();
  expect(checkpointAnchor({ ...remote, anchor: { ...anchor(1), blockId: "" } })).toBeUndefined();
  expect(handoffDevice({ words: "your Mac or iPad", type: null })).toBe("other");
});

// Deliver replicated snapshots in arbitrary order, including stale duplicate
// delivery after a partition heals. The oracle tracks only deliberate moves.
function simulate(seed: number) {
  const rand = rng(seed);
  const devices = ["a", "b", "c"].map((name) => ({
    name,
    local: place(name, 0, 1),
    inbox: new Map<string, ReadingCheckpoint>(),
    time: 1,
  }));
  const packets: ReadingCheckpoint[] = [];
  let resumes = 0;
  for (let tick = 2; tick < 502; tick++) {
    const d = devices[rand(devices.length)];
    const op = rand(6);
    if (op === 0) {
      d.local = place(d.name, tick, tick);
      d.time = tick;
    } else if (op === 1) d.local = { ...d.local, lastRead: tick };
    else if (op === 2 && packets.length) {
      const p = packets[rand(2) ? rand(packets.length) : packets.length - 1];
      if (p.deviceId !== d.name && p.lastRead > (d.inbox.get(p.deviceId)?.lastRead ?? 0))
        d.inbox.set(p.deviceId, p);
    } else if (op === 3) packets.push(d.local);
    else {
      const rows = Array.from(d.inbox.values());
      const winner = Math.max(d.time, ...rows.map((row) => row.movedAt!));
      const pick = (list: ReadingCheckpoint[]) =>
        openingHandoff("book", 1, "edition", list, d.name, d.local);
      const open = pick(rows);
      if (
        open?.remote.deviceId !== pick([...rows].reverse())?.remote.deviceId ||
        (open?.remote.movedAt ?? d.time) !== winner
      )
        throw Error("seed " + seed + " tick " + tick);
      if (open) {
        resumes++;
        d.time = winner;
        d.local = {
          ...d.local,
          anchor: open.remote.anchor,
          scrollProgress: open.remote.scrollProgress,
          lastRead: tick,
          movedAt: movement(open.remote),
        };
        if (pick(rows)) throw Error("echo " + seed);
      }
    }
  }
  return resumes;
}
it("replays 128 three-device schedules with no idle move or handoff echo", () => {
  const run = () => Array.from({ length: 128 }, (_, i) => simulate(i + 1));
  const first = run();
  expect(first).toEqual(run());
  expect(first.reduce((a, b) => a + b)).toBeGreaterThan(500);
});
it("fuzzes mixed jump history, preview, reflow, scroll and turn sequences", () => {
  for (let seed = 1; seed <= 96; seed++) {
    const rand = rng(seed);
    const controller = new ReaderJumpHistoryController();
    let trail = quietTrail;
    for (let i = 0; i < 400; i++) {
      const before = controller.getSnapshot();
      const target = controller.getReturnTarget(rand(2) ? "back" : "forward");
      const choices: SpreadIntent[] = [
        { kind: "preview", source: "scrubber" },
        { kind: "replace" },
        { kind: "restore" },
        { kind: "jump", source: "toc" },
        { kind: "jump", source: "handoff" },
        { kind: "linear", direction: "forward" },
        target?.intent ?? { kind: "restore" },
      ];
      const intent = choices[rand(choices.length)];
      const next = controller.record(
        intent.kind === "history" ? target!.anchor : anchor(i),
        intent,
      );
      const steps = rand(4);
      const updated = advanceTrail(trail, before, next, intent, steps);
      if (["preview", "replace", "restore"].includes(intent.kind) && updated !== trail)
        throw Error("spurious motion " + seed);
      if (
        updated.ribbon &&
        (updated.ribbon.until <= updated.turns || updated.ribbon.until > updated.turns + 2)
      )
        throw Error("stale ribbon " + seed);
      if (
        intent.kind === "jump" &&
        intent.source === "handoff" &&
        before.cursor >= 0 &&
        updated.ribbon?.visit !== before.entries[before.cursor]
      )
        throw Error("lost return " + seed);
      trail = updated;
    }
  }
});
it("only visible time advances deadlines across randomized interruptions", () => {
  vi.useFakeTimers();
  try {
    for (let seed = 1; seed <= 100; seed++) {
      const rand = rng(seed);
      let elapsed = 0;
      const done = vi.fn();
      const timer = visibleDeadline(6000, done, Date);
      while (elapsed < 5999) {
        const ms = Math.min(5999 - elapsed, rand(600) + 1);
        timer.resume();
        timer.resume();
        vi.advanceTimersByTime(ms);
        elapsed += ms;
        timer.pause();
        timer.pause();
        vi.advanceTimersByTime(rand(30000));
      }
      expect(done).not.toHaveBeenCalled();
      timer.resume();
      vi.advanceTimersByTime(1);
      expect(done).toHaveBeenCalledTimes(1);
    }
  } finally {
    vi.useRealTimers();
  }
});

it("keeps a legacy origin across an exit during partial pagination", () => {
  const history = new ReaderJumpHistoryController();
  const prior = { chapterIndex: 2, progress: 38 };
  history.record(anchor(12), { kind: "jump", source: "handoff" }, false, prior);
  history.record(anchor(13), { kind: "linear", direction: "forward" });
  const reopened = new ReaderJumpHistoryController(structuredClone(history.getSnapshot()));
  expect(reopened.getSnapshot().pendingOrigin).toEqual(prior);
  const old = { ...anchor(7), chapterIndex: 2 };
  const resolved = reopened.prependOrigin(old);
  expect(resolved.pendingOrigin).toBeUndefined();
  expect(resolved.entries.map((entry) => entry.anchor)).toEqual([old, anchor(12), anchor(13)]);
  expect(resolved.cursor).toBe(2);
});

it("ignores only exact adjacent chapter edges, in either direction", () => {
  const at = (chapter: number, progress: number) => ({
    ...place("a", 1, 1),
    currentSpineIndex: chapter,
    anchor: { ...anchor(1), chapterIndex: chapter },
    scrollProgress: progress,
  });
  const pick = (local: ReadingCheckpoint | undefined, other: ReadingCheckpoint) =>
    openingHandoff(
      "book",
      5,
      "edition",
      [{ ...other, deviceId: "b", lastRead: 2, movedAt: 2 }],
      "a",
      local,
    );
  expect(pick(at(2, 100), at(3, 0))).toBeUndefined();
  expect(pick(at(3, 0), at(2, 100))).toBeUndefined();
  expect(pick(at(2, 99), at(3, 0))).toBeDefined();
  expect(pick(at(2, 100), at(3, 1))).toBeDefined();
  expect(pick(at(2, 100), at(4, 0))).toBeDefined();
  expect(pick(undefined, at(3, 0))).toBeDefined();
});
