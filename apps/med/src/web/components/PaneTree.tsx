import * as stylex from "@stylexjs/stylex";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { flushSync } from "react-dom";
import {
  balance as balanceTree,
  balanced,
  fit,
  has,
  insert,
  isSplit,
  layout,
  leaves,
  move as moveTree,
  neighbor,
  parseTree,
  remove,
  resize as resizeTree,
  sameShape,
  swap as swapTree,
  withSizes,
  type Direction,
  type Gutter,
  type PaneNode,
  type Rect,
  type Side,
} from "../data/pane-tree";
import { tokens } from "../theme.stylex";
import { resizeLine } from "./ColumnResize";
import { Icon, type IconName } from "./Icon";
import { ToolButton } from "./ToolButton";

/** The room between panes, in pixels: a line, as in Claude's desktop app.
 * The panes are flat, edge to edge, and each gutter draws the line. */
export const PANE_GAP = 1;
const STORAGE = "med:panes:v1:";
const KEYBOARD_STEP = 24;

export interface PaneSpec {
  id: string;
  label: string;
  /** The pane's landmark name. */
  ariaLabel: string;
  icon: IconName;
  /** Close the pane; by default the tree closes it. */
  onClose?(): void;
  /** Mount the pane hidden before it first shows, so it opens at once. */
  preload?: boolean;
  /** Where the pane opens when nothing says otherwise. */
  place?: { near?: string; side?: Side; share?: number };
  /** The pane stays when the window is too small for the others, such as the
   * review. It closes only through its own `onClose`. */
  fixed?: boolean;
  /** The close button, when closing only hides what the pane shows, such as
   * an agent's session that keeps working: its name, icon, and shortcut. */
  hide?: { label: string; icon: IconName; shortcut?: string };
  /** While another pane hides, such as the session beside the review: the
   * pane's Expand turns into Restore, which shows that pane again. */
  restore?: { label: string; shortcut?: string; onRestore(): void; pane: string };
  /** The pane with its header; `controls` go at the header's end. `place`
   * says where the pane is on screen, or null while it is hidden or behind. */
  render(controls: ReactNode, place: PanePlace | null): ReactNode;
}

/** Where a pane on screen is: which of the tree's edges it reaches, its left
 * side, and the tree's width. A pane at the top right can take the room in
 * the window's title band above it, as the review's title does. */
export interface PanePlace {
  top: boolean;
  left: boolean;
  right: boolean;
  x: number;
  treeWidth: number;
}

function read(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function write(key: string, value: string | null) {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* The layout lasts for this window. */
  }
}

interface Stored {
  root: PaneNode | null;
  zoom: string | null;
  /** Only a fresh layout can adopt a better default once the workspace loads. */
  source: "fresh" | "saved" | "adopted" | "edited";
}

function load(key: string | undefined, initial: () => PaneNode | null): Stored {
  const saved = key ? read(STORAGE + key) : null;
  if (saved) {
    try {
      const value = JSON.parse(saved) as { root?: unknown; zoom?: unknown };
      const root = parseTree(value.root);
      if (root)
        return {
          root,
          source: "saved",
          zoom: typeof value.zoom === "string" && has(root, value.zoom) ? value.zoom : null,
        };
    } catch {
      /* A broken layout starts over. */
    }
  }
  return { root: initial(), zoom: null, source: "fresh" };
}

/**
 * The panes of a workspace: which are open and how they split the room,
 * which one has focus, and which one fills the room (zoom). The layout
 * persists for each workspace `key`, so a workspace opens as it was left.
 */
