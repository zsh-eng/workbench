import { ChangeSet, Text } from "@codemirror/state";
import { expect, it } from "vite-plus/test";
import { NativeEdits, type Replacement } from "../src/editor/native-edits";

const doc = (value: string) => Text.of(value.split("\n"));

it.each([
  [1, "\ud83c", "🈀"],
  [2, "\ude01", "😁"],
] as const)(
  "keeps a complete remote emoji when CodeMirror changed only UTF-16 unit %i",
  (from, insert, expected) => {
    const base = doc("A😀B");
    const remote = ChangeSet.of({ from, to: from + 1, insert }, base.length);
    const shared = remote.apply(base);
    expect(shared.toString()).toBe("A" + expected + "B");
    const state = new NativeEdits(base).receive(remote);
    const { next, changes } = state.apply([{ from: 1, removed: "😀", inserted: "" }], 2);
    const merged = changes.apply(shared).toString();
    expect(next.remote.apply(next.visible).toString()).toBe(merged);
    expect(merged).toBe("A" + expected + "B");
  },
);

it("expands both sides of a shared cut after earlier remote text shifted the offsets", () => {
  const base = doc("😀x😁");
  const prefix = ChangeSet.of({ from: 0, insert: "📎" }, base.length);
  const shared = prefix.apply(base);
  // Keep the first high and last low surrogate, forming one complete 😁.
  const cut = ChangeSet.of({ from: 3, to: 6 }, shared.length);
  const state = new NativeEdits(base).receive(prefix).receive(cut);
  const { next, changes } = state.apply([{ from: 0, removed: base.toString(), inserted: "" }], 0);
  expect(changes.apply(cut.apply(shared)).toString()).toBe("📎😁");
  expect(next.remote.apply(next.visible).toString()).toBe("📎😁");
  expect(next.selection(0, 0)).toEqual({ anchor: 4, head: 4 });
});

it.each(["grouped", "sequential"])(
  "never maps a caret between separately inserted emoji halves (%s)",
  (mode) => {
    const base = doc("ab");
    const high = { from: 0, to: 1, insert: "\ud83d" };
    const low = { from: 1, to: 2, insert: "\ude00" };
    const start = new NativeEdits(base);
    const state =
      mode === "grouped"
        ? start.receive(ChangeSet.of([high, low], 2))
        : start.receive(ChangeSet.of(high, 2)).receive(ChangeSet.of(low, 2));
    const caret = state.selection(1, 1);
    expect(caret).toEqual({ anchor: 2, head: 2 });
    const { changes } = state.apply([{ from: 1, removed: "", inserted: "!" }], 3);
    expect(changes.apply(doc("😀")).toString()).toBe("😀!");
  },
);

it("waits before accepting native edits against an incomplete remote scalar", () => {
  const base = doc("ab");
  const state = new NativeEdits(base).receive(ChangeSet.of({ from: 1, insert: "\ude00" }, 2));
  expect(state.complete).toBe(false);
  expect(state.selection(0, 0)).toBeUndefined();
  expect(() => state.apply([{ from: 1, removed: "", inserted: "x" }], 3)).toThrow();
  expect(state.receive(ChangeSet.of({ from: 1, insert: "\ud83d" }, 3)).complete).toBe(true);
});

it("does not absorb an unchanged neighbor while a remote pair is incomplete", () => {
  const base = doc("ab");
  const state = new NativeEdits(base)
    .receive(ChangeSet.of({ from: 1, insert: "\ude00" }, 2))
    .receive(ChangeSet.of({ from: 1, insert: "\ud83d" }, 3));
  const { changes } = state.apply([{ from: 0, removed: "a", inserted: "" }], 1);
  expect(changes.apply(doc("a😀b")).toString()).toBe("😀b");
});

it("handles temporary removal of the first half at the start of a note", () => {
  const base = doc("😀");
  const state = new NativeEdits(base)
    .receive(ChangeSet.of({ from: 0, to: 1 }, 2))
    .receive(ChangeSet.of({ from: 0, insert: "\ud83d" }, 1));
  const { changes } = state.apply([{ from: 0, removed: "😀", inserted: "" }], 0);
  expect(changes.apply(base).toString()).toBe("😀");
});

