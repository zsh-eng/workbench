import assert from "node:assert/strict";
import { expect, it } from "vite-plus/test";
import {
  active,
  adjacent,
  clean,
  closePane,
  closeTab,
  dockAt,
  drop,
  fileIn,
  duplicateTab,
  selectTab,
  tabIn,
  tabSuffixes,
  type Pane,
  type Tab,
  focus,
  fresh,
  geometry,
  loadLayout,
  sharedLayout,
  MAX_PANES,
  openTab,
  panes,
  resize,
  split,
  travel,
  zoom,
  type Layout,
  type Rect,
  type Side,
} from "../src/shell/layout";

const files = (p: Pane) => p.tabs.map((t) => t.file);
const primary = (file: string): Tab => ({ id: file, file });
const always = () => true;
const sides: Side[] = ["left", "down", "up", "right"];

it("moves across shared edges for Ctrl+H/J/K/L and stops at the outside of a T", () => {
  const left = fresh("A");
  const top = split(left, "right", "B");
  const bottom = split(top, "down", "C");
  const row = geometry(bottom, 1701, 901).handles[1].node.id;
  const nested = resize(bottom, row, 0.3);
  const { boxes } = geometry(nested, 1701, 901);
  const neighbors = (id: string) => sides.map((side) => adjacent(boxes, id, side));
  expect(neighbors(left.focused)).toEqual([undefined, undefined, undefined, bottom.focused]);
  expect(neighbors(top.focused)).toEqual([left.focused, bottom.focused, undefined, undefined]);
  expect(neighbors(bottom.focused)).toEqual([left.focused, undefined, top.focused, undefined]);
});

it("docks an entire pane without losing its editor identity or history, even at capacity", () => {
  let layout = closeTab(openTab(fresh("old"), "draft"), "old");
  const source = active(layout);
  for (let i = 1; i < MAX_PANES; i++) layout = split(layout, "right", String(i));
  const dest = layout.focused;
  expect(split(layout, "up")).toBe(layout);
  expect(drop(layout, source.id, dest, "draft", "up", true)).toBe(layout);
  const moved = drop(layout, source.id, dest, "draft", "up");
  expect(active(moved)).toBe(source);
  expect(active(travel(moved, "back", always)).current).toBe("old");
  expect(panes(moved.root)).toHaveLength(MAX_PANES);
  expect(adjacent(geometry(moved, 2200, 800).boxes, source.id, "down")).toBe(dest);
});

it("reorders and moves tabs without coalescing independent views on a shared target", () => {
  const left = fresh("A", ["A", "B", "C"]);
  const id = left.focused;
  const reordered = drop(left, id, id, "C", undefined, false, "B");
  expect(files(active(reordered))).toEqual(["A", "C", "B"]);
  const right = split(reordered, "right", "D");
  const copied = drop(right, id, right.focused, "C", undefined, true, "D");
  expect(panes(copied.root).map(files)).toEqual([
    ["A", "C", "B"],
    ["C", "D"],
  ]);
  const copyKey = active(copied).current;
  expect(copyKey).not.toBe("C");
  const merged = drop(copied, id, right.focused, "C", undefined, false, copyKey);
  expect(panes(merged.root).map(files)).toEqual([
    ["A", "B"],
    ["C", "C", "D"],
  ]);
  expect(fileIn(active(merged))).toBe("C");
  expect(active(merged).current).not.toBe("C");
  expect(drop(merged, id, right.focused, "C", "left")).toBe(merged);
  const detached = drop(merged, id, id, "A", "down");
  expect(panes(detached.root).map(files)).toEqual([["B"], ["A"], ["C", "C", "D"]]);
  expect(active(detached).current).toBe("A");
  const external = drop(detached, "", id, "E", undefined, true, "B");
  expect(files(active(external))).toEqual(["E", "B"]);
  expect(closePane(left, "stale")).toBe(left);
});

it("retains earlier visits after close, skips unavailable files, and clears forward on a new visit", () => {
  const visits = ["B", "A", "C", "A"].reduce((l, f) => openTab(l, f), fresh("A"));
  const closed = closeTab(visits, "B");
  expect(active(closed).back.map((t) => t.file)).toEqual(["A", "B", "A", "C"]);
  const prior = travel(closed, "back", (file) => file !== "C");
  expect(active(prior)).toMatchObject({
    current: "B",
    tabs: ["A", "C", "B"].map(primary),
    forward: [primary("A")],
  });
  expect(active(travel(prior, "forward", always)).current).toBe("A");
  expect(active(openTab(prior, "D")).forward).toEqual([]);
  let many = fresh("0");
  for (let i = 1; i <= 70; i++) many = openTab(many, String(i));
  expect(active(many).back).toHaveLength(50);
  expect(active(many).back[0].file).toBe("20");
});

