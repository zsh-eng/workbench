import assert from "node:assert/strict";
import { ChangeSet, Text } from "@codemirror/state";
import { expect, it } from "vite-plus/test";
import { formatEdits } from "../src/editor/format-edits";
import { changeText, mergeEntries, newNote, openNote, type Edit } from "../src/vault/records";
import type { Entry } from "../src/vault/types";

function check(before: string, after: string) {
  const edits = formatEdits(before, after);
  assert(edits);
  let end = 0;
  for (const { from, to, insert } of edits) {
    assert(end <= from && from <= to && to <= before.length);
    assert(!/[\udc00-\udfff]/.test(before[from] ?? ""));
    assert(!/[\udc00-\udfff]/.test(before[to] ?? ""));
    assert.equal(Buffer.from(insert).toString(), insert);
    end = to;
  }
  const changes = ChangeSet.of(edits, before.length);
  expect(changes.apply(Text.of(before.split("\n"))).toString()).toBe(after);
  return changes;
}

it("round trips small Unicode edits without splitting shared surrogate halves", () => {
  let seed = 719;
  const pick = (n: number) =>
    Math.floor(((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const alphabet = ["a", " ", "\n", ";", "水", "😀", "😁", "🈀", "e\u0301"];
  const sample = () =>
    Array.from({ length: pick(32) }, () => alphabet[pick(alphabet.length)]).join("");
  check("😀a😀", "😁a🈀");
  for (let i = 0; i < 100; i++) check(sample(), sample());
});

const raw = "post('海🌊wave',item)\n";
const printed = '  post("海🌊wave", item,);\n';

it("keeps every token through hundreds of repeated formatting changes", () => {
  const before = raw.repeat(400);
  const changes = check(before, printed.repeat(400));
  changes.iterChanges((from, to, _start, _end, insert) => {
    assert(/^[\s;,'"]*$/.test(before.slice(from, to) + insert.toString()));
  });
});

async function tokenIds(entry: Entry) {
  const note = await openNote(entry);
  try {
    return Array.from(entry.text.matchAll(/[海🌊a-z]/gu), ({ index }) => {
      const cursor = note.text.getCursor(index)!;
      try {
        return cursor.pos();
      } finally {
        cursor.free();
      }
    });
  } finally {
    note.close();
  }
}

it("preserves character IDs and offline typing inside the middle repeated token", async () => {
  const base = newNote("Wave.md", raw.repeat(3), "root", 1);
  const after = printed.repeat(3);
  const edits: Edit[] = [];
  check(base.text, after).iterChangedRanges((from, to, start, end) =>
    edits.push([from, to, start, end]),
  );
  const formatted = await changeText(base, after, "format", 2, edits);
  const ids = await tokenIds(base);
  expect(await tokenIds(formatted)).toEqual(ids);
  const at = raw.length + raw.indexOf("wave") + 2;
  const draft = base.text.slice(0, at) + "!" + base.text.slice(at);
  const typed = await changeText(base, draft, "phone", 3, [[at, at, at, at + 1]]);
  for (const [a, b] of [
    [typed, formatted],
    [formatted, typed],
  ]) {
    const merged = await mergeEntries(a, b);
    expect(merged.text).toBe(printed + printed.replace("wave", "wa!ve") + printed);
    expect(await tokenIds(merged)).toEqual(ids);
  }
});
