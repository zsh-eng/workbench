import { expect, it, vi } from "vite-plus/test";
import { encodeSelection, resolveSelection, type Anchors } from "../src/vault/presence";
import { changeText, mergeEntries, newNote, openNote } from "../src/vault/records";
import type { Entry } from "../src/vault/types";

// Keep the real engine. Alternate peer ordering to exercise both tie breaks
// at a common gap. IDs of initial text are always below 2^63.
const peer = vi.hoisted(() => ({ next: 0n, step: 1n }));
vi.mock("loro-crdt/nodejs", async (load) => {
  const { Cursor, LoroDoc } = await load<typeof import("loro-crdt/nodejs")>();
  return {
    Cursor,
    LoroDoc: class extends LoroDoc {
      constructor() {
        super();
        this.setPeerId((peer.next += peer.step));
      }
    },
  };
});

// Pair each Unicode scalar with its insertion ID. Comparing strings alone
// can hide which of two identical concurrent insertions was deleted.
async function read(entry: Entry, marks: Anchors[] = []) {
  const note = await openNote(entry);
  try {
    const ids: string[] = [],
      offsets = [0];
    for (const ch of entry.text) {
      const at = offsets.at(-1)!;
      const cursor = note.text.getCursor(at)!;
      try {
        const { peer, counter } = cursor.pos()!;
        ids.push(peer + ":" + counter + ":" + ch);
        offsets.push(at + ch.length);
      } finally {
        cursor.free();
      }
    }
    const positions = marks.map((mark) => resolveSelection(note, entry.text, mark));
    return { entry, ids, offsets, positions };
  } finally {
    note.close();
  }
}
type State = Awaited<ReturnType<typeof read>>;

async function edit(base: State, actor: string, start: number, end: number, value: string) {
  const from = base.offsets[start],
    to = base.offsets[end];
  const text = base.entry.text.slice(0, from) + value + base.entry.text.slice(to);
  return read(
    await changeText(base.entry, text, actor, base.entry.updatedAt + 1, [
      [from, to, from, from + value.length],
    ]),
  );
}