it("reopens a file from an empty pane without adding a dead Back step", () => {
  const two = openTab(fresh("A"), "B");
  const empty = closeTab(closeTab(two, "A"), "B");
  const reopened = openTab(empty, "A");
  expect(active(reopened)).toMatchObject({ tabs: [primary("A")], current: "A", back: [] });
  expect(loadLayout(reopened, always)).toEqual(reopened);
});

it("restores only valid panes, prunes missing files and rejects invalid topology", () => {
  const a = fresh("A"),
    b = split(a, "down", "B");
  const keep = (id: string) => id === "A";
  const saved = zoom(b);
  expect(active(focus(saved, a.focused)).current).toBe("A");
  expect(geometry(focus(saved, a.focused), 900, 600).boxes.map(({ pane }) => pane.current)).toEqual(
    ["A"],
  );
  expect(zoom(saved)).toEqual(b);
  expect(loadLayout(saved, keep)).toEqual(a);
  expect(active(clean(saved, () => false)).tabs).toEqual([]);
  const splitNode = b.root;
  for (const patch of [
    { ratio: "0.5" },
    { ratio: Infinity },
    { axis: "z" },
    { b: a.root },
    { id: "" },
  ]) {
    expect(loadLayout({ root: { ...splitNode, ...patch } }, always)).toBeUndefined();
  }
  let root = a.root;
  for (let i = 0; i < MAX_PANES; i++) {
    root = { type: "split", id: String(i), axis: "x", ratio: 0.5, a: root, b: fresh("A").root };
  }
  expect(loadLayout({ root }, always)).toBeUndefined();
});

it("clamps and snaps nested dividers and computes dock zones relative to the pane", () => {
  const x = split(fresh("A"), "right", "B");
  const y = split(x, "down", "C");
  const handle = (layout: Layout) => geometry(layout, 1401, 1201).handles[1];
  const id = handle(y).node.id;
  expect(handle(resize(y, id, 0.49)).at).toBe(600);
  expect(handle(resize(y, id, 0.49, 0)).at).toBe(588);
  expect(handle(resize(y, id, 0.498, 4 / 1200)).at).toBe(600);
  expect(handle(resize(y, id, 0.495, 4 / 1200)).at).toBe(594);
  expect(handle(resize(y, id, 0.7)).at).toBe(840);
  expect(handle(resize(y, id, -1)).at).toBe(168);
  expect(handle(resize(y, id, 10)).at).toBe(1032);
  expect(resize(y, id, NaN)).toBe(y);
  expect(dockAt(500, 150, 1000, 300)).toBeUndefined();
  expect(
    [
      [70, 150],
      [500, 280],
      [500, 24],
      [930, 150],
    ].map(([x, y]) => dockAt(x, y, 1000, 300)),
  ).toEqual(sides);
  expect(geometry(y, 0, 0).boxes.every(({ rect }) => rect.x === 0 && rect.y === 0)).toBe(true);
});

// Treat each divider as a one-pixel rectangle. A tiling has no overlaps,
// stays within the viewport and accounts for every pixel exactly once.
function checkGeometry(layout: Layout, width: number, height: number, single: boolean) {
  const { boxes, handles } = geometry(layout, width, height, single);
  const visible = single || layout.zoomed ? [active(layout)] : panes(layout.root);
  assert.deepEqual(
    boxes.map((b) => b.pane),
    visible,
  );
  assert.equal(handles.length, boxes.length - 1);
  const tiles: Rect[] = boxes.map(({ rect }) => rect);
  for (const { node, rect, at } of handles) {
    tiles.push(node.axis === "x" ? { ...rect, x: at, w: 1 } : { ...rect, y: at, h: 1 });
  }
  let area = 0;
  for (const [i, r] of tiles.entries()) {
    assert(r.w > 0 && r.h > 0 && r.x >= 0 && r.y >= 0 && r.x + r.w <= width && r.y + r.h <= height);
    for (const t of tiles.slice(0, i)) {
      assert(t.x + t.w <= r.x || r.x + r.w <= t.x || t.y + t.h <= r.y || r.y + r.h <= t.y);
    }
    area += r.w * r.h;
  }
  assert.equal(area, width * height);
  for (const { pane, rect: r } of boxes) {
    for (const direction of sides) {
      const next = adjacent(boxes, pane.id, direction);
      const t = boxes.find((b) => b.pane.id === next)?.rect;
      if (direction === "left") assert(t ? t.x + t.w + 1 === r.x : r.x === 0);
      if (direction === "right") assert(t ? r.x + r.w + 1 === t.x : r.x + r.w === width);
      if (direction === "up") assert(t ? t.y + t.h + 1 === r.y : r.y === 0);
      if (direction === "down") assert(t ? r.y + r.h + 1 === t.y : r.y + r.h === height);
      if (t && (direction === "left" || direction === "right"))
        assert(t.y < r.y + r.h && r.y < t.y + t.h);
      if (t && (direction === "up" || direction === "down"))
        assert(t.x < r.x + r.w && r.x < t.x + t.w);
    }
  }
}

