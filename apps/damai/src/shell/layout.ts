export type Axis = "x" | "y";
export type Side = "left" | "right" | "up" | "down";
// A view belongs to a pane. The first view uses the file ID as its key,
// preserving old layouts and caret/undo slots. Additional views get an
// independent ID. Only file crosses the vault and sync boundaries.
export type Tab = Readonly<{ id: string; file: string }>;
const primary = (file: string): Tab => ({ file, id: file });
export type Pane = {
  type: "pane";
  id: string;
  current: string;
  tabs: Tab[];
  back: Tab[];
  forward: Tab[];
};
export type Split = { type: "split"; id: string; axis: Axis; ratio: number; a: Tree; b: Tree };
export type Tree = Pane | Split;
export type Layout = { root: Tree; focused: string; zoomed?: string };
export type Rect = { x: number; y: number; w: number; h: number };
export type Box = { pane: Pane; rect: Rect };
export type Handle = { node: Split; rect: Rect; at: number };
const uid = () => crypto.randomUUID();
export const MAX_PANES = 8;
function newPane(tab?: Tab): Pane {
  return {
    type: "pane",
    id: uid(),
    current: tab?.id ?? "",
    tabs: tab ? [tab] : [],
    back: [],
    forward: [],
  };
}
export function fresh(current = "", tabs?: string[]): Layout {
  const pane = newPane(current ? primary(current) : undefined);
  if (tabs) pane.tabs = tabs.map(primary);
  return { root: pane, focused: pane.id };
}
export function tabIn(pane: Pane, key = pane.current) {
  return pane.tabs.find((tab) => tab.id === key);
}
export function fileIn(pane: Pane) {
  return tabIn(pane)?.file ?? "";
}
// Number only simultaneous views of the same file.
export function tabSuffixes(pane: Pane) {
  const first = new Map<string, string>(),
    counts = new Map<string, number>(),
    suffixes = new Map<string, string>();
  for (const { file, id } of pane.tabs) {
    const prior = first.get(file);
    if (!prior) {
      first.set(file, id);
      continue;
    }
    const n = (counts.get(file) ?? 1) + 1;
    counts.set(file, n);
    if (n === 2) suffixes.set(prior, " · 1");
    suffixes.set(id, " · " + n);
  }
  return suffixes;
}
export function panes(node: Tree): Pane[] {
  return node.type === "pane" ? [node] : [...panes(node.a), ...panes(node.b)];
}
export function active(layout: Layout) {
  return panes(layout.root).find((p) => p.id === layout.focused)!;
}
function replace(tree: Tree, id: string, fn: (tree: Tree) => Tree): Tree {
  if (tree.id === id) return fn(tree);
  if (tree.type === "pane") return tree;
  const a = replace(tree.a, id, fn),
    b = replace(tree.b, id, fn);
  return a === tree.a && b === tree.b ? tree : { ...tree, a, b };
}
function setPane(layout: Layout, id: string, fn: (p: Pane) => Pane) {
  return {
    ...layout,
    root: replace(layout.root, id, (current) => (current.type === "pane" ? fn(current) : current)),
  };
}
// Count contiguous columns or rows. A perpendicular group occupies one
// slot, so splitting a row inside a column leaves other columns alone.
function slots(tree: Tree, axis: Axis): number {
  return tree.type === "split" && tree.axis === axis
    ? slots(tree.a, axis) + slots(tree.b, axis)
    : 1;
}
function equalize(tree: Tree, axis?: Axis): Tree {
  if (tree.type === "pane" || (axis && tree.axis !== axis)) return tree;
  return {
    ...tree,
    ratio: slots(tree.a, tree.axis) / slots(tree, tree.axis),
    a: equalize(tree.a, axis),
    b: equalize(tree.b, axis),
  };
}
export function balance(layout: Layout): Layout {
  return { ...layout, root: equalize(layout.root) };
}
// Rebalance only the row or column whose number of slots changed.
function retile(old: Tree, next: Tree): Tree {
  if (next === old || next.type === "pane" || old.type === "pane" || old.id !== next.id)
    return next;
  if (slots(old, old.axis) !== slots(next, old.axis)) return equalize(next, next.axis);
  return { ...next, a: retile(old.a, next.a), b: retile(old.b, next.b) };
}
function remove(tree: Tree, id: string): Tree {
  if (tree.type === "pane") return tree;
  if (tree.a.id === id) return tree.b;
  if (tree.b.id === id) return tree.a;
  return { ...tree, a: remove(tree.a, id), b: remove(tree.b, id) };
}
export function focus(layout: Layout, id: string): Layout {
  if (layout.focused === id || !panes(layout.root).some((p) => p.id === id)) return layout;
  return { ...layout, focused: id, zoomed: layout.zoomed ? id : undefined };
}
export function zoom(layout: Layout): Layout {
  return {
    ...layout,
    zoomed: layout.zoomed || layout.root.type === "pane" ? undefined : layout.focused,
  };
}
function visit(p: Pane, tab: Tab, after?: string): Pane {
  if (p.current === tab.id) return p;
  const current = tabIn(p);
  let tabs = p.tabs;
  if (!tabIn(p, tab.id)) {
    tabs = p.tabs.slice();
    const at = after ? tabs.findIndex((t) => t.id === after) : -1;
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, tab);
  }
  return {
    ...p,
    tabs,
    current: tab.id,
    back: current ? [...p.back.slice(-49), current] : trimCurrent(p.back, tab.id),
    forward: [],
  };
}
export function openTab(layout: Layout, file: string, id = layout.focused) {
  const selected = focus(layout, id);
  if (!file) return selected;
  return setPane(selected, id, (p) => {
    if (fileIn(p) === file) return p;
    return visit(p, p.tabs.find((t) => t.file === file) ?? primary(file));
  });
}
export function selectTab(layout: Layout, key: string, id = layout.focused) {
  const pane = panes(layout.root).find((p) => p.id === id);
  const tab = pane && tabIn(pane, key);
  return tab ? setPane(focus(layout, id), id, (p) => visit(p, tab)) : layout;
}
export function reopenTab(layout: Layout, tab: Tab) {
  return setPane(layout, layout.focused, (p) => visit(p, tab));
}
export function duplicateTab(layout: Layout) {
  return setPane(layout, layout.focused, (p) => {
    const selected = tabIn(p);
    return selected ? visit(p, { id: uid(), file: selected.file }, selected.id) : p;
  });
}
export function travel(layout: Layout, dir: "back" | "forward", exists: (id: string) => boolean) {
  const other = dir === "back" ? "forward" : "back";
  return setPane(layout, layout.focused, (p) => {
    const stack = p[dir].slice();
    const previous = tabIn(p);
    while (stack.length) {
      const tab = stack.pop()!;
      if (tab.id !== p.current && exists(tab.file))
        return {
          ...p,
          current: tab.id,
          tabs: tabIn(p, tab.id) ? p.tabs : [...p.tabs, tab],
          [dir]: trimCurrent(stack, tab.id),
          [other]: previous ? [...p[other].slice(-49), previous] : trimCurrent(p[other], tab.id),
        };
    }
    return { ...p, [dir]: [] };
  });
}
export function closePane(layout: Layout, id = layout.focused): Layout {
  if (layout.root.type === "pane") return layout.root.id === id ? fresh() : layout;
  const leaves = panes(layout.root);
  const index = leaves.findIndex((p) => p.id === id);
  if (index === -1) return layout;
  return {
    root: retile(layout.root, remove(layout.root, id)),
    focused:
      layout.focused === id ? (leaves[index + 1]?.id ?? leaves[index - 1].id) : layout.focused,
  };
}
// The replacement tab may already be the next history entry. Older visits
// to the same file are still meaningful after visiting other files.
function trimCurrent(stack: Tab[], current: string) {
  let end = stack.length;
  while (end && stack[end - 1].id === current) end--;
  return end === stack.length ? stack : stack.slice(0, end);
}
export function closeTab(layout: Layout, key: string, id = layout.focused): Layout {
  const pane = panes(layout.root).find((p) => p.id === id);
  if (!pane || !tabIn(pane, key)) return layout;
  if (pane.tabs.length === 1 && layout.root.type !== "pane") return closePane(layout, id);
  return setPane(layout, id, (p) => {
    const index = p.tabs.findIndex((t) => t.id === key);
    const tabs = p.tabs.filter((t) => t.id !== key);
    const current = p.current !== key ? p.current : (tabs[index]?.id ?? tabs[index - 1]?.id ?? "");
    return {
      ...p,
      tabs,
      current,
      back: trimCurrent(p.back, current),
      forward: trimCurrent(p.forward, current),
    };
  });
}
export function split(
  layout: Layout,
  side: Side,
  file = fileIn(active(layout)),
  target = layout.focused,
): Layout {
  if (panes(layout.root).length >= MAX_PANES) return layout;
  return dockPane(layout, side, target, newPane(file ? primary(file) : undefined));
}
function dockPane(layout: Layout, side: Side, target: string, pane: Pane): Layout {
  const before = side === "left" || side === "up";
  const root = replace(layout.root, target, (node) => {
    if (node.type !== "pane") return node;
    return {
      type: "split",
      id: uid(),
      axis: side === "left" || side === "right" ? "x" : "y",
      ratio: 0.5,
      a: before ? pane : node,
      b: before ? node : pane,
    };
  });
  return root === layout.root ? layout : { root: retile(layout.root, root), focused: pane.id };
}
export function resize(layout: Layout, id: string, ratio: number, snap = 0.016): Layout {
  if (!Number.isFinite(ratio)) return layout;
  const percent = Math.abs(ratio - 0.5) < snap ? 0.5 : Math.min(0.86, Math.max(0.14, ratio));
  const root = replace(layout.root, id, (t) =>
    t.type === "pane" || t.ratio === percent ? t : { ...t, ratio: percent },
  );
  return root === layout.root ? layout : { ...layout, root };
}
export function drop(
  layout: Layout,
  src: string,
  dst: string,
  key: string,
  side?: Side,
  copy = false,
  before?: string,
) {
  const leaves = panes(layout.root);
  const destination = leaves.find((p) => p.id === dst);
  if (!key || !destination) return layout;
  const source = leaves.find((p) => p.id === src);
  // Sidebar drags carry a file. Tab drags carry a view in a named pane.
  const tab = source ? tabIn(source, key) : !src && copy ? primary(key) : undefined;
  if (!tab) return layout;
  if (!side && src === dst && key === before && !copy) return focus(layout, dst);
  if (side && !copy && source?.tabs.length === 1)
    return src === dst ? layout : dockPane(closePane(layout, src), side, dst, source);
  if (side && leaves.length >= MAX_PANES) return layout;
  // The destination may still hold a closed tab's undo history, even
  // when none of its visible tabs use this file. Only a reorder or a
  // newly docked pane can safely keep the source key.
  const target = (copy || src !== dst) && source && !side ? { ...tab, id: uid() } : tab;
  let result = side
    ? dockPane(layout, side, dst, newPane(target))
    : source
      ? setPane(focus(layout, dst), dst, (p) => visit(p, target))
      : openTab(layout, tab.file, dst);
  if (!side && (src === dst || before)) {
    result = setPane(result, dst, (p) => {
      const moved = tabIn(p)!;
      if (moved.id === before) return p;
      const tabs = p.tabs.filter((t) => t.id !== moved.id);
      const i = before ? tabs.findIndex((t) => t.id === before) : -1;
      tabs.splice(i < 0 ? tabs.length : i, 0, moved);
      return { ...p, tabs };
    });
  }
  if (!copy && (src !== dst || side)) result = closeTab(result, key, src);
  return result;
}
export function clean(layout: Layout, available: (id: string) => boolean): Layout {
  function visit(node: Tree): Tree | undefined {
    if (node.type === "split") {
      const a = visit(node.a),
        b = visit(node.b);
      return a && b ? { ...node, a, b } : (a ?? b);
    }
    const live = (t: Tab) => available(t.file);
    const tabs = [...new Map(node.tabs.filter(live).map((t) => [t.id, t])).values()];
    if (!tabs.length && node.tabs.length) return;
    const current = tabs.some((t) => t.id === node.current) ? node.current : (tabs[0]?.id ?? "");
    return {
      ...node,
      tabs,
      current,
      back: trimCurrent(node.back.filter(live).slice(-50), current),
      forward: trimCurrent(node.forward.filter(live).slice(-50), current),
    };
  }
  const root = visit(layout.root);
  if (!root) return fresh();
  const list = panes(root);
  const focused = list.some((p) => p.id === layout.focused) ? layout.focused : list[0].id;
  return {
    root,
    focused,
    zoomed: layout.zoomed === focused && root.type === "split" ? focused : undefined,
  };
}
// Existing installed versions accept only file IDs, including in the
// Back and Forward stacks. Keep that projection readable on rollback.
// A second view of a file has no equivalent there. Only those workspaces
// need an additional copy of the complete tab layout for a new window.
export function sharedLayout(layout: Layout) {
  let additional = false;
  function file(tab: Tab) {
    if (tab.id !== tab.file) additional = true;
    return tab.file;
  }
  function project(node: Tree): unknown {
    if (node.type === "split") return { ...node, a: project(node.a), b: project(node.b) };
    return {
      ...node,
      current: fileIn(node),
      tabs: [...new Set(node.tabs.map(file))],
      back: node.back.map(file),
      forward: node.forward.map(file),
    };
  }
  const root = project(layout.root);
  return { layout: { ...layout, root }, tabLayout: additional ? layout : undefined };
}
export function loadLayout(data: unknown, available: (id: string) => boolean) {
  if (!data || typeof data !== "object" || !("root" in data)) return;
  const ids = new Set<string>();
  function restore(node: Tree): Tree | undefined {
    if (
      !node ||
      typeof node.id !== "string" ||
      !node.id ||
      ids.has(node.id) ||
      ids.size >= 2 * MAX_PANES - 1
    )
      return;
    ids.add(node.id);
    if (node.type === "split") {
      if (
        (node.axis !== "x" && node.axis !== "y") ||
        !Number.isFinite(node.ratio) ||
        node.ratio < 1 / MAX_PANES ||
        node.ratio > 1 - 1 / MAX_PANES
      )
        return;
      const a = restore(node.a),
        b = restore(node.b);
      return a && b ? { ...node, a, b } : undefined;
    }
    if (node.type !== "pane" || typeof node.current !== "string") return;
    const files = new Map<string, string>();
    const list = (raw: unknown): Tab[] | undefined => {
      if (!Array.isArray(raw)) return;
      const tabs: Tab[] = [];
      for (const value of raw) {
        const tab = typeof value === "string" ? primary(value) : (value as Tab);
        if (
          !tab ||
          typeof tab.file !== "string" ||
          !tab.file ||
          typeof tab.id !== "string" ||
          !tab.id
        )
          return;
        if (files.has(tab.id) && files.get(tab.id) !== tab.file) return;
        files.set(tab.id, tab.file);
        tabs.push(tab);
      }
      return tabs;
    };
    const tabs = list(node.tabs),
      back = list(node.back),
      forward = list(node.forward);
    if (tabs && back && forward) return { ...node, tabs, back, forward };
  }
  const value = data as Layout;
  const root = restore(value.root);
  if (root) return clean({ ...value, root }, available);
}