async function simulate(seed: number) {
  peer.next = (1n << 63n) + (BigInt(seed) << 16n) + 32768n;
  peer.step = seed % 2 ? -1n : 1n;
  let state = seed;
  const sample = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const pick = () => ["海", "𠮷", "🌅", "e\u0301", "🇸🇬", "a", "\n"][sample(7)];
  const text = Array.from({ length: 8 + sample(7) }, pick).join("");
  const start = newNote("Bay.md", text, "root", 1);
  start.id = "00000000-0000-4000-8000-" + seed.toString(16).padStart(12, "0");
  const base = await read(start);
  const gap = 3 + sample(base.ids.length - 5);
  const left = 1 + sample(gap - 2);
  const right = gap + 2 + sample(base.ids.length - gap - 2);
  const a = "⚓" + pick(),
    b = seed % 3 ? "⚑" + pick() : a,
    r = "✧" + pick();
  const endA = gap + Array.from(a).length,
    endB = gap + Array.from(b).length,
    endR = gap - 1 + Array.from(r).length;
  const A = 1,
    B = 2,
    cut = 4,
    replace = 8,
    undo = 16;

  // Both cuts cross the shared insertion point and partially overlap.
  // The reversal has the original visible text but must suppress only A.
  const agent = await edit(base, "agent", gap, gap, a);
  const user = await edit(base, "user", gap, gap, b);
  const removed = await edit(base, "cut", left, gap + 1, "");
  const changed = await edit(base, "replace", gap - 1, right, r);
  const reversed = await edit(agent, "agent", gap, endA, "");
  expect(reversed.ids).toEqual(base.ids);
  const packets: Record<number, State> = {
    0: base,
    [A]: agent,
    [B]: user,
    [cut]: removed,
    [replace]: changed,
    [A | undo]: reversed,
    [A | B]: await read(await mergeEntries(agent.entry, user.entry)),
  };

  async function select(source: number, from: number, to: number) {
    const { entry, offsets, ids } = packets[source];
    const reverse = sample(2) === 1;
    const anchor = reverse ? to : from,
      head = reverse ? from : to;
    return {
      source,
      reverse,
      first: from === to ? undefined : ids[from],
      last: ids[to - 1],
      selection: await encodeSelection(entry, offsets[anchor], offsets[head]),
    };
  }
  const markers = [
    await select(0, left - 1, gap),
    await select(0, gap - 1, right + 1),
    await select(0, gap - 1, gap + 1),
    await select(0, gap, gap),
    await select(A, gap, endA),
    await select(A, endA, endA),
    await select(B, gap, endB),
    await select(replace, gap - 1, endR),
    await select(A | undo, gap - 1, gap + 1),
    await select(A | B, gap, gap + Array.from(a + b).length),
  ];

  const aIds = agent.ids.slice(gap, endA);
  const bIds = user.ids.slice(gap, endB);
  const rIds = changed.ids.slice(gap - 1, endR);
  // A mock accidentally bypassed during module loading must fail replay.
  expect(BigInt(aIds[0].split(":")[0]) >> 16n).toBe((1n << 47n) + BigInt(seed));
  expect(aIds).not.toEqual(bIds);

  const causal = [A, B, cut, replace, A | B, A | undo];
  const shuffled = causal.slice();
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = sample(i + 1);
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  const history = new Map<number, Pick<State, "ids" | "positions">>();
  for (const route of [causal, causal.toReversed(), shuffled]) {
    let entry = start,
      seen = 0;
    const trace: number[] = [];
    for (const packet of [route[0], ...route, 0, A, B]) {
      trace.push(packet);
      const why = trace.join("→");
      const merged = await mergeEntries(entry, structuredClone(packets[packet].entry));
      if ((seen | packet) === seen) expect(merged, why).toBe(entry);
      entry = merged;
      seen |= packet;
      const { ids, offsets, positions } = await read(
        entry,
        markers.map((m) => m.selection),
      );

      // Observed removals can consume only original IDs, except for the
      // reversal that saw A. Allow any order of the intact concurrent runs.
      const lo = seen & cut ? left : seen & replace ? gap - 1 : gap;
      const hi = seen & replace ? right : seen & cut ? gap + 1 : gap;
      const runs: string[][] = [];
      if (seen & A && !(seen & undo)) runs.push(aIds);
      if (seen & B) runs.push(bIds);
      if (seen & replace) runs.push(rIds);
      runs.sort((x, y) => ids.indexOf(x[0]) - ids.indexOf(y[0]));
      expect(ids, why).toEqual([...base.ids.slice(0, lo), ...runs.flat(), ...base.ids.slice(hi)]);

      markers.forEach(({ source, reverse, first, last }, i) => {
        const pos = positions[i];
        if ((seen & source) !== source) return expect(pos, why).toBeUndefined();
        const from = reverse ? pos?.head : pos?.anchor;
        const to = reverse ? pos?.anchor : pos?.head;
        // For a tombstone there is no preferred side. Require a real
        // character boundary and convergence across routes instead.
        expect(offsets, why).toContain(from);
        expect(offsets, why).toContain(to);
        if (!first) expect(from, why).toBe(to);
        else if (ids.includes(first)) expect(from, why).toBe(offsets[ids.indexOf(first)]);
        expect(from, why).toBeLessThanOrEqual(to!);
        if (ids.includes(last)) expect(to, why).toBe(offsets[ids.indexOf(last) + 1]);
      });
      const result = { ids, positions };
      if (history.has(seen)) expect(result, why).toEqual(history.get(seen));
      else history.set(seen, result);
    }
  }
}

const first = Number(process.env.DAMAI_OVERLAP_SEED ?? 1431);
const cases = Number(process.env.DAMAI_OVERLAP_CASES ?? (process.env.DAMAI_OVERLAP_SEED ? 1 : 12));
if (first >>> 0 !== first || !Number.isInteger(cases) || cases < 1 || cases > 256)
  throw Error("Use an unsigned 32-bit DAMAI_OVERLAP_SEED and 1–256 DAMAI_OVERLAP_CASES.");
for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  it("converges overlapping edits, reversals and cursors, seed " + seed, () => simulate(seed));
}