for (const seed of [7, 331, 60107]) {
  it("conserves tabs and tiles the viewport through mixed layout operations, seed " + seed, () => {
    let state = seed;
    const random = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state / 4294967296) * n);
    };
    const pick = <T>(items: T[]) => items[random(items.length)];
    let layout = fresh("0");
    const closed: string[] = [];
    for (let step = 0; step < 500; step++) {
      const previous = layout,
        serialized = JSON.stringify(layout);
      const leaves = panes(layout.root),
        src = pick(leaves),
        dst = pick(leaves);
      const tab = pick(src.tabs),
        file = String(random(11));
      const op = random(13);
      // Independent file multiset. Moves preserve distinct views even
      // when the destination already has another view of that file.
      let expected = leaves.flatMap(files);
      const removeOne = (id: string) => expected.splice(expected.indexOf(id), 1);
      if (op === 0) {
        layout = split(layout, pick(sides), file, dst.id);
        if (leaves.length < MAX_PANES) expected.push(file);
      } else if (op === 1 && tab) {
        layout = closeTab(layout, tab.id, src.id);
        closed.push(tab.file);
        removeOne(tab.file);
      } else if (op === 2 && leaves.length > 1) {
        layout = closePane(layout, src.id);
        files(src).forEach(removeOne);
      } else if ((op === 3 || op === 4) && tab) {
        const side = op === 3 ? pick(sides) : undefined;
        const copy = random(3) === 0;
        const before = pick(dst.tabs);
        layout = drop(layout, src.id, dst.id, tab.id, side, copy, before?.id);
        const whole = !copy && src.tabs.length === 1;
        if (side && (whole ? src === dst : leaves.length === MAX_PANES)) {
          assert.equal(layout, previous);
        } else if (side) {
          const moved = active(layout);
          assert.deepEqual(moved.tabs, [tab]);
          if (whole) assert.equal(moved, src);
          const { boxes } = geometry(layout, 1600, 1000);
          assert.equal(adjacent(boxes, dst.id, side), moved.id);
        } else {
          assert.equal(layout.focused, dst.id);
          if (copy || src !== dst || before !== tab) {
            assert.equal(fileIn(active(layout)), tab.file);
            if (!copy && src === dst) assert.equal(active(layout).current, tab.id);
            else {
              assert.notEqual(active(layout).current, tab.id);
              assert(!tabIn(dst, active(layout).current));
            }
          }
        }
        if (copy && (!side || leaves.length < MAX_PANES)) expected.push(tab.file);
      } else if (op === 5) {
        layout = focus(layout, src.id);
        assert.equal(active(layout), src);
      } else if (op === 6) {
        layout = zoom(layout);
      } else if (op === 7 && leaves.length > 1) {
        const handle = pick(geometry({ ...layout, zoomed: undefined }, 1440, 900).handles);
        layout = resize(layout, handle.node.id, random(120) / 100);
      } else if (op === 8) {
        layout = clean(layout, (id) => id !== file);
        expected = expected.filter((id) => id !== file);
      } else if (op === 9) {
        const dir = random(2) ? "back" : "forward";
        const p = active(layout);
        const next = p[dir].findLast((t) => t.id !== p.current && t.file !== file);
        layout = travel(layout, dir, (id) => id !== file);
        assert.equal(active(layout).current, next?.id ?? p.current);
        if (next && !tabIn(p, next.id)) expected.push(next.file);
      } else if (op === 12) {
        const old = active(layout),
          current = tabIn(old);
        layout = duplicateTab(layout);
        if (current) {
          expected.push(current.file);
          assert.equal(fileIn(active(layout)), current.file);
          assert(!tabIn(old, active(layout).current));
        }
      } else {
        const id = (op === 10 ? closed.pop() : undefined) ?? file;
        layout = openTab(layout, id, dst.id);
        if (!files(dst).includes(id)) expected.push(id);
      }
      const context = "step " + step + " operation " + op;
      assert.equal(JSON.stringify(previous), serialized, context);
      const after = panes(layout.root);
      assert(after.length > 0 && after.length <= MAX_PANES, context);
      assert(
        after.some((p) => p.id === layout.focused),
        context,
      );
      assert.deepEqual(after.flatMap(files).sort(), expected.sort(), context);
      for (const pane of after) {
        assert(pane.tabs.length ? !!tabIn(pane) : pane.current === "", context);
        assert.equal(new Set(pane.tabs.map((t) => t.id)).size, pane.tabs.length, context);
        assert(pane.back.length <= 50 && pane.forward.length <= 50, context);
      }
      const json = JSON.stringify(layout);
      assert.equal(JSON.stringify(loadLayout(JSON.parse(json), always)), json, context);
      const saved = sharedLayout(layout);
      assert.equal(
        JSON.stringify(loadLayout(saved.tabLayout ?? saved.layout, always)),
        json,
        context,
      );
      const rolledBack = loadLayout(saved.layout, always)!;
      assert.deepEqual(
        panes(rolledBack.root).map((p) => [p.id, fileIn(p), files(p)]),
        after.map((p) => [p.id, fileIn(p), [...new Set(files(p))]]),
        context,
      );
      checkGeometry(layout, 320 + random(1900), 200 + random(1000), random(9) === 0);
    }
  });
}