/** Keep leaves as stable siblings in React. Docking a tab or wrapping a
 * pane does not replace its editable DOM, history, scroll or IME session. */
export function geometry(layout: Layout, w: number, h: number, single = false) {
  const boxes: Box[] = [],
    handles: Handle[] = [];
  const root = single || layout.zoomed ? active(layout) : layout.root;
  const limits = new Map<Tree, [number, number]>();
  function minimum(t: Tree): [number, number] {
    if (t.type === "pane") return [250, 156];
    const [aw, ah] = minimum(t.a),
      [bw, bh] = minimum(t.b);
    const bound: [number, number] =
      t.axis === "x" ? [aw + bw + 1, Math.max(ah, bh)] : [Math.max(aw, bw), ah + bh + 1];
    limits.set(t, bound);
    return bound;
  }
  const min = minimum(root);
  const scaleX = Math.min(1, w / min[0]),
    scaleY = Math.min(1, h / min[1]);
  function walk(t: Tree, rect: Rect) {
    if (t.type === "pane") {
      boxes.push({ pane: t, rect });
      return;
    }
    const { x, y, w, h } = rect,
      horizontal = t.axis === "x";
    const axis = horizontal ? 0 : 1,
      extent = horizontal ? w : h,
      gap = Math.min(1, extent),
      span = extent - gap;
    const factor = horizontal ? scaleX : scaleY;
    const low = (limits.get(t.a) ?? [250, 156])[axis] * factor;
    const high = span - (limits.get(t.b) ?? [250, 156])[axis] * factor;
    const at = Math.max(
      0,
      Math.min(span, Math.round(Math.max(low, Math.min(high, span * t.ratio)))),
    );
    handles.push({ node: t, rect, at: at + (horizontal ? x : y) });
    walk(t.a, horizontal ? { x, y, w: at, h } : { x, y, w, h: at });
    walk(
      t.b,
      horizontal
        ? { x: x + at + gap, y, w: span - at, h }
        : { x, y: y + at + gap, w, h: span - at },
    );
  }
  walk(root, { x: 0, y: 0, w, h });
  return { boxes, handles };
}
export function adjacent(boxes: Box[], id: string, direction: Side) {
  const origin = boxes.find((b) => b.pane.id === id)?.rect;
  if (!origin) return;
  const vertical = direction === "up" || direction === "down";
  const axis = vertical ? "y" : "x",
    size = vertical ? "h" : "w";
  const cross = vertical ? "x" : "y",
    breadth = vertical ? "w" : "h";
  const reverse = direction === "up" || direction === "left";
  const start = origin[cross],
    end = start + origin[breadth],
    middle = (start + end) / 2;
  let candidate: string | undefined,
    gap = Infinity,
    offset = Infinity;
  // Cross the nearest shared edge. At a T junction prefer the pane
  // opposite the midpoint, even when its center is further away.
  for (const { pane, rect } of boxes) {
    const low = rect[cross],
      high = low + rect[breadth];
    if (pane.id === id || high <= start || low >= end) continue;
    const distance = reverse
      ? origin[axis] - (rect[axis] + rect[size])
      : rect[axis] - (origin[axis] + origin[size]);
    if (distance < 0 || distance > gap) continue;
    const delta = Math.max(0, low - middle, middle - high);
    if (distance < gap || delta < offset) {
      gap = distance;
      offset = delta;
      candidate = pane.id;
    }
  }
  return candidate;
}
export function dockAt(x: number, y: number, width: number, height: number): Side | undefined {
  const nearest = Math.min(x / width, y / height, 1 - x / width, 1 - y / height);
  if (nearest > 0.26) return;
  return nearest === x / width
    ? "left"
    : nearest === y / height
      ? "up"
      : nearest === 1 - x / width
        ? "right"
        : "down";
}
