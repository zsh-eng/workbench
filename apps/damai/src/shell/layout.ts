export type Axis = "x" | "y";
export type Side = "left" | "right" | "up" | "down";
export type Pane = {
  type: "pane";
  id: string;
  current: string;
  tabs: string[];
  back: string[];
  forward: string[];
};
export type Split = { type: "split"; id: string; axis: Axis; ratio: number; a: Tree; b: Tree };
export type Tree = Pane | Split;
export type Layout = { root: Tree; focused: string; zoomed?: string };
export type Rect = { x: number; y: number; w: number; h: number };
export type Box = { pane: Pane; rect: Rect };
export type Handle = { node: Split; rect: Rect; at: number };
const uid = () => crypto.randomUUID();
export const MAX_PANES = 8;
function newPane(current: string, tabs = current ? [current] : []): Pane {
  return { type: "pane", id: uid(), current, tabs, back: [], forward: [] };
}
export function fresh(current = "", tabs?: string[]): Layout {
  const pane = newPane(current, tabs);
  return { root: pane, focused: pane.id };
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
export function openTab(layout: Layout, file: string, id = layout.focused) {
  const selected = focus(layout, id);
  if (!file) return selected;
  return setPane(selected, id, (p) =>
    p.current === file
      ? p
      : {
          ...p,
          tabs: p.tabs.includes(file) ? p.tabs : [...p.tabs, file],
          current: file,
          back: p.current ? [...p.back.slice(-49), p.current] : trimCurrent(p.back, file),
          forward: [],
        },
  );
}
export function travel(layout: Layout, dir: "back" | "forward", exists: (id: string) => boolean) {
  const other = dir === "back" ? "forward" : "back";
  return setPane(layout, layout.focused, (p) => {
    const stack = p[dir].slice();
    while (stack.length) {
      const current = stack.pop()!;
      if (current !== p.current && exists(current))
        return {
          ...p,
          current,
          tabs: p.tabs.includes(current) ? p.tabs : [...p.tabs, current],
          [dir]: trimCurrent(stack, current),
          [other]: p.current ? [...p[other].slice(-49), p.current] : trimCurrent(p[other], current),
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
    root: remove(layout.root, id),
    focused:
      layout.focused === id ? (leaves[index + 1]?.id ?? leaves[index - 1].id) : layout.focused,
  };
}
// The replacement tab may already be the next history entry. Older visits
// to the same file are still meaningful after visiting other files.
function trimCurrent(stack: string[], current: string) {
  let end = stack.length;
  while (end && stack[end - 1] === current) end--;
  return end === stack.length ? stack : stack.slice(0, end);
}
export function closeTab(layout: Layout, file: string, id = layout.focused): Layout {
  const pane = panes(layout.root).find((p) => p.id === id);
  if (!pane || !pane.tabs.includes(file)) return layout;
  if (pane.tabs.length === 1 && layout.root.type !== "pane") return closePane(layout, id);
  return setPane(layout, id, (p) => {
    const index = p.tabs.indexOf(file);
    const tabs = p.tabs.filter((t) => t !== file);
    const current = p.current !== file ? p.current : (tabs[index] ?? tabs[index - 1] ?? "");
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
  file = active(layout).current,
  target = layout.focused,
): Layout {
  if (panes(layout.root).length >= MAX_PANES) return layout;
  return dockPane(layout, side, target, newPane(file));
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
  return root === layout.root ? layout : { root, focused: pane.id };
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
  file: string,
  side?: Side,
  copy = false,
  before?: string,
) {
  const leaves = panes(layout.root);
  if (!file || !leaves.some((p) => p.id === dst)) return layout;
  const source = leaves.find((p) => p.id === src);
  if (!copy && !source?.tabs.includes(file)) return layout;
  if (!side && src === dst && file === before) return focus(layout, dst);
  // Moving the only tab moves the pane itself. Preserve its editor and
  // history, and never allocate a temporary ninth pane at capacity.
  if (side && !copy && source?.tabs.length === 1)
    return src === dst ? layout : dockPane(closePane(layout, src), side, dst, source);
  let result = side ? split(layout, side, file, dst) : openTab(layout, file, dst);
  if (side && result === layout) return layout;
  if (!side && before !== file && (src === dst || before))
    result = setPane(result, dst, (p) => {
      const tabs = p.tabs.filter((t) => t !== file);
      const i = before ? tabs.indexOf(before) : -1;
      tabs.splice(i < 0 ? tabs.length : i, 0, file);
      return { ...p, tabs };
    });
  if (!copy && (src !== dst || side)) result = closeTab(result, file, src);
  return result;
}
export function clean(layout: Layout, available: (id: string) => boolean): Layout {
  function visit(node: Tree): Tree | undefined {
    if (node.type === "split") {
      const a = visit(node.a),
        b = visit(node.b);
      return a && b ? { ...node, a, b } : (a ?? b);
    }
    const tabs = [...new Set(node.tabs.filter(available))];
    if (!tabs.length && node.tabs.length) return;
    const current = tabs.includes(node.current) ? node.current : (tabs[0] ?? "");
    return {
      ...node,
      tabs,
      current,
      back: trimCurrent(node.back.filter(available).slice(-50), current),
      forward: trimCurrent(node.forward.filter(available).slice(-50), current),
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
export function loadLayout(data: unknown, available: (id: string) => boolean) {
  if (!data || typeof data !== "object" || !("root" in data)) return;
  const ids = new Set<string>();
  function check(node: Tree): boolean {
    if (
      !node ||
      typeof node.id !== "string" ||
      !node.id ||
      ids.has(node.id) ||
      ids.size >= 2 * MAX_PANES - 1
    )
      return false;
    ids.add(node.id);
    if (node.type === "split")
      return (
        (node.axis === "x" || node.axis === "y") &&
        Number.isFinite(node.ratio) &&
        node.ratio >= 0.14 &&
        node.ratio <= 0.86 &&
        check(node.a) &&
        check(node.b)
      );
    return (
      node.type === "pane" &&
      [node.tabs, node.forward, node.back].every(
        (list) => Array.isArray(list) && list.every((id) => typeof id === "string"),
      )
    );
  }
  const value = data as Layout;
  if (check(value.root)) return clean(value, available);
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