it("migrates file-only panes and keeps visits to distinct views through close, travel and reload", () => {
  const original = loadLayout(
    {
      focused: "p",
      root: { type: "pane", id: "p", current: "A", tabs: ["A", "B"], back: ["B"], forward: [] },
    },
    always,
  )!;
  const other = duplicateTab(original);
  const copy = active(other).current;
  expect(copy).not.toBe("A");
  expect(files(active(other))).toEqual(["A", "A", "B"]);
  expect([...tabSuffixes(active(other)).values()]).toEqual([" · 1", " · 2"]);
  expect(active(openTab(other, "A")).current).toBe(copy);
  const first = selectTab(other, "A");
  expect(active(travel(first, "back", always)).current).toBe(copy);
  const closed = closeTab(first, copy);
  const revived = travel(loadLayout(JSON.parse(JSON.stringify(closed)), always)!, "back", always);
  expect(active(revived).current).toBe(copy);
  expect(fileIn(active(revived))).toBe("A");
  const cleaned = clean(revived, (f) => f !== "A");
  expect(files(active(cleaned))).toEqual(["B"]);
  expect(active(cleaned).forward).toEqual([]);
  expect(
    loadLayout({ ...first, root: { ...active(first), back: [{ id: "A", file: "B" }] } }, always),
  ).toBeUndefined();
});

it("tiles a run of splits evenly, including after closing or restoring a pane", () => {
  for (const side of sides) {
    let layout = fresh("A");
    const spans = () =>
      geometry(layout, 3207, 2407).boxes.map(({ rect }) =>
        side === "left" || side === "right" ? rect.w : rect.h,
      );
    for (let i = 2; i <= MAX_PANES; i++) {
      layout = split(layout, side);
      expect(Math.max(...spans()) - Math.min(...spans())).toBeLessThanOrEqual(2);
      layout = loadLayout(layout, always)!;
      expect(panes(layout.root)).toHaveLength(i);
    }
    for (let i = MAX_PANES; i > 2; i--) {
      layout = closePane(layout, panes(layout.root)[1].id);
      expect(Math.max(...spans()) - Math.min(...spans())).toBeLessThanOrEqual(2);
    }
  }
});
it("rebalances only the changed row and preserves a perpendicular resize", () => {
  const base = split(fresh("A"), "right");
  const wide = resize(base, base.root.id, 0.62);
  const layout = split(split(wide, "down"), "down");
  const { boxes } = geometry(layout, 2001, 1502);
  expect(boxes[0].rect.w).toBe(1240);
  expect(boxes.slice(1).map((b) => b.rect.h)).toEqual([500, 500, 500]);
});
