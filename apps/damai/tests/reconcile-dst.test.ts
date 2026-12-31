import { reconcileText } from "@workbench/markdown-editor/reconcile";
import { expect, it, vi } from "vite-plus/test";
import { encodeSelection, resolveSelection } from "../src/vault/presence";
import { changeText, mergeEntries, newNote, openNote } from "../src/vault/records";
import type { Entry } from "../src/vault/types";

// Set only peer IDs. Leave text, histories and cursor resolution to Loro.
const peer = vi.hoisted(() => ({ next: 1n << 63n }));
vi.mock("loro-crdt/nodejs", async (load) => {
  const { Cursor, LoroDoc } = await load<typeof import("loro-crdt/nodejs")>();
  return {
    Cursor,
    LoroDoc: class extends LoroDoc {
      constructor() {
        super();
        this.setPeerId(++peer.next);
      }
    },
  };
});

function scenario(seed: number) {
  let state = seed;
  const pick = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const mode = seed % 7;
  const gap = seed % 2 ? 2048 : 2049 + pick(1024);
  const split = 1 + pick(gap - 1);
  const x = "Ж".repeat(split),
    y = "Δ".repeat(gap - split);
  if (mode < 3) {
    // Empty, unrelated short, and unrelated beyond the small-side bound.
    const size = [0, 1 + pick(75), 1025 + pick(17)][mode];
    return { small: "文".repeat(size), large: x + "木".repeat(size) + y, keep: [] };
  }
  const glyph = () => ["🌱", "🇸🇬", "e\u0301", "🐦‍⬛", "夜"][pick(5)];
  const a = "始" + glyph(),
    b = "水𠮷潮",
    c = "夏" + glyph() + "舟",
    d = glyph() + "終";
  const keep = [a, b, c, d];
  // Pure splice or two insertions around the retained middle.
  if (mode < 5)
    return {
      small: a + b + c + d,
      large: a + x + (mode === 3 ? y + b + c : b + c + y) + d,
      keep,
    };
  // Disjoint edits near both ends and around a short internal run.
  // The outside substitutions share a high and low surrogate respectively.
  const middle =
    Array.from({ length: mode === 6 ? 1025 + pick(110) : 0 }, (_, i) =>
      String.fromCodePoint(0x3400 + i),
    ).join("") + c;
  return {
    small: a + "😃" + b + "λ" + middle + "😀" + d,
    large: a + "🙂" + x + b + "Ω" + middle + y + "🈀" + d,
    keep,
  };
}

// Numeric offsets alone can look right even after a character was replaced.
async function identities(entry: Entry, keep: string[]) {
  const writing = await openNote(entry);
  try {
    return keep.flatMap((run) => {
      let at = entry.text.indexOf(run);
      expect(at).toBeGreaterThanOrEqual(0);
      expect(entry.text.lastIndexOf(run)).toBe(at);
      return Array.from(run, (glyph) => {
        const cursor = writing.text.getCursor(at)!;
        try {
          at += glyph.length;
          return cursor.pos();
        } finally {
          cursor.free();
        }
      });
    });
  } finally {
    writing.close();
  }
}

async function check(seed: number, before: string, after: string, keep: string[]) {
  const base = newNote("Tide.md", before, "origin", 1);
  base.id = "00000000-0000-4000-8000-" + seed.toString(16).padStart(12, "0");
  const result = await changeText(base, after, "agent", 2);
  expect(result.text).toBe(after);
  expect(await identities(result, keep)).toEqual(await identities(base, keep));
  // Type between 水 and 𠮷, placing the caret after 𠮷. For unrelated
  // replacements only the phone's own insertion can anchor its caret.
  const at = keep.length ? before.indexOf("水𠮷潮") + 1 : Math.floor(before.length / 2);
  const draft = before.slice(0, at) + "!" + before.slice(at);
  const offline = await changeText(base, draft, "phone", 3, [[at, at, at, at + 1]]);
  const width = keep.length ? "!𠮷".length : 1;
  const marker = await encodeSelection(offline, at + width, at + width);
  let expected = keep.length ? after.replace("水𠮷潮", "水!𠮷潮") : undefined;
  for (const [one, two] of [
    [result, offline],
    [offline, result],
  ]) {
    const merged = await mergeEntries(one, two);
    // Without shared context either tie-break is legal. All characters
    // must survive exactly once and the two delivery orders must agree.
    expect(merged.text.replace("!", "")).toBe(after);
    expect(merged.text).toContain("!");
    expected ??= merged.text;
    expect(merged.text).toBe(expected);
    const anchor = expected.indexOf("!") + width;
    expect(await mergeEntries(merged, two)).toBe(merged);
    const note = await openNote(merged);
    try {
      expect(resolveSelection(note, expected, marker)).toMatchObject({ anchor, head: anchor });
    } finally {
      note.close();
    }
  }
}