it("keeps adjacent edit boundaries away from an unrelated split pair", () => {
  const base = doc("ab:😀");
  for (const adjacent of [
    [
      { from: 0, insert: "R" },
      { from: 0, to: 1, insert: "S" },
    ],
    [
      { from: 0, to: 1, insert: "R" },
      { from: 1, to: 2, insert: "S" },
    ],
  ]) {
    const remote = ChangeSet.of([...adjacent, { from: 4, to: 5, insert: "\ude01" }], base.length);
    const shared = remote.apply(base);
    const gap = adjacent[0].to ?? 0;
    const state = new NativeEdits(base).receive(remote);
    expect(state.selection(gap, gap)).toEqual({ anchor: 1, head: 1 });
    const { changes } = state.apply([{ from: gap, removed: "", inserted: "!" }], base.length + 1);
    expect(changes.apply(shared).toString()).toBe("R!S" + shared.sliceString(2));
  }
});

it("maps a sequential native batch over sparse unseen edits to repeated lines", () => {
  const line = "a🌊\n";
  const base = doc(line.repeat(3));
  const remote = ChangeSet.of(
    [
      { from: 1, insert: "海" },
      { from: 5, insert: "📎" },
      { from: 9, insert: "湾" },
    ],
    base.length,
  );
  const state = new NativeEdits(base).receive(remote);
  expect(state.selection(5, 5)).toEqual({ anchor: 8, head: 8 });
  const { next, changes } = state.apply(
    [
      { from: 4, removed: line, inserted: "" },
      { from: 0, removed: "", inserted: "北" },
      { from: 0, removed: "北", inserted: "南" },
    ],
    9,
  );
  expect(next.visible.toString()).toBe("南" + line + line);
  expect(changes.apply(remote.apply(base)).toString()).toBe("南a海🌊\n📎a湾🌊\n");
  expect(state.visible).toBe(base);
});

it("rejects invalid native batches atomically and right-biases a same-gap insertion", () => {
  const base = doc("A😀B");
  const remote = ChangeSet.of({ from: 1, insert: "!" }, base.length);
  const state = new NativeEdits(base).receive(remote);
  const first = { from: 0, removed: "A", inserted: "Q" };
  for (const [from, removed, inserted] of [
    [-1, "", "X"],
    [1.5, "", "X"],
    [5, "", "X"],
    [0, "A", "X"],
    [2, "", "X"],
    [1, "\ud83d", ""],
    [2, "\ude00", ""],
    [1, "", "\ud800"],
    [1, "", "\udc00"],
    [1, "", "\r\n"],
  ] as const) {
    expect(() =>
      state.apply(
        [first, { from, removed, inserted }],
        base.length - removed.length + inserted.length,
      ),
    ).toThrow();
  }
  expect(() => state.apply([first], 5)).toThrow();
  for (const [a, b] of [
    [-1, 0],
    [2, 3],
    [1, 2],
    [4, 3],
    [0, 5],
    [1.5, 3],
  ])
    expect(state.selection(a, b)).toBeUndefined();
  expect(state.visible.toString()).toBe("A😀B");
  expect(state.remote.apply(state.visible).toString()).toBe("A!😀B");
  const { changes } = state.apply([{ from: 1, removed: "", inserted: "+" }], 5);
  expect(changes.apply(remote.apply(base)).toString()).toBe("A!+😀B");
});

// Assign an identity to each scalar, including identical text on different
// lines. The oracle never uses CodeMirror composition or position mapping.
type Scalar = { id: number; ch: string };
const text = (units: Scalar[]) => units.map((unit) => unit.ch).join("");
function boundaries(units: Scalar[]) {
  const offsets = [0];
  for (const unit of units) offsets.push(offsets.at(-1)! + unit.ch.length);
  return offsets;
}

// Observe the transaction's actual removals. Each surviving old scalar
// keeps its identity. Insertions must consume the supplied new IDs in order.
function replay(changes: ChangeSet, before: Scalar[], fresh: Scalar[]) {
  const offsets = boundaries(before),
    result: Scalar[] = [];
  let at = 0;
  changes.iterChanges((from, to, _a, _b, insert) => {
    const start = offsets.indexOf(from),
      end = offsets.indexOf(to);
    if (start < at || end < start) throw Error("Change split a Unicode scalar");
    const payload = fresh.splice(0, Array.from(insert.toString()).length);
    expect(text(payload)).toBe(insert.toString());
    result.push(...before.slice(at, start), ...payload);
    at = end;
  });
  expect(fresh).toHaveLength(0);
  return result.concat(before.slice(at));
}

