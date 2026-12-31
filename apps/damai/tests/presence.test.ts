import { ChangeSet } from "@codemirror/state";
import { mapMark } from "../src/editor/agent-positions";
import { it, expect } from "vite-plus/test";
import { newNote, changeText, mergeEntries, openNote } from "../src/vault/records";
import { encodeSelection, resolveSelection, type Anchors } from "../src/vault/presence";
import type { Entry } from "../src/vault/types";

async function position(entry: Entry, a: Anchors) {
  const writing = await openNote(entry);
  try {
    return resolveSelection(writing, entry.text, structuredClone(a));
  } finally {
    writing.close();
  }
}
async function resolve(entry: Entry, a: Anchors) {
  const result = await position(entry, a);
  return result && { anchor: result.anchor, head: result.head };
}
const seed = (text: string) => newNote("Rain.md", text, "user");
it("round trips actual UTF-16 boundaries, collapsed, forward and backward, including emoji", async () => {
  for (const text of ["", "⛈", "𠮷野家", "a🦘b", "a\u0301\n🇸🇬", "🐦‍⬛\n📔"]) {
    const entry = seed(text);
    const offsets = [0];
    for (const c of text) offsets.push(offsets.at(-1)! + c.length);
    for (const anchor of offsets)
      for (const head of offsets) {
        const pick = await encodeSelection(entry, anchor, head);
        expect(await resolve(entry, pick)).toEqual({ anchor, head });
      }
  }
  for (const invalid of [1, -1, 2.5, 3, NaN, Infinity])
    await expect(encodeSelection(seed("🐦"), 0, invalid)).rejects.toThrow();
});
it("tracks exact repeated passages through concurrent edits and adjacent insertions", async () => {
  const entry = seed("red\nred\nred");
  const range = await encodeSelection(entry, 7, 4);
  const append = await changeText(entry, "red\nred 🎼\nred", "user", 100, [[7, 7, 7, 10]]);
  const prepend = await changeText(entry, "red\nred\nred\nred", "agent", 101, [[0, 0, 0, 4]]);
  const merged = await mergeEntries(append, prepend);
  expect(await resolve(merged, range)).toEqual({ anchor: 11, head: 8 });
  expect(await resolve(merged, await encodeSelection(entry, 7, 7))).toEqual({
    anchor: 11,
    head: 11,
  });
});
it("defers missing and concurrent heads, even when the visible text matches", async () => {
  const base = seed("yes");
  const left = await changeText(base, "yes!", "agent");
  const right = await changeText(base, "yes!", "user");
  const cursor = await encodeSelection(left, 2, 2);
  expect(await resolve(base, cursor)).toBeUndefined();
  expect(await resolve(right, cursor)).toBeUndefined();
  expect(await resolve(await mergeEntries(left, right), cursor)).toEqual({ anchor: 2, head: 2 });
  expect(await resolve(seed("yes!"), cursor)).toBeUndefined();
});
it("collapses a selection when its characters disappear", async () => {
  const base = seed("abcde");
  const range = await encodeSelection(base, 1, 3);
  const after = await changeText(base, "ade", "agent", 102, [[1, 3, 1, 1]]);
  expect(await resolve(after, range)).toEqual({ anchor: 1, head: 1 });
});

it("associates a pending insertion with the same side as the stable caret across save", async () => {
  for (const text of ["abcdef", "🦘step", ""]) {
    for (const at of new Set([0, text.length])) {
      const base = seed(text);
      const range = await encodeSelection(base, at, at);
      const delta = ChangeSet.of({ from: at, insert: "new " }, text.length);
      const mark = {
        anchor: at,
        head: at,
        kind: "cursor" as const,
        label: "Reef",
        seq: 4,
        session: crypto.randomUUID(),
        report: 1,
        forward: (await position(base, range))!.forward,
      };
      const saved = await changeText(
        base,
        text.slice(0, at) + "new " + text.slice(at),
        "user",
        100,
        [[at, at, at, at + 4]],
      );
      expect(mapMark(mark, delta.desc), JSON.stringify([text, at])).toMatchObject(
        (await resolve(saved, range))!,
      );
    }
  }
});

it("preserves short shared character IDs inside a whole-text replacement", async () => {
  for (const middle of ["abc", "水水", "𠮷🎒𠮷"]) {
    const base = seed("X" + middle + "Y");
    const caret = 1 + (middle.codePointAt(0)! > 0xffff ? 2 : 1);
    const range = await encodeSelection(base, caret, caret);
    const edited = await changeText(base, "Z" + middle + "W", "agent", 100);
    const offline = await changeText(
      base,
      base.text.slice(0, caret) + "!" + base.text.slice(caret),
      "user",
      101,
      [[caret, caret, caret, caret + 1]],
    );
    for (const merged of [
      await mergeEntries(offline, edited),
      await mergeEntries(edited, offline),
    ]) {
      expect(merged.text).toBe(edited.text.slice(0, caret) + "!" + edited.text.slice(caret));
      expect(await resolve(merged, range)).toEqual({ anchor: caret, head: caret });
    }
  }
});