interface PaneView {
  focused: string | null;
  entering: string | null;
}
function createPaneView() {
  let value: PaneView = { focused: null, entering: null };
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(change: Partial<PaneView>) {
      const next = { ...value, ...change };
      if (next.focused === value.focused && next.entering === value.entering) return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Which panes fit on screen now, updated by `PaneTree` after layout fit/zoom. */
function createShownStore() {
  let value: readonly string[] | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: readonly string[]) {
      if (value && value.length === next.length && value.every((id, index) => id === next[index]))
        return;
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

/** Where a dragged pane lands: a side of another pane, or its place (a swap). */
type DropSide = Side | "center";
interface PaneDrag {
  id: string;
  /** The pointer in the tree's own coordinates. */
  x: number;
  y: number;
  target: { id: string; side: DropSide } | null;
}
function createDragStore() {
  let value: PaneDrag | null = null;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(next: PaneDrag | null) {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}
type DragStore = ReturnType<typeof createDragStore>;

/** The drop zone in a pane under the pointer: the middle swaps, an edge splits. */
function dropAt(rects: ReadonlyMap<string, Rect>, id: string, x: number, y: number) {
  for (const [other, rect] of rects) {
    if (other === id) continue;
    if (x < rect.x || y < rect.y || x > rect.x + rect.width || y > rect.y + rect.height) continue;
    const across = (x - rect.x) / rect.width;
    const down = (y - rect.y) / rect.height;
    if (across > 0.3 && across < 0.7 && down > 0.3 && down < 0.7)
      return { id: other, side: "center" as const };
    const edges: [Side, number][] = [
      ["left", across],
      ["right", 1 - across],
      ["above", down],
      ["below", 1 - down],
    ];
    edges.sort((a, b) => a[1] - b[1]);
    return { id: other, side: edges[0]![0] };
  }
  return null;
}

/** The part of a pane that a drop fills. */
function zone(rect: Rect, side: DropSide): Rect {
  const inset = 4;
  const half = (length: number) => length / 2 - inset * 1.5;
  switch (side) {
    case "left":
      return {
        x: rect.x + inset,
        y: rect.y + inset,
        width: half(rect.width),
        height: rect.height - inset * 2,
      };
    case "right":
      return {
        x: rect.x + rect.width / 2 + inset / 2,
        y: rect.y + inset,
        width: half(rect.width),
        height: rect.height - inset * 2,
      };
    case "above":
      return {
        x: rect.x + inset,
        y: rect.y + inset,
        width: rect.width - inset * 2,
        height: half(rect.height),
      };
    case "below":
      return {
        x: rect.x + inset,
        y: rect.y + rect.height / 2 + inset / 2,
        width: rect.width - inset * 2,
        height: half(rect.height),
      };
    case "center":
      return { x: rect.x + 12, y: rect.y + 12, width: rect.width - 24, height: rect.height - 24 };
  }
}

export function usePaneTree({
  key,
  initial,
  persist = true,
}: {
  key?: string;
  initial: () => PaneNode | null;
  persist?: boolean;
}) {
  const storageKey = persist ? key : undefined;
  const [state, setState] = useState(() => ({ key: storageKey, ...load(storageKey, initial) }));
  // Another workspace's layout replaces this one while rendering, so the
  // old layout never shows under the new key.
  let current = state;
  if (state.key !== storageKey) {
    current = { key: storageKey, ...load(storageKey, initial) };
    setState(current);
  }
  const { root, zoom, source } = current;
  // The pane the reader chose last, and the pane that just opened and settles
  // in. Only the tree reads them, so a click in another pane renders the tree
  // alone, not the workspace.
  const [view] = useState(createPaneView);
  const [shown] = useState(createShownStore);
  // A pane stays mounted once shown, so it keeps its scroll and its stream.
  const [mountedKey, setMountedKey] = useState(storageKey);
  const [mounted, setMounted] = useState<ReadonlySet<string>>(() => new Set(leaves(root)));
  const open = useMemo(() => leaves(root), [root]);
  if (mountedKey !== storageKey) {
    setMountedKey(storageKey);
    setMounted(new Set(open));
  } else if (open.some((id) => !mounted.has(id))) {
    setMounted(new Set([...mounted, ...open]));
  }

  // Only flush a pending layout. A second, idle window must not write
  // its old split over a newer one when it closes.
  const pending = useRef<(() => void) | undefined>(undefined);
  useEffect(() => {
    if (!storageKey) return;
    const flush = () => pending.current?.();
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [storageKey]);
  useEffect(() => {
    if (!storageKey || source === "saved" || source === "fresh") return;
    const persist = () => {
      clearTimeout(timer);
      pending.current = undefined;
      // A review with no agent should reopen on its own. A default adopted
      // during launch must yield to a choice already saved in another window.
      if (source === "adopted" && read(STORAGE + storageKey)) return;
      write(STORAGE + storageKey, root ? JSON.stringify({ root, zoom }) : null);
    };
    const timer = setTimeout(persist, 150);
    pending.current = persist;
    return () => clearTimeout(timer);
  }, [storageKey, root, zoom, source]);

  // A change that leaves the layout as it was keeps the same state, so no
  // pane renders again for it.
  const update = useCallback(
    (change: (value: { root: PaneNode | null; zoom: string | null }) => Partial<Stored>) =>
      setState((value) => {
        const next = change(value);
        const root = "root" in next ? (next.root ?? null) : value.root;
        const zoom = "zoom" in next ? (next.zoom ?? null) : value.zoom;
        return root === value.root && zoom === value.zoom
          ? value
          : { ...value, root, zoom, source: "edited" };
      }),
    [],
  );

  // Stable across layouts: a link's reveal holds it, and each reply reads that link.
  const openNow = useRef(open);
  useLayoutEffect(() => {
    openNow.current = open;
  });
  const show = useCallback(
    (
      id: string,
      place: { near?: string; side?: Side; share?: number; quiet?: boolean; zoom?: boolean } = {},
    ) => {
      const open = openNow.current;
      update(({ root, zoom }) => {
        if (has(root, id)) return { zoom: place.zoom ? id : zoom && zoom !== id ? null : zoom };
        // A quiet show, such as a pane that follows the main view, takes only free room.
        if (place.quiet && leaves(root).length >= 3) return {};
        // `zoom`: it opens expanded, as ⌘E does for the review while it hides.
        return { root: insert(root, id, place), zoom: place.zoom ? id : null };
      });
      if (!open.includes(id) && !(place.quiet && open.length >= 3)) view.set({ entering: id });
      if (!place.quiet) view.set({ focused: id });
    },
    [update, view],
  );
  const close = useCallback(
    (id: string) => {
      update(({ root, zoom }) =>
        has(root, id) ? { root: remove(root, id), zoom: zoom === id ? null : zoom } : {},
      );
      if (view.get().focused === id) view.set({ focused: null });
    },
    [update, view],
  );
  /** Closes a short-lived pane and gives back the layout it found, when the
   * other panes kept their places; otherwise closes it as `close` does. */
  const closeTo = useCallback(
    (id: string, before: PaneNode | null) => {
      update(({ root, zoom }) => {
        if (!has(root, id)) return {};
        const next = remove(root, id);
        return {
          root: before && !has(before, id) && sameShape(next, before) ? before : next,
          zoom: zoom === id ? null : zoom,
        };
      });
      if (view.get().focused === id) view.set({ focused: null });
    },
    [update, view],
  );
  const isOpen = useCallback((id: string) => open.includes(id), [open]);
  const toggle = useCallback(
    (id: string, place?: { near?: string; side?: Side; share?: number }) =>
      open.includes(id) ? close(id) : show(id, place),
    [open, close, show],
  );
  const toggleZoom = useCallback(
    (id?: string | null) =>
      update(({ root, zoom }) => {
        const target = id ?? zoom;
        if (!target || !has(root, target) || leaves(root).length < 2) return { zoom: null };
        return { zoom: zoom === target ? null : target };
      }),
    [update],
  );
  const resize = useCallback(
    (path: number[], index: number, delta: number, length: number) =>
      update(({ root }) => ({
        root: root && resizeTree(root, path, index, delta, length, PANE_GAP),
      })),
    [update],
  );
  const setSizes = useCallback(
    (path: number[], sizes: number[]) =>
      update(({ root }) => ({ root: root && withSizes(root, path, sizes) })),
    [update],
  );
  const balance = useCallback(
    () => update(({ root }) => ({ root: root && balanceTree(root), zoom: null })),
    [update],
  );
  const reset = useCallback(
    () => update(() => ({ root: initial(), zoom: null })),
    [update, initial],
  );
  /** Moves a pane to a side of another pane; it settles in as a new pane does. */
  const move = useCallback(
    (id: string, near: string, side: Side) => {
      update(({ root }) => ({ root: root && moveTree(root, id, near, side), zoom: null }));
      view.set({ entering: id, focused: id });
    },
    [update, view],
  );
  /** Exchanges two panes' places. */
  const swap = useCallback(
    (a: string, b: string) => {
      update(({ root }) => ({ root: root && swapTree(root, a, b) }));
      view.set({ entering: a, focused: a });
    },
    [update, view],
  );
  /** Replaces the initial layout once the workspace knows better, such as a
   * thread that turns out to have no agent. A layout the reader changed stays. */
  const adopt = useCallback(
    (next: PaneNode) =>
      setState((value) =>
        value.source === "fresh" ? { ...value, root: next, zoom: null, source: "adopted" } : value,
      ),
    [],
  );

  return useMemo(
    () => ({
      root,
      zoom: zoom && open.includes(zoom) ? zoom : null,
      open,
      view,
      shown,
      /** The focused pane now: the chosen one, else the first. */
      focused: () => {
        const chosen = view.get().focused;
        return chosen && open.includes(chosen) ? chosen : (open[0] ?? null);
      },
      mounted,
      isOpen,
      show,
      close,
      closeTo,
      toggle,
      toggleZoom,
      focus: (id: string | null) => view.set({ focused: id }),
      resize,
      setSizes,
      balance,
      balanced: balanced(root),
      reset,
      adopt,
      move,
      swap,
    }),
    [
      root,
      zoom,
      open,
      view,
      shown,
      mounted,
      isOpen,
      show,
      close,
      closeTo,
      toggle,
      toggleZoom,
      resize,
      setSizes,
      balance,
      reset,
      adopt,
      move,
      swap,
    ],
  );
}
export type PaneTreeState = ReturnType<typeof usePaneTree>;

/** Whether a pane currently fits on screen (not hidden by `zoom` or narrow-width `fit`). */
export function usePaneShown(state: PaneTreeState, id: string) {
  const visible = useSyncExternalStore(state.shown.subscribe, state.shown.get);
  return visible ? visible.includes(id) : state.isOpen(id);
}

/**
 * Marks a pane's header. Like a window's title bar, its empty space and its
 * text move the pane by a drag, and zoom it by a double-click.
 */
export const paneHandle = { "data-pane-handle": "" } as const;
/** Controls in a header: they keep their own clicks and drags. */
const INTERACTIVE =
  "button, a, input, select, textarea, label, [role=tab], [role=button], [role=menuitem], [contenteditable]";
/** Whether an event started on a pane's header, outside its controls. */
function onHandle(target: EventTarget | null) {
  return (
    target instanceof Element &&
    !!target.closest("[data-pane-handle]") &&
    !target.closest(INTERACTIVE)
  );
}

/** A plain pane header: a title, a detail, and the pane controls. */
export function PaneHeader({
  title,
  detail,
  controls,
}: {
  title: string;
  detail?: ReactNode;
  controls: ReactNode;
}) {
  return (
    <header {...paneHandle} {...stylex.props(styles.header)}>
      <span {...stylex.props(styles.title)}>{title}</span>
      {detail !== undefined && <span {...stylex.props(styles.detail)}>{detail}</span>}
      <span {...stylex.props(styles.grow)} />
      {controls}
    </header>
  );
}

/**
 * The end of a pane's header: Expand (or Restore while the pane fills the
 * workspace), then Close or Hide. The header itself also moves the pane, and
 * a double click on it expands it (see paneHandle), as ⌘E does.
 */
export function PaneControls({
  label,
  zoomed,
  several = zoomed,
  onZoom,
  onClose,
  hide,
  restore,
}: {
  label: string;
  zoomed: boolean;
  /** Other panes show beside this one, so it can expand. */
  several?: boolean;
  onZoom(): void;
  onClose?(): void;
  hide?: PaneSpec["hide"];
  restore?: PaneSpec["restore"];
}) {
  const name = label.toLowerCase();
  return (
    <>
      {restore && !several && !zoomed && (
        <ToolButton
          label={restore.label}
          icon="restore"
          {...(restore.shortcut && { shortcut: restore.shortcut })}
          // Where focus goes when that pane hides (App.tsx).
          data-pane-show={restore.pane}
          onClick={restore.onRestore}
        />
      )}
      {(several || zoomed) && (
        <ToolButton
          label={zoomed ? `Restore the other panes` : `Expand ${name}`}
          icon={zoomed ? "restore" : "maximize"}
          shortcut="Mod+E"
          onClick={onZoom}
        />
      )}
      {onClose &&
        (hide ? (
          <ToolButton
            label={hide.label}
            icon={hide.icon}
            {...(hide.shortcut && { shortcut: hide.shortcut })}
            onClick={onClose}
          />
        ) : (
          <ToolButton label={`Close ${name}`} icon="close" onClick={onClose} />
        ))}
    </>
  );
}

function useBox(element: HTMLElement | null) {
  const [box, setBox] = useState<Rect>({ x: 0, y: 0, width: 0, height: 0 });
  useLayoutEffect(() => {
    if (!element) return;
    const measure = () => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      setBox((value) =>
        value.width === width && value.height === height ? value : { x: 0, y: 0, width, height },
      );
    };
    measure();
    // The panes take the new size before the browser paints. Otherwise one
    // frame shows them at their old size where the workspace moved, such as
    // when ⌘B hides the sidebar, and a pane's right side jumps twice.
    const observer = new ResizeObserver(() => flushSync(measure));
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return box;
}

/** Moves focus into a pane: its last focused element, or the pane itself. */
function focusPane(element: Element | null | undefined) {
  if (!(element instanceof HTMLElement)) return;
  const inside = element.querySelector<HTMLElement>(
    "[data-pane-autofocus], textarea:not([disabled]), [role=tabpanel][tabindex], [tabindex='0']",
  );
  (inside ?? element).focus({ preventScroll: true });
}

/**
 * A workspace's panes, tiled as their tree says, as cards with gutters that
 * resize them. Each pane keeps one element for its life: splitting, zooming,
 * or closing another pane only moves it, so its scroll and its state stay.
 */
export function PaneTree({
  state,
  panes,
  label = "Panes",
  expand,
}: {
  state: PaneTreeState;
  panes: PaneSpec[];
  label?: string;
  /** The pane that ⌘E expands and restores, wherever the focus is, such as
   * the review beside its thread; `onHidden` runs while it hides. `own`
   * names panes that ⌘E expands instead while they are in use, such as the
   * thread. Without it, ⌘E expands the focused pane. */
  expand?: { id: string; own?: readonly string[]; onHidden(): void };
}) {
  const [element, setElement] = useState<HTMLDivElement | null>(null);
  const box = useBox(element);
  const view = useSyncExternalStore(state.view.subscribe, state.view.get);
  const [drag] = useState(createDragStore);
  const chosen = view.focused && state.open.includes(view.focused) ? view.focused : null;
  const focusedId = chosen ?? state.open[0] ?? null;
  // In a small window, panes that do not fit leave from the left; the chosen
  // pane and the fixed one stay. When those do not fit either, one shows.
  const fixed = panes.find((pane) => pane.fixed)?.id ?? null;
  const shownTree = useMemo(
    () =>
      fit(
        state.root,
        box,
        PANE_GAP,
        [chosen, fixed].filter((id): id is string => !!id),
        chosen ?? fixed,
      ),
    [state.root, chosen, fixed, box],
  );
  const { panes: rects, gutters } = useMemo(
    () => layout(shownTree, box, PANE_GAP),
    [shownTree, box],
  );
  const zoomed = state.zoom;
  const shownIds = useMemo(() => (zoomed ? [zoomed] : leaves(shownTree)), [zoomed, shownTree]);
  useLayoutEffect(() => {
    state.shown.set(shownIds);
  }, [state.shown, shownIds]);
  const several = rects.size > 1;
  const rectsRef = useRef(rects);
  useLayoutEffect(() => {
    rectsRef.current = rects;
  }, [rects]);

  // Keys that act on the focused pane, from anywhere in the workspace.
  useEffect(() => {
    if (!element) return;
    const scope = element.closest("[data-pane-scope]") ?? element;
    const keydown = (event: Event) => {
      const key = event as KeyboardEvent;
      if (key.defaultPrevented || key.isComposing) return;
      if (!element.offsetParent) return;
      const mod = key.metaKey || key.ctrlKey;
      // Vim keeps Control in the editor on macOS (Control+E scrolls).
      const inEditor = (key.target as HTMLElement).closest?.(".cm-editor");
      if (inEditor && key.ctrlKey && !key.metaKey && /Mac/.test(navigator.platform)) return;
      const arrows: Record<string, Direction> = {
        ArrowLeft: "left",
        ArrowRight: "right",
        ArrowUp: "above",
        ArrowDown: "below",
      };
      const direction = arrows[key.key];
      const from = state.focused();
      // With Shift, the focused pane moves past its neighbor, as a swap of two.
      if (mod && key.altKey && key.shiftKey && direction && from && !state.zoom) {
        const next = neighbor(rectsRef.current, from, direction);
        if (!next) return;
        key.preventDefault();
        state.move(from, next, direction);
        return;
      }
      if (mod && key.altKey && !key.shiftKey && direction && from && !state.zoom) {
        const next = neighbor(rectsRef.current, from, direction);
        if (!next) return;
        key.preventDefault();
        state.focus(next);
        focusPane(element.querySelector(`[data-pane="${CSS.escape(next)}"]`));
      }
    };
    scope.addEventListener("keydown", keydown);
    return () => scope.removeEventListener("keydown", keydown);
  }, [element, state]);
  // ⌘E expands the review (`expand`), or the pane in use that `expand.own`
  // names, or else the focused pane, and restores the others, wherever the
  // focus is: in a pane, a text field, the editor, the title band, or the
  // sidebar. It goes to the workspace on screen, before the focused
  // element's own keys.
  const expandLatest = useRef(expand);
  useLayoutEffect(() => {
    expandLatest.current = expand;
  });
  useEffect(() => {
    if (!element) return;
    const keydown = (key: KeyboardEvent) => {
      if (key.isComposing || key.altKey || key.shiftKey) return;
      if (!(key.metaKey || key.ctrlKey) || key.key.toLowerCase() !== "e") return;
      // Vim keeps Control in the editor on macOS (Control+E scrolls).
      const target = key.target as HTMLElement | null;
      if (key.ctrlKey && !key.metaKey && /Mac/.test(navigator.platform)) return;
      // A dialog over the workspace keeps its keys; a hidden workspace has none.
      if (!element.offsetParent || target?.closest?.('[role="dialog"], [role="alertdialog"]'))
        return;
      const only = expandLatest.current;
      if (only && !state.open.includes(only.id)) {
        key.preventDefault();
        key.stopPropagation();
        only.onHidden();
        return;
      }
      if (state.open.length < 2) return;
      key.preventDefault();
      key.stopPropagation();
      // The pane in use: the one that holds the focus, else the one last
      // pointed at or focused.
      const holder = target?.closest?.("[data-pane]");
      const inUse =
        holder && element.contains(holder)
          ? holder.getAttribute("data-pane")
          : state.view.get().focused;
      const own = only && inUse && only.own?.includes(inUse) && state.open.includes(inUse);
      state.toggleZoom(state.zoom ?? (only ? (own ? inUse : only.id) : state.focused()));
    };
    window.addEventListener("keydown", keydown, true);
    return () => window.removeEventListener("keydown", keydown, true);
  }, [element, state]);

  const byId = new Map(panes.map((pane) => [pane.id, pane]));

  // A pane's header drags it onto a side of another pane, or onto its middle
  // to swap the two. Escape leaves it where it was. A press that does not move
  // stays a click, so a double-click still zooms.
  const startMove = (id: string, event: ReactPointerEvent<HTMLElement>) => {
    if (event.button !== 0 || !element) return;
    const handle = event.currentTarget;
    const pointerId = event.pointerId;
    const origin = { x: event.clientX, y: event.clientY };
    let started = false;
    let frame = 0;
    let done = false;
    const follow = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      if (!started && Math.hypot(pointer.clientX - origin.x, pointer.clientY - origin.y) < 4)
        return;
      if (!started) {
        try {
          handle.setPointerCapture(pointerId);
        } catch {
          /* A pointer that the browser does not track, as in a test, moves without capture. */
        }
        getSelection()?.removeAllRanges();
      }
      started = true;
      document.documentElement.dataset.paneMoving = "";
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const box = element.getBoundingClientRect();
        const x = pointer.clientX - box.left;
        const y = pointer.clientY - box.top;
        drag.set({ id, x, y, target: dropAt(rectsRef.current, id, x, y) });
      });
    };
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      cancelAnimationFrame(frame);
      window.removeEventListener("pointermove", follow, true);
      window.removeEventListener("pointerup", drop, true);
      window.removeEventListener("pointercancel", cancel, true);
      window.removeEventListener("keydown", escape, true);
      delete document.documentElement.dataset.paneMoving;
      const target = drag.get()?.target;
      drag.set(null);
      if (!commit || !target) return;
      if (target.side === "center") state.swap(id, target.id);
      else state.move(id, target.id, target.side);
    };
    const drop = () => finish(true);
    const cancel = () => finish(false);
    const escape = (key: KeyboardEvent) => {
      if (key.key !== "Escape" || !started) return;
      key.preventDefault();
      key.stopPropagation();
      finish(false);
    };
    window.addEventListener("pointermove", follow, true);
    window.addEventListener("pointerup", drop, true);
    window.addEventListener("pointercancel", cancel, true);
    window.addEventListener("keydown", escape, true);
  };
  const full: Rect = { x: 0, y: 0, width: box.width, height: box.height };
  return (
    <div
      ref={setElement}
      role="group"
      aria-label={label}
      data-pane-tree=""
      data-zoomed={zoomed ?? undefined}
      {...stylex.props(styles.tree)}
    >
      {panes.map((pane) => {
        const open = state.open.includes(pane.id);
        if (!open && !pane.preload && !state.mounted.has(pane.id)) return null;
        const rect = zoomed ? (zoomed === pane.id ? full : rects.get(pane.id)) : rects.get(pane.id);
        const behind = !!zoomed && zoomed !== pane.id && open;
        const shown = open && !!rect && box.width > 0;
        const focused = several && focusedId === pane.id && !zoomed;
        return (
          // The header's drag and double-click have keys of their own: ⌘⌥⇧ and
          // an arrow move the pane, and ⌘E zooms it.
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
          <section
            key={pane.id}
            aria-label={pane.ariaLabel}
            data-pane={pane.id}
            data-focused={focused || undefined}
            onAnimationEnd={(event) =>
              event.target === event.currentTarget && state.view.set({ entering: null })
            }
            hidden={!shown}
            inert={behind || undefined}
            tabIndex={-1}
            onPointerDownCapture={() => chosen !== pane.id && state.focus(pane.id)}
            onFocusCapture={() => chosen !== pane.id && state.focus(pane.id)}
            onPointerDown={(event) => {
              if (several && !zoomed && onHandle(event.target)) startMove(pane.id, event);
            }}
            onDoubleClick={(event) => {
              if (several && onHandle(event.target)) state.toggleZoom(pane.id);
            }}
            {...stylex.props(
              styles.pane,
              rect && styles.rect(rect.x, rect.y, rect.width, rect.height),
              !shown && styles.hidden,
              view.entering === pane.id && styles.entering,
              behind && styles.behind,
              zoomed === pane.id && styles.zoomed,
              focused && styles.paneFocused,
              several && !zoomed && !focused && styles.paneUnfocused,
            )}
          >
            {pane.render(
              <PaneControls
                label={pane.label}
                zoomed={zoomed === pane.id}
                several={several}
                onZoom={() => state.toggleZoom(pane.id)}
                {...(pane.hide && { hide: pane.hide })}
                {...(pane.restore && { restore: pane.restore })}
                onClose={
                  pane.onClose ? pane.onClose : pane.fixed ? undefined : () => state.close(pane.id)
                }
              />,
              shown && !behind && rect
                ? {
                    top: rect.y <= 0,
                    left: rect.x <= 0,
                    right: rect.x + rect.width >= box.width - 0.5,
                    x: rect.x,
                    treeWidth: box.width,
                  }
                : null,
            )}
          </section>
        );
      })}
      <DropOverlay drag={drag} rects={rects} byId={byId} width={box.width} />
      {!zoomed &&
        gutters.map((gutter) => (
          <PaneGutter
            key={`${gutter.path.join(".")}:${gutter.index}`}
            gutter={gutter}
            state={state}
            byId={byId}
          />
        ))}
    </div>
  );
}

/** While a pane moves: a veil on its place, the zone it would fill, and its name
 * at the pointer. Only this renders as the pointer moves. */
function DropOverlay({
  drag,
  rects,
  byId,
  width,
}: {
  drag: DragStore;
  rects: ReadonlyMap<string, Rect>;
  byId: Map<string, PaneSpec>;
  /** The tree's width: near its end, the name sits before the pointer. */
  width: number;
}) {
  const value = useSyncExternalStore(drag.subscribe, drag.get);
  if (!value) return null;
  const from = rects.get(value.id);
  const target = value.target && rects.get(value.target.id);
  const filled = target && value.target && zone(target, value.target.side);
  const pane = byId.get(value.id);
  return (
    <>
      {from && (
        <div
          aria-hidden="true"
          {...stylex.props(styles.veil, styles.rect(from.x, from.y, from.width, from.height))}
        />
      )}
      {filled && (
        <div
          aria-hidden="true"
          {...stylex.props(
            styles.drop,
            styles.rect(filled.x, filled.y, filled.width, filled.height),
          )}
        />
      )}
      {pane && (
        <div
          aria-hidden="true"
          {...stylex.props(styles.ghost, styles.at(value.x, value.y, value.x > width - 260))}
        >
          <Icon name={pane.icon} size={13} />
          {pane.label}
          {value.target?.side === "center" && (
            <span {...stylex.props(styles.ghostHint)}>
              swap with {byId.get(value.target.id)?.label.toLowerCase()}
            </span>
          )}
        </div>
      )}
    </>
  );
}

/** The panes on each side of a gutter, for its name. */
function sideLabels(state: PaneTreeState, gutter: Gutter, byId: Map<string, PaneSpec>) {
  let node: PaneNode | null = state.root;
  for (const index of gutter.path) node = node && isSplit(node) ? node.children[index]! : null;
  if (!node || !isSplit(node)) return "panes";
  const name = (child: PaneNode | undefined) =>
    leaves(child ?? null)
      .map((id) => byId.get(id)?.label ?? id)
      .join(" and ");
  return `${name(node.children[gutter.index])} and ${name(node.children[gutter.index + 1])}`;
}

function PaneGutter({
  gutter,
  state,
  byId,
}: {
  gutter: Gutter;
  state: PaneTreeState;
  byId: Map<string, PaneSpec>;
}) {
  const drag = useRef<{ start: number; root: PaneNode; frame: number } | null>(null);
  const row = gutter.axis === "row";
  const { rect } = gutter;
  const size = (node: PaneNode | null) => {
    let split: PaneNode | null = node;
    for (const index of gutter.path)
      split = split && isSplit(split) ? split.children[index]! : null;
    return split && isSplit(split) ? split.sizes : [];
  };
  const sizes = size(state.root);
  const share = Math.round((sizes[gutter.index] ?? 0) * 100);
  return (
    <div
      role="separator"
      aria-label={`Resize ${sideLabels(state, gutter, byId)}`}
      aria-orientation={row ? "vertical" : "horizontal"}
      aria-valuenow={share}
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      data-pane-gutter=""
      {...stylex.props(
        styles.gutter,
        styles.rect(rect.x, rect.y, rect.width, rect.height),
        row ? styles.gutterRow : styles.gutterColumn,
        stylex.defaultMarker(),
      )}
      onPointerDown={(event) => {
        if (event.button !== 0 || !state.root) return;
        event.preventDefault();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { start: row ? event.clientX : event.clientY, root: state.root, frame: 0 };
        document.documentElement.dataset.paneResizing = row ? "row" : "column";
      }}
      onPointerMove={(event) => {
        const active = drag.current;
        if (!active || !event.currentTarget.hasPointerCapture(event.pointerId)) return;
        const delta = (row ? event.clientX : event.clientY) - active.start;
        cancelAnimationFrame(active.frame);
        // One layout per frame; each step starts from the tree at the press.
        active.frame = requestAnimationFrame(() =>
          state.setSizes(
            gutter.path,
            size(
              resizeTree(active.root, gutter.path, gutter.index, delta, gutter.length, PANE_GAP),
            ),
          ),
        );
      }}
      onPointerUp={() => {
        drag.current = null;
        delete document.documentElement.dataset.paneResizing;
      }}
      onLostPointerCapture={() => {
        drag.current = null;
        delete document.documentElement.dataset.paneResizing;
      }}
      onDoubleClick={() =>
        state.setSizes(
          gutter.path,
          sizes.map(() => 1),
        )
      }
      onKeyDown={(event) => {
        const back = row ? "ArrowLeft" : "ArrowUp";
        const forward = row ? "ArrowRight" : "ArrowDown";
        if (event.key === back || event.key === forward) {
          event.preventDefault();
          const step = (event.shiftKey ? 4 : 1) * KEYBOARD_STEP;
          state.resize(gutter.path, gutter.index, event.key === back ? -step : step, gutter.length);
        } else if (event.key === "Enter") {
          event.preventDefault();
          state.setSizes(
            gutter.path,
            sizes.map(() => 1),
          );
        }
      }}
    >
      <span {...stylex.props(resizeLine.line, row ? resizeLine.row : resizeLine.column)} />
      <span
        aria-hidden="true"
        {...stylex.props(styles.grip, row ? styles.gripRow : styles.gripColumn)}
      />
    </div>
  );
}

const enter = stylex.keyframes({
  from: { opacity: 0, transform: "scale(0.985)" },
  to: { opacity: 1, transform: "scale(1)" },
});
const reduced = "@media (prefers-reduced-motion: reduce)";

const styles = stylex.create({
  tree: {
    position: "relative",
    flexGrow: 1,
    flexShrink: 1,
    minWidth: 0,
    minHeight: 0,
    // A drag never selects text or lets a pane take the pointer.
    userSelect: { default: null, ":is(html[data-pane-resizing] *)": "none" },
  },
  pane: {
    position: "absolute",
    boxSizing: "border-box",
    display: "flex",
    flexDirection: "column",
    overflow: "hidden",
    backgroundColor: tokens.canvas,
    outline: "none",
    contain: "strict",
    pointerEvents: { default: null, ":is(html[data-pane-resizing] *)": "none" },
    transitionProperty: { default: "opacity", [reduced]: "none" },
    transitionDuration: "150ms",
    transitionTimingFunction: tokens.easeOut,
  },
  paneFocused: {
    "::after": {
      content: '""',
      position: "absolute",
      top: 0,
      insetInline: 0,
      height: 1.5,
      backgroundColor: tokens.accentLine,
      pointerEvents: "none",
      zIndex: 5,
    },
  },
  paneUnfocused: {
    opacity: { default: 0.9, ":hover": 1 },
  },
  rect: (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
  }),
  hidden: { display: "none" },
  veil: {
    position: "absolute",
    zIndex: 3,
    backgroundColor: `color-mix(in srgb, ${tokens.panel} 55%, transparent)`,
    pointerEvents: "none",
  },
  drop: {
    position: "absolute",
    zIndex: 4,
    backgroundColor: `color-mix(in srgb, ${tokens.accent} 12%, transparent)`,
    boxShadow: `inset 0 0 0 1.5px ${tokens.accentLine}`,
    pointerEvents: "none",
    transitionProperty: { default: "left, top, width, height", [reduced]: "none" },
    transitionDuration: "140ms",
    transitionTimingFunction: tokens.easeOut,
  },
  ghost: {
    position: "absolute",
    zIndex: 5,
    left: 0,
    top: 0,
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    height: 26,
    paddingInline: 10,
    borderRadius: 999,
    backgroundColor: tokens.raised,
    boxShadow: `0 0 0 1px ${tokens.lineStrong}, ${tokens.shadow}`,
    color: tokens.text,
    fontFamily: tokens.ui,
    fontSize: 12,
    fontWeight: 500,
    whiteSpace: "nowrap",
    pointerEvents: "none",
  },
  at: (x: number, y: number, before: boolean) => ({
    transform: before
      ? `translate(calc(${x - 14}px - 100%), ${y + 12}px)`
      : `translate(${x + 14}px, ${y + 12}px)`,
  }),
  ghostHint: { color: tokens.faint, fontWeight: 400 },
  entering: {
    animationName: { default: enter, [reduced]: "none" },
    animationDuration: "180ms",
    animationTimingFunction: tokens.easeOut,
  },
  // Zoom keeps the other panes laid out, so they keep their scroll.
  behind: { visibility: "hidden" },
  zoomed: { zIndex: 1 },
  // The line between two panes.
  gutter: {
    position: "absolute",
    zIndex: 2,
    display: "flex",
    backgroundColor: tokens.line,
    alignItems: "center",
    justifyContent: "center",
    outline: "none",
    touchAction: "none",
    // The hit area reaches past the gap into the panes' edges.
    "::before": { content: "''", position: "absolute", inset: -3 },
  },
  gutterRow: { cursor: "col-resize" },
  gutterColumn: { cursor: "row-resize" },
  grip: {
    position: "absolute",
    borderRadius: 999,
    backgroundColor: tokens.lineStrong,
    pointerEvents: "none",
    opacity: {
      default: 0,
      [stylex.when.ancestor(":hover")]: 1,
      [stylex.when.ancestor(":focus-visible")]: 1,
    },
    transform: {
      default: "scale(0.85)",
      [stylex.when.ancestor(":hover")]: "scale(1)",
      [stylex.when.ancestor(":focus-visible")]: "scale(1)",
    },
    transitionProperty: { default: "opacity, transform, background-color", [reduced]: "none" },
    transitionDuration: "140ms",
    transitionTimingFunction: tokens.easeOut,
  },
  gripRow: { width: 4, height: 28 },
  gripColumn: { width: 28, height: 4 },
  header: {
    display: "flex",
    alignItems: "center",
    gap: 8,
    height: tokens.bar,
    flexShrink: 0,
    boxSizing: "border-box",
    paddingInlineStart: 14,
    paddingInlineEnd: 6,
    color: tokens.muted,
    boxShadow: `inset 0 -1px 0 ${tokens.line}`,
    fontFamily: tokens.ui,
  },
  title: { flexShrink: 0, color: tokens.text, fontSize: 12.5, fontWeight: 500 },
  detail: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.faint,
    fontSize: 12,
  },
  grow: { flex: "1" },
});