function simulate(seed: number) {
  let state = seed,
    serial = 0;
  const pick = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const units = (value: string) => Array.from(value, (ch) => ({ id: serial++, ch }));
  const payloads = ["", "", "a", "👩🏽‍🚀", "𠮷", "e\u0301", "🇸🇬", "水\n", "🌊\n"];
  function operation(source: Scalar[]) {
    const start = pick(source.length + 1);
    const end = start + pick(Math.min(5, source.length - start) + 1);
    const from = boundaries(source)[start],
      inserted = payloads[pick(payloads.length)];
    const removed = text(source.slice(start, end));
    return { start, end, edit: { from, removed, inserted } };
  }
  let visible = units("a🌊\na🌊\na🌊\n"),
    shared = visible.slice();
  let bridge = new NativeEdits(doc(text(visible)));

  function check() {
    expect(bridge.visible.toString()).toBe(text(visible));
    expect(bridge.remote.apply(bridge.visible).toString()).toBe(text(shared));
    expect(
      replay(
        bridge.remote,
        visible,
        shared.filter((t) => !visible.includes(t)),
      ),
    ).toEqual(shared);
    const local = boundaries(visible),
      other = boundaries(shared);
    for (let i = 0; i < visible.length; i++) {
      const j = shared.indexOf(visible[i]);
      if (j < 0) {
        const range = bridge.selection(local[i], local[i + 1])!;
        expect(other).toContain(range.anchor);
        expect(other).toContain(range.head);
        expect(range.head).toBeGreaterThanOrEqual(range.anchor);
        continue;
      }
      expect(bridge.selection(local[i], local[i + 1])).toEqual({
        anchor: other[j],
        head: other[j + 1],
      });
      expect(bridge.selection(local[i], local[i])).toEqual({ anchor: other[j], head: other[j] });
    }
    expect(bridge.selection(local.at(-1)!, local.at(-1)!)).toEqual({
      anchor: other.at(-1),
      head: other.at(-1),
    });
  }

  for (let step = 0; step < 24; step++) {
    if (pick(2)) {
      const {
        start,
        end,
        edit: { from, removed, inserted },
      } = operation(shared);
      const previous = doc(text(shared));
      const change = ChangeSet.of(
        { from, to: from + removed.length, insert: inserted },
        previous.length,
      );
      bridge = bridge.receive(change);
      shared.splice(start, end - start, ...units(inserted));
      if (pick(4) === 0) {
        check();
        bridge = bridge.receive(change.invert(previous));
        shared.splice(start, Array.from(inserted).length, ...units(removed));
      }
    } else {
      const batch: Replacement[] = [],
        desired = visible.slice();
      const count = 1 + pick(4);
      for (let i = 0; i < count; i++) {
        const { start, end, edit } = operation(desired);
        batch.push(edit);
        if (edit.removed !== edit.inserted)
          desired.splice(start, end - start, ...units(edit.inserted));
      }
      const { next, changes } = bridge.apply(batch, text(desired).length);
      const actual = replay(
        changes,
        shared,
        desired.filter((t) => !visible.includes(t)),
      );
      // A deletion consumes only IDs seen by its author. Keep both clients'
      // surviving characters in order without imposing a winner on overlaps.
      expect(actual.filter((t) => shared.includes(t))).toEqual(
        shared.filter((t) => !visible.includes(t) || desired.includes(t)),
      );
      expect(actual.filter((t) => desired.includes(t))).toEqual(
        desired.filter((t) => !visible.includes(t) || shared.includes(t)),
      );
      expect(changes.apply(doc(text(shared))).toString()).toBe(text(actual));
      visible = desired;
      shared = actual;
      bridge = next;
    }
    check();
  }
}

const first = Number(process.env.DAMAI_NATIVE_EDITS_SEED ?? 2261);
const cases = Number(
  process.env.DAMAI_NATIVE_EDITS_CASES ?? (process.env.DAMAI_NATIVE_EDITS_SEED ? 1 : 10),
);
if (first >>> 0 !== first || !Number.isInteger(cases) || cases < 1 || cases > 128)
  throw Error("Use an unsigned 32-bit DAMAI_NATIVE_EDITS_SEED and 1–128 DAMAI_NATIVE_EDITS_CASES.");
for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  it("preserves visible and unseen identities through mixed edits and undo, seed " + seed, () =>
    simulate(seed),
  );
}