const first = Number(process.env.DAMAI_RECONCILE_SEED ?? 9101);
const count = Number(
  process.env.DAMAI_RECONCILE_CASES ?? (process.env.DAMAI_RECONCILE_SEED ? 1 : 14),
);
if (first >>> 0 !== first || !Number.isInteger(count) || count < 1 || count > 64)
  throw Error("Use an unsigned 32-bit DAMAI_RECONCILE_SEED and 1–64 DAMAI_RECONCILE_CASES.");
for (let i = 0; i < count; i++) {
  const seed = (first + i) >>> 0;
  it("reconciles skewed whole-note changes in both directions, seed " + seed, async () => {
    peer.next = (1n << 63n) + (BigInt(seed) << 16n);
    const { small, large, keep } = scenario(seed);
    await check(seed, small, large, keep);
    await check(seed, large, small, keep);
  });
}

it("rejects lone UTF-16 surrogates before mutating Loro", async () => {
  const base = newNote("Tide.md", "潮🌊", "origin", 1);
  const note = await openNote(base);
  try {
    for (const invalid of ["\udc00", "x".repeat(2100) + "\ud800"]) {
      await expect(changeText(base, invalid, "agent", 2)).rejects.toThrow(/Unicode/);
      expect(() => reconcileText(note.text, base.text, invalid)).toThrow(/Unicode/);
      expect(() => reconcileText(note.text, invalid, base.text)).toThrow(/Unicode/);
      expect(note.text.toString()).toBe(base.text);
    }
  } finally {
    note.close();
  }
});

// 1,025² fits the dense matching budget. 2,048² exceeds it, with a
// one-character size difference so the fallback's edit distance is tiny.
it.each([
  [1025, 2048],
  [2048, 1],
])("keeps spans around %i repeated characters, size change %i", async (size, gap) => {
  peer.next = 1n << 63n;
  const line = "礁".repeat(size);
  const small = "北X水𠮷潮Y" + line + "Z南";
  const large = "北A" + "Ω".repeat(gap) + "水𠮷潮B" + line + "C南";
  for (const [from, to] of [
    [small, large],
    [large, small],
  ])
    await check(size, from, to, ["北", "水𠮷潮", "南"]);
});

// A greedy match of the later XdefY discards the longer ordered sequence
// abc, def, ghi, klm and can silently drop a concurrent deletion in ghi.
it("keeps the original ghi and klm when a longer repeated phrase appears later", async () => {
  peer.next = 1n << 63n;
  const before = "AabcXdefYghiJklmM";
  const after = "BabcPdefQghiRklmS" + "Ω".repeat(2048) + "XdefYZ";
  const base = newNote("Repeated.md", before, "origin", 1);
  const agent = await changeText(base, after, "agent", 2);
  const at = before.indexOf("h");
  const phone = await changeText(base, before.replace("ghi", "gi"), "phone", 3, [
    [at, at + 1, at, at],
  ]);
  const keep = ["ghi", "klm"];
  expect.soft(await identities(agent, keep)).toEqual(await identities(base, keep));
  for (const [a, b] of [
    [phone, agent],
    [agent, phone],
  ]) {
    const merged = await mergeEntries(a, b);
    expect.soft(merged.text).toBe(after.replace("ghi", "gi"));
  }
});
