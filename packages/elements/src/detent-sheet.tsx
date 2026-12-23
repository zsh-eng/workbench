import { useTabletSheets } from "./size-class";
import {
  SPRINGS,
  settleTime,
  springCurve,
  springDisplacement,
  type Spring,
} from "./spring";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import "./detent-sheet.css";

export type DetentSheetSnapPoint = number | string;

const join = (...names: (string | false | undefined)[]) =>
  names.filter(Boolean).join(" ");

/**
 * UIKit's thrown release spring, measured from `UISheetPresentationController`
 * on the iOS 27 simulator (packages/elements/docs/MOTION.md): carries the
 * finger's velocity with subtle 4–7 pt give.
 */
const UIKIT_THROW_SPRING: Spring = { response: 0.35, dampingRatio: 0.8 };
const THROW_VELOCITY_PX_S = 600;
const DISMISS_VELOCITY_PX_S = 900;
const PEEK_SHARE = 0.12;
const TEXT_FIELD_SELECTOR =
  "input:not([type=button],[type=checkbox],[type=radio],[type=range],[type=submit],[type=reset],[type=file],[type=color]), textarea, [contenteditable]:not([contenteditable=false])";
const SLIDER_SELECTOR =
  'input[type="range"], [role="slider"], [data-slot="slider"]';
const SCROLLER_SELECTOR =
  '[data-detent-scroll], [data-slot="scroll-area-viewport"]';
const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isTextField(element: Element | null): element is HTMLElement {
  return element instanceof HTMLElement && element.matches(TEXT_FIELD_SELECTOR);
}

function reduceMotion(): boolean {
  return matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** UIKit damped rubber-band formula for upward over-drag on short menus. */
function rubberBand(offset: number, dimension: number): number {
  const c = 0.55;
  return (offset * dimension * c) / (dimension + c * offset);
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

function findTouch(
  touches: TouchList,
  identifier: number | null,
): Touch | null {
  if (identifier === null) return null;
  for (let i = 0; i < touches.length; i++) {
    const touch = touches[i];
    if (touch && touch.identifier === identifier) return touch;
  }
  return null;
}

/**
 * Resolves a DetentSheet snap point (`220`, `"55%"`, `"min(55dvh, 100%)"`,
 * `"55dvh"`) into visible sheet height in CSS pixels.
 */
function parseSnapHeight(
  snap: DetentSheetSnapPoint,
  panelHeight: number,
  viewportHeight: number,
): number {
  if (typeof snap === "number") return clamp(snap, 0, panelHeight);
  const trimmed = snap.trim();
  const minMatch = trimmed.match(/^min\((.+),(.+)\)$/i);
  if (minMatch) {
    const a = parseSnapHeight(minMatch[1]!, panelHeight, viewportHeight);
    const b = parseSnapHeight(minMatch[2]!, panelHeight, viewportHeight);
    return Math.min(a, b);
  }
  const dvhMatch = trimmed.match(/^([0-9.]+)\s*(?:dvh|svh|vh)$/i);
  if (dvhMatch) {
    return clamp(
      Math.round(viewportHeight * (parseFloat(dvhMatch[1]!) / 100)),
      0,
      panelHeight,
    );
  }
  const pctMatch = trimmed.match(/^([0-9.]+)\s*%$/);
  if (pctMatch) {
    return clamp(
      Math.round(panelHeight * (parseFloat(pctMatch[1]!) / 100)),
      0,
      panelHeight,
    );
  }
  const pxMatch = trimmed.match(/^([0-9.]+)\s*px$/i);
  if (pxMatch) {
    return clamp(Math.round(parseFloat(pxMatch[1]!)), 0, panelHeight);
  }
  return Math.min(panelHeight, Math.round(viewportHeight * 0.55));
}

function findVerticalScroller(
  target: Element | null,
  panel: HTMLElement,
): HTMLElement | null {
  const inner = target?.closest<HTMLElement>(SCROLLER_SELECTOR);
  if (inner && panel.contains(inner)) {
    return inner.scrollHeight > inner.clientHeight + 1 ? inner : null;
  }
  const body = panel.querySelector<HTMLElement>("[data-detent-body]");
  if (
    body &&
    target &&
    body.contains(target) &&
    body.scrollHeight > body.clientHeight + 1
  ) {
    return body;
  }
  return null;
}

/**
 * Measures the bare sheet bar's height into `--sheet-bar-space` on its shell.
 * React 19 calls the returned cleanup. React 18 calls the ref with null
 * instead, so each call also lets go of bars that have left the page.
 */
const bareBars = new Map<HTMLElement, ResizeObserver>();
function measureBareBar(node: HTMLDivElement | null) {
  for (const [bar, observer] of bareBars)
    if (!bar.isConnected) {
      observer.disconnect();
      bareBars.delete(bar);
    }
  const shell = node?.parentElement;
  if (!node || !shell) return;
  const measure = () =>
    shell.style.setProperty("--sheet-bar-space", `${node.offsetHeight}px`);
  measure();
  const observer = new ResizeObserver(measure);
  observer.observe(node);
  bareBars.set(node, observer);
  return () => {
    observer.disconnect();
    bareBars.delete(node);
  };
}

interface RecedeAnim {
  fromProgress: number;
  fromDim: number;
  duration: number;
  easing: string;
}

interface StackEntry {
  id: string;
  closing: boolean;
  setRecede: (progress: number, dim: number, anim?: RecedeAnim) => void;
  setStackState: (isBase: boolean, isTopActive: boolean) => void;
  element: () => HTMLElement | null;
}

/** Live stack of mounted DetentSheets so upper sheets coordinate stacking,
 * z-ordering, base backdrop dimming, and modal inertness. */
const sheetStack: StackEntry[] = [];

function activeLowerFor(upperId: string): StackEntry | null {
  const upperIndex = sheetStack.findIndex((entry) => entry.id === upperId);
  if (upperIndex <= 0) return null;
  for (let i = upperIndex - 1; i >= 0; i--) {
    const candidate = sheetStack[i];
    if (candidate && !candidate.closing) return candidate;
  }
  return null;
}

function hasOtherActiveOwnerAbove(
  lowerId: string,
  excludingId: string,
): boolean {
  const lowerIndex = sheetStack.findIndex((entry) => entry.id === lowerId);
  if (lowerIndex < 0) return false;
  for (let i = lowerIndex + 1; i < sheetStack.length; i++) {
    const candidate = sheetStack[i];
    if (candidate && !candidate.closing && candidate.id !== excludingId) {
      return true;
    }
  }
  return false;
}

function notifyLowerSheets(
  upperId: string,
  progress: number,
  dim: number,
  anim?: RecedeAnim,
) {
  const lower = activeLowerFor(upperId);
  if (!lower) return;
  if (hasOtherActiveOwnerAbove(lower.id, upperId)) return;
  lower.setRecede(progress, dim, anim);
}

/** Recomputes base-sheet status, page order, and inertness across all mounted
 * sheets and `#root` whenever a sheet opens, starts closing, or unmounts. */
function syncStackRoles() {
  const activeEntries = sheetStack.filter((entry) => !entry.closing);
  const firstActiveId = activeEntries[0]?.id ?? null;
  const topActiveId = activeEntries[activeEntries.length - 1]?.id ?? null;

  // Every sheet shares one z-index, and the page's order stacks them: a menu
  // or toast opened from the top sheet portals after it and so sits above it.
  // A sheet that reopens while closing goes back on top of the page too.
  let previous: HTMLElement | null = null;
  for (const entry of sheetStack) {
    const isBase = !entry.closing && entry.id === firstActiveId;
    const isTopActive = !entry.closing && entry.id === topActiveId;
    entry.setStackState(isBase, isTopActive);
    const element = entry.element();
    if (!element) continue;
    if (
      previous &&
      previous.compareDocumentPosition(element) &
        Node.DOCUMENT_POSITION_PRECEDING
    )
      document.body.appendChild(element);
    previous = element;
  }

  // Mark the app root inert while any modal sheet is active, keeping portaled
  // popups, menus, and toasts in `document.body` interactive.
  const appRoot = document.getElementById("root") as
    | (HTMLElement & { inert: boolean })
    | null;
  if (appRoot) appRoot.inert = activeEntries.length > 0;
}

function moveEntryToTop(entry: StackEntry) {
  const index = sheetStack.indexOf(entry);
  if (index >= 0 && index !== sheetStack.length - 1) {
    sheetStack.splice(index, 1);
    sheetStack.push(entry);
  }
}

/** Where a bare sheet's page puts its controls: nodes in the sheet's bar. */
interface SheetBarSlots {
  row: HTMLElement;
  below: HTMLElement;
}

const SheetBarContext = createContext<SheetBarSlots | null>(null);

/**
 * A bare sheet's own controls, such as a field and a menu, in the row beside
 * Back at the sheet's top, and `below` it a row the sheet's width, as iOS
 * pins scope buttons under a search field. Outside a bare sheet it renders
 * nothing. They mount with the page, so a field there can take focus as the
 * sheet opens.
 */
export function SheetBar({
  below,
  children,
}: {
  below?: ReactNode;
  children: ReactNode;
}) {
  const slots = useContext(SheetBarContext);
  if (!slots) return null;
  return (
    <>
      {createPortal(children, slots.row)}
      {below && createPortal(below, slots.below)}
    </>
  );
}

export interface DetentSheetActions {
  /** Moves the sheet to full height or to a detent index (0 = smallest). */
  snapTo: (target: "full" | number) => void;
  close: () => void;
}

const DetentSheetContext = createContext<DetentSheetActions | null>(null);

export function useDetentSheetActions(): DetentSheetActions | null {
  return useContext(DetentSheetContext);
}

export interface DetentSheetProps {
  isOpen: boolean;
  onOpenChange: (isOpen: boolean) => void;
  title: string;
  /** A tray holds one short task at the bottom, even in a tablet window.
   * Its title bar offers Close at the root and Back for a child step. */
  presentation?: "sheet" | "tray";
  /**
   * Visible heights where the sheet rests, smallest first: pixels, or a
   * percentage of the sheet or viewport. The sheet opens at the first and can
   * always be dragged to its full height. Omit them for a sheet that fits its
   * content.
   *
   * The phone keyboard would cover a lower detent, so a sheet with detents
   * opens at full height when its page names a field to focus
   * (`data-sheet-autofocus`), rises to full height when a field takes focus,
   * returns to its detent when the field lets go, and puts the keyboard away
   * when dragged lower.
   */
  snapPoints?: DetentSheetSnapPoint[];
  /** "content" fits the content; "tall" takes the screen below the inset. */
  height?: "content" | "tall";
  /** Accepted for callers that signal dynamic content height. */
  fit?: boolean;
  /** Opens over another sheet: the lower sheet steps back and stays. */
  stacked?: boolean;
  /** Shows a back button that closes this sheet. */
  onBack?: () => void;
  backLabel?: string;
  /** Dims the page under the sheet. Detent sheets dim only at full height. */
  dim?: boolean;
  /**
   * The content heads the sheet itself, as Reader tools' book does: the
   * title names the sheet for a screen reader alone.
   */
  titleHidden?: boolean;
  /**
   * No title row, as Apple's sheets have none: the title names the sheet for
   * a screen reader alone. Back floats beside the handle, and the content
   * scrolls under them, fading out. A page can put its own controls in the
   * row beside Back with `SheetBar`, as Apple Maps puts its search field,
   * and a row under them, as iOS pins scope buttons.
   */
  bare?: boolean;
  /** Classes for the title, in the app's own type. */
  titleClassName?: string;
  children: ReactNode;
}

interface SheetGeometry {
  panelHeight: number;
  fullY: number;
  /** Highest non-full rest offset (first/smallest snap point). */
  mediumY: number;
  /** Sorted ascending rest Y positions, always beginning with `0` (full). */
  restYs: number[];
  /** Partial detents ordered smallest visible height first (largest Y first). */
  detentYs: number[];
  closedY: number;
}

interface ActiveAnim {
  waapi: Animation[];
  spring: Spring;
  fromY: number;
  toY: number;
  velocityNorm: number;
  seconds: number;
  start: number;
  closing: boolean;
}

/**
 * A compositor-driven bottom sheet, after iOS's (Reader, Spaced and Arctic):
 * - Runs open, close, detent changes, and finger releases on GPU transforms via
 *   WAAPI `linear()` curves sampled at 120 Hz.
 * - Matches UIKit's measured release physics: critical `0.344 s` on slow
 *   releases, underdamped `0.35 s / 0.80` carrying finger velocity on throws.
 * - Supports continuous single-gesture drag-up -> list scroll -> drag-down
 *   without lifting the finger, while keeping native scrolling when scrolled.
 * - On an iPad (`useTabletSheets`), takes UIKit's form layout: centred without
 *   detents, or docked at the bottom edge at form width (580 px) with them.
 * - Direction-locked touch recognition so horizontal gestures and sliders never
 *   freeze or cancel a settling sheet.
 * - Two-stage UIKit stacking: lower sheet stays still and dims 12% while upper
 *   is at medium, then smoothly scales to 0.92 as upper rises to full height.
 */
export function DetentSheet({
  isOpen,
  onOpenChange,
  title,
  presentation = "sheet",
  snapPoints,
  height = "content",
  stacked = false,
  onBack,
  backLabel = "Back",
  dim = true,
  titleHidden = false,
  bare = false,
  titleClassName,
  children,
}: DetentSheetProps) {
  const id = useId();
  const hasDetents = Boolean(snapPoints?.length);
  const form = useTabletSheets();
  const tray = presentation === "tray";
  const isCenteredForm = form && !hasDetents && !tray;
  const [mounted, setMounted] = useState(isOpen);
  if (isOpen && !mounted) setMounted(true);

  const rootRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const recedeRef = useRef<HTMLDivElement>(null);
  const backdropRef = useRef<HTMLDivElement>(null);
  const dimRef = useRef<HTMLDivElement>(null);
  const lvhProbeRef = useRef<HTMLDivElement>(null);

  // The bar's slot exists before the page renders into it, and joins the
  // bar when the bar mounts: before the page's own layout effects run.
  const [barSlots] = useState<SheetBarSlots>(() => {
    const row = document.createElement("div");
    row.className = "detent-sheet-bar-slot";
    const below = document.createElement("div");
    below.className = "detent-sheet-bar-below";
    return { row, below };
  });

  // Keep latest prop values in one ref updated in the first layout effect so
  // open/close effects never re-run on inline array/function re-renders.
  const propsRef = useRef({
    isOpen,
    onOpenChange,
    snapPoints,
    height,
    stacked,
    dim,
    hasDetents,
    form,
    isCenteredForm,
  });
  useLayoutEffect(() => {
    propsRef.current = {
      isOpen,
      onOpenChange,
      snapPoints,
      height,
      stacked,
      dim,
      hasDetents,
      form,
      isCenteredForm,
    };
  });

  const geometryRef = useRef<SheetGeometry>({
    panelHeight: 0,
    fullY: 0,
    mediumY: 0,
    restYs: [0],
    detentYs: [],
    closedY: 440,
  });
  const isBaseSheetRef = useRef(true);
  const stackEntryRef = useRef<StackEntry | null>(null);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const currentY = useRef(0);
  const currentFloat = useRef(1);
  const currentBackdrop = useRef(0);
  const lowerProgressRef = useRef(0);
  const lowerDimRef = useRef(0);
  /** Tracks which rest target we are at/heading to across viewport resizes. */
  const restTargetRef = useRef<"full" | number>(hasDetents ? 0 : "full");
  const activeAnim = useRef<ActiveAnim | null>(null);
  const heightAnimRef = useRef<Animation | null>(null);
  const lowerAnimRef = useRef<Animation[]>([]);
  const momentumFrame = useRef(0);
  const closingRef = useRef(false);
  const isDraggingRef = useRef(false);
  const raisedFromRef = useRef<number | null>(null);

  // React 19 calls the cleanup; React 18 calls the ref with null instead.
  const attachBarSlots = useCallback(
    (controls: HTMLDivElement | null) => {
      if (!controls) {
        barSlots.row.remove();
        barSlots.below.remove();
        return;
      }
      controls.appendChild(barSlots.row);
      controls.insertAdjacentElement("afterend", barSlots.below);
      return () => {
        barSlots.row.remove();
        barSlots.below.remove();
      };
    },
    [barSlots],
  );

  /** Current live Y, accounting for any in-flight WAAPI spring animation. */
  const liveY = useCallback((): number => {
    const anim = activeAnim.current;
    if (!anim) return currentY.current;
    const t = Math.min((performance.now() - anim.start) / 1000, anim.seconds);
    if (t >= anim.seconds) return anim.toY;
    const distance = anim.toY - anim.fromY;
    return (
      anim.toY -
      distance * springDisplacement(anim.spring, t, anim.velocityNorm)
    );
  }, []);

  /** Re-measures geometry off the drag hot path (mount, panel resize, touchstart). */
  const measureGeometry = useCallback((): SheetGeometry => {
    const panel = panelRef.current;
    const viewportHeight = window.innerHeight;
    const largeHeight = Math.max(
      viewportHeight,
      lvhProbeRef.current?.offsetHeight ?? viewportHeight,
    );
    const toolbarGap = Math.max(0, largeHeight - viewportHeight);
    const {
      hasDetents: detentsEnabled,
      height: sheetHeight,
      snapPoints: points,
      isCenteredForm: centered,
    } = propsRef.current;
    const tall = sheetHeight === "tall";
    const panelHeight =
      panel?.offsetHeight ||
      Math.round(viewportHeight * (tall || detentsEnabled ? 0.85 : 0.4));
    // Travel only the visible sheet height plus any Safari toolbar overhang so
    // short menus start and end at the screen edge on UIKit's curve. Centred
    // form sheets travel down past the bottom of the screen.
    const centeredOffset = centered
      ? Math.max(0, Math.round((viewportHeight - panelHeight) / 2))
      : 0;
    const closedY = panelHeight + centeredOffset + toolbarGap + 24;

    const restSet = new Set<number>([0]);
    const detentYs: number[] = [];
    if (points?.length && !centered) {
      for (const point of points) {
        const visible = parseSnapHeight(point, panelHeight, viewportHeight);
        // Snap heights measure from the screen's bottom edge. A sheet with
        // detents runs to that edge (data-clipped), and the stage's clip
        // draws a docked form sheet's 20 px lift, so the lift is not counted.
        const y = Math.max(0, panelHeight - Math.max(0, visible));
        if (y > 1) {
          restSet.add(y);
          detentYs.push(y);
        }
      }
    }

    const restYs = [...restSet].sort((a, b) => a - b);
    const uniqueDetentYs = [...new Set(detentYs)].sort((a, b) => b - a);
    const mediumY = restYs[restYs.length - 1] ?? 0;
    const next: SheetGeometry = {
      panelHeight,
      fullY: 0,
      mediumY,
      restYs,
      detentYs: uniqueDetentYs,
      closedY,
    };
    geometryRef.current = next;
    // Tall or detent-clipped sheets extend their surface below the stage clip
    // and let the stage draw the floating bottom corners.
    panel?.toggleAttribute("data-clipped", !centered && (tall || mediumY > 1));
    return next;
  }, []);

  /** Computes the readout detent label for Sheet Lab and E2E checks. */
  const detentLabelForY = useCallback((y: number, moving: boolean): string => {
    if (moving) return "moving";
    const { closedY, detentYs } = geometryRef.current;
    if (y >= closedY - 2) return "closed";
    if (Math.abs(y) <= 2) return "full";
    const detentIndex = detentYs.findIndex((pos) => Math.abs(pos - y) <= 2);
    if (detentIndex >= 0) return `detent ${detentIndex + 1}`;
    return "between";
  }, []);

  /** Compute floating shape (1 = inset floating, 0 = edge-to-edge), backdrop
   * opacity, and lower-sheet stacking state from cached geometry (zero layout reads). */
  const visualStateForY = useCallback(
    (y: number) => {
      const { mediumY, closedY, restYs } = geometryRef.current;
      const {
        dim: showDimProp,
        hasDetents: detentsEnabled,
        form: formLayout,
      } = propsRef.current;
      const showPageDim = showDimProp && isBaseSheetRef.current;
      const shouldDriveLower = Boolean(activeLowerFor(id));

      if (!detentsEnabled) {
        const openProgress = clamp(1 - y / Math.max(1, closedY), 0, 1);
        return {
          float: 1,
          backdrop: showPageDim ? openProgress : 0,
          lowerRecede: shouldDriveLower ? openProgress : 0,
          lowerDim: shouldDriveLower ? openProgress : 0,
        };
      }

      // A detent sheet whose current content is shorter than its medium detent
      // (e.g., empty/filtered Notebook): stays floating and dims a lower sheet
      // without shrinking it.
      if (mediumY <= 1) {
        const openProgress = clamp(1 - y / Math.max(1, closedY), 0, 1);
        return {
          float: 1,
          backdrop: 0,
          lowerRecede: 0,
          lowerDim: shouldDriveLower ? openProgress : 0,
        };
      }

      // Highest non-full detent (usually mediumY); sheet attaches & dims above it.
      const topPartialY = restYs[1] ?? mediumY;
      const attach = clamp(1 - y / Math.max(1, topPartialY), 0, 1);
      // On an iPad form layout, sheets always float (inset 20 px at every height).
      const float = formLayout ? 1 : 1 - attach;
      const backdrop = showPageDim ? attach : 0;
      // Two-stage UIKit stacking: medium dims lower sheet (0->1 by mediumY),
      // full height scales/recedes lower sheet (0->1 above topPartialY).
      const enterProgress =
        closedY > mediumY
          ? clamp((closedY - y) / (closedY - mediumY), 0, 1)
          : 1;
      return {
        float,
        backdrop,
        lowerRecede: shouldDriveLower ? attach : 0,
        lowerDim: shouldDriveLower ? enterProgress : 0,
      };
    },
    [id],
  );

  const syncVisualAttributes = useCallback(
    (y: number, float: number, moving: boolean) => {
      const root = rootRef.current;
      if (!root) return;
      const formLayout = propsRef.current.form;
      const inset = formLayout ? 20 : 8;
      const corner = formLayout ? 38 : (47.33 - 8) * float;
      const shape =
        float >= 0.99 ? "float" : float <= 0.01 ? "attached" : "attach";
      root.style.setProperty("--detent-sheet-float", String(float));
      root.style.setProperty("--detent-sheet-inset", `${inset}px`);
      root.style.setProperty("--detent-sheet-corner", `${corner.toFixed(2)}px`);
      root.dataset.sheetShape = shape;
      root.dataset.detent = detentLabelForY(y, moving);
      root.toggleAttribute("data-sheet-full", y <= 0.5);
    },
    [detentLabelForY],
  );

  const applyImmediate = useCallback(
    (y: number) => {
      const panel = panelRef.current;
      const stage = stageRef.current;
      const backdrop = backdropRef.current;
      const state = visualStateForY(y);
      currentY.current = y;
      currentFloat.current = state.float;
      currentBackdrop.current = state.backdrop;
      lowerProgressRef.current = state.lowerRecede;
      lowerDimRef.current = state.lowerDim;
      if (panel) panel.style.transform = `translate3d(0, ${y}px, 0)`;
      if (stage) stage.style.setProperty("--ns-float", String(state.float));
      if (backdrop) backdrop.style.opacity = String(state.backdrop);
      syncVisualAttributes(y, state.float, false);
      notifyLowerSheets(id, state.lowerRecede, state.lowerDim);
    },
    [id, syncVisualAttributes, visualStateForY],
  );

  /** Cancels running WAAPI animations and commits exact mid-flight visual state. */
  const cancelRunningAnimations = useCallback(() => {
    cancelAnimationFrame(momentumFrame.current);
    heightAnimRef.current?.cancel();
    heightAnimRef.current = null;
    const anim = activeAnim.current;
    if (!anim) return { y: currentY.current, vy: 0 };
    const t = Math.min((performance.now() - anim.start) / 1000, anim.seconds);
    const distance = anim.toY - anim.fromY;
    const at = (s: number) =>
      anim.toY -
      distance * springDisplacement(anim.spring, s, anim.velocityNorm);
    const y = t >= anim.seconds ? anim.toY : at(t);
    const vy = t >= anim.seconds ? 0 : (at(t + 0.004) - at(t)) / 0.004;
    for (const wa of anim.waapi) wa.cancel();
    activeAnim.current = null;
    rootRef.current?.removeAttribute("data-sheet-spring");
    rootRef.current?.removeAttribute("data-entering");
    applyImmediate(y);
    return { y, vy };
  }, [applyImmediate]);

  const recordRestTarget = useCallback((toY: number) => {
    const { detentYs } = geometryRef.current;
    if (toY <= 1) {
      restTargetRef.current = "full";
      return;
    }
    const index = detentYs.findIndex((pos) => Math.abs(pos - toY) <= 2);
    if (index >= 0) restTargetRef.current = index;
  }, []);

  /** In full view a sheet with detents keeps its height when its content
   * shrinks, as UIKit's detents do: a removed note leaves room at the bottom
   * instead of dropping the top. Content that grows still lifts it. At a
   * partial detent it fits its content again, and its top holds whatever
   * its height (data-clipped). */
  const holdHeightAt = useCallback(
    (restY: number) => {
      const panel = panelRef.current;
      if (!panel || !propsRef.current.hasDetents) return;
      if (restY <= 1) {
        panel.style.minHeight = `min(${panel.offsetHeight}px, var(--ns-full))`;
        return;
      }
      if (!panel.style.minHeight) return;
      panel.style.minHeight = "";
      const next = measureGeometry();
      const target = restTargetRef.current;
      applyImmediate(
        target === "full" ? 0 : (next.detentYs[target] ?? next.mediumY),
      );
    },
    [applyImmediate, measureGeometry],
  );

  const animateTo = useCallback(
    (
      toY: number,
      {
        moveSpring = SPRINGS.sheet,
        velocityPxS = 0,
        closing = false,
        entering = false,
        onComplete,
      }: {
        moveSpring?: Spring;
        velocityPxS?: number;
        closing?: boolean;
        entering?: boolean;
        onComplete?: () => void;
      } = {},
    ) => {
      const { y: fromY, vy: runningVy } = cancelRunningAnimations();
      const startVelocity = velocityPxS || runningVy;
      const target = visualStateForY(toY);
      const fromFloat = currentFloat.current;
      const fromBackdrop = currentBackdrop.current;
      const fromLowerRecede = lowerProgressRef.current;
      const fromLowerDim = lowerDimRef.current;
      const distance = toY - fromY;

      closingRef.current = closing;
      if (!closing) recordRestTarget(toY);
      if (stackEntryRef.current) stackEntryRef.current.closing = closing;
      rootRef.current?.toggleAttribute("data-closing", closing);

      if (reduceMotion() || Math.abs(distance) < 0.5) {
        rootRef.current?.removeAttribute("data-entering");
        rootRef.current?.removeAttribute("data-sheet-spring");
        applyImmediate(toY);
        if (!closing) holdHeightAt(toY);
        onComplete?.();
        return;
      }

      const panel = panelRef.current;
      const stage = stageRef.current;
      const backdrop = backdropRef.current;
      if (!panel || !stage) {
        rootRef.current?.removeAttribute("data-entering");
        rootRef.current?.removeAttribute("data-sheet-spring");
        applyImmediate(toY);
        if (!closing) holdHeightAt(toY);
        onComplete?.();
        return;
      }

      // Clamp normalized velocity so a fast flick landing within a few pixels of
      // a detent cannot amplify into an unrealistic overshoot.
      const rawVelocityNorm =
        Math.abs(distance) >= 16 ? startVelocity / distance : 0;
      const velocityNorm = clamp(rawVelocityNorm, -12, 12);
      const curve = springCurve(moveSpring, distance, {
        velocity: velocityNorm,
      });
      const seconds = settleTime(moveSpring, distance, {
        velocity: velocityNorm,
      });
      const options: KeyframeAnimationOptions = {
        duration: curve.duration,
        easing: curve.easing,
        fill: "forwards",
      };

      rootRef.current?.toggleAttribute("data-entering", entering);
      rootRef.current?.setAttribute("data-sheet-spring", "");
      syncVisualAttributes(fromY, fromFloat, true);

      const waapi: Animation[] = [];
      const panelAnim = panel.animate(
        [
          { transform: `translate3d(0, ${fromY}px, 0)` },
          { transform: `translate3d(0, ${toY}px, 0)` },
        ],
        options,
      );
      waapi.push(panelAnim);

      if (Math.abs(target.float - fromFloat) > 0.001) {
        waapi.push(
          stage.animate(
            [
              { "--ns-float": fromFloat } as Keyframe,
              { "--ns-float": target.float } as Keyframe,
            ],
            options,
          ),
        );
      } else {
        stage.style.setProperty("--ns-float", String(target.float));
      }

      if (backdrop && Math.abs(target.backdrop - fromBackdrop) > 0.001) {
        waapi.push(
          backdrop.animate(
            [{ opacity: fromBackdrop }, { opacity: target.backdrop }],
            options,
          ),
        );
      } else if (backdrop) {
        backdrop.style.opacity = String(target.backdrop);
      }

      notifyLowerSheets(id, target.lowerRecede, target.lowerDim, {
        fromProgress: fromLowerRecede,
        fromDim: fromLowerDim,
        duration: curve.duration,
        easing: curve.easing,
      });

      const animState: ActiveAnim = {
        waapi,
        spring: moveSpring,
        fromY,
        toY,
        velocityNorm,
        seconds,
        start: performance.now(),
        closing,
      };
      activeAnim.current = animState;

      panelAnim.onfinish = () => {
        if (activeAnim.current !== animState) return;
        activeAnim.current = null;
        for (const wa of waapi) wa.cancel();
        rootRef.current?.removeAttribute("data-sheet-spring");
        rootRef.current?.removeAttribute("data-entering");
        applyImmediate(toY);
        if (!closing) holdHeightAt(toY);
        onComplete?.();
      };
    },
    [
      applyImmediate,
      cancelRunningAnimations,
      id,
      holdHeightAt,
      recordRestTarget,
      syncVisualAttributes,
      visualStateForY,
    ],
  );

  const restoreFocusIfNeeded = useCallback(() => {
    const previous = previouslyFocusedRef.current;
    previouslyFocusedRef.current = null;
    if (!previous || !previous.isConnected) return;
    // A sheet still open under this one takes focus back when it opened this
    // one; the page under every sheet stays inert until the last one closes.
    if (previous.closest("[inert]")) return;
    const active = document.activeElement;
    if (
      active === null ||
      active === document.body ||
      panelRef.current?.contains(active)
    ) {
      previous.focus({ preventScroll: true });
    }
  }, []);

  const dismiss = useCallback(
    (velocityPxS = 0, notifyParent = true) => {
      if (closingRef.current) return;
      closingRef.current = true;
      if (stackEntryRef.current) stackEntryRef.current.closing = true;
      rootRef.current?.setAttribute("data-closing", "");
      syncStackRoles();
      const { closedY } = measureGeometry();
      const field = document.activeElement;
      if (isTextField(field) && panelRef.current?.contains(field)) field.blur();
      // Notify parent immediately on user-initiated dismiss so switching sheets
      // or tapping a lower sheet never collides with a stale delayed callback.
      if (notifyParent && propsRef.current.isOpen)
        propsRef.current.onOpenChange(false);
      restoreFocusIfNeeded();
      const moveSpring =
        Math.abs(velocityPxS) >= THROW_VELOCITY_PX_S
          ? UIKIT_THROW_SPRING
          : SPRINGS.sheet;
      animateTo(closedY, {
        moveSpring,
        velocityPxS,
        closing: true,
        onComplete: () => {
          setMounted(false);
        },
      });
    },
    [animateTo, measureGeometry, restoreFocusIfNeeded],
  );

  const snapTo = useCallback(
    (target: "full" | number) => {
      const { fullY, detentYs, mediumY } = measureGeometry();
      const y =
        target === "full" ? fullY : (detentYs[target] ?? mediumY ?? fullY);
      animateTo(y, { moveSpring: SPRINGS.sheet });
    },
    [animateTo, measureGeometry],
  );

  // Register on the stacking list so upper sheets coordinate dimming,
  // receding, z-ordering, base backdrop ownership, and inertness.
  useLayoutEffect(() => {
    if (!mounted) return;
    const entry: StackEntry = {
      id,
      closing: false,
      setRecede(progress, dimAmount, anim) {
        const recedeEl = recedeRef.current;
        const dimEl = dimRef.current;
        panelRef.current?.toggleAttribute(
          "data-has-descendants",
          dimAmount > 0.05,
        );
        for (const wa of lowerAnimRef.current) wa.cancel();
        lowerAnimRef.current = [];
        const scale = (p: number) => 1 - 0.08 * p;
        const shift = (p: number) => -20 * p;
        const transformFor = (p: number) =>
          p <= 0.001
            ? "none"
            : `translate3d(0, ${shift(p)}px, 0) scale(${scale(p)})`;
        if (anim && recedeEl && !reduceMotion()) {
          const wa = recedeEl.animate(
            [
              { transform: transformFor(anim.fromProgress) },
              { transform: transformFor(progress) },
            ],
            {
              duration: anim.duration,
              easing: anim.easing,
              fill: "forwards",
            },
          );
          lowerAnimRef.current.push(wa);
          wa.onfinish = () => {
            wa.cancel();
            recedeEl.style.transform = transformFor(progress);
          };
          if (dimEl) {
            const dimWa = dimEl.animate(
              [{ opacity: anim.fromDim }, { opacity: dimAmount }],
              {
                duration: anim.duration,
                easing: anim.easing,
                fill: "forwards",
              },
            );
            lowerAnimRef.current.push(dimWa);
            dimWa.onfinish = () => {
              dimWa.cancel();
              dimEl.style.opacity = String(dimAmount);
            };
          }
          return;
        }
        if (recedeEl) recedeEl.style.transform = transformFor(progress);
        if (dimEl) dimEl.style.opacity = String(dimAmount);
      },
      element: () => rootRef.current,
      setStackState(isBase, isTopActive) {
        const prevBase = isBaseSheetRef.current;
        isBaseSheetRef.current = isBase;
        const root = rootRef.current as
          | (HTMLDivElement & { inert: boolean })
          | null;
        if (!root) return;
        root.toggleAttribute("data-stack-base", isBase);
        // Only the topmost active sheet receives keyboard/pointer focus.
        root.inert = !isTopActive;
        if (isBase !== prevBase && !closingRef.current && !activeAnim.current) {
          const state = visualStateForY(currentY.current);
          currentBackdrop.current = state.backdrop;
          if (backdropRef.current) {
            backdropRef.current.style.opacity = String(state.backdrop);
          }
        }
      },
    };
    stackEntryRef.current = entry;
    sheetStack.push(entry);
    syncStackRoles();
    return () => {
      notifyLowerSheets(id, 0, 0);
      for (const wa of lowerAnimRef.current) wa.cancel();
      lowerAnimRef.current = [];
      heightAnimRef.current?.cancel();
      heightAnimRef.current = null;
      const index = sheetStack.indexOf(entry);
      if (index >= 0) sheetStack.splice(index, 1);
      stackEntryRef.current = null;
      syncStackRoles();
      restoreFocusIfNeeded();
    };
  }, [id, mounted, restoreFocusIfNeeded, visualStateForY]);

  // Re-measure and hold resting detent when switching between phone and tablet
  // form layouts (e.g., resizing Split View on iPad while a sheet is open).
  useLayoutEffect(() => {
    if (!mounted || closingRef.current) return;
    const next = measureGeometry();
    if (activeAnim.current || isDraggingRef.current) return;
    const target = restTargetRef.current;
    const y =
      !propsRef.current.hasDetents || target === "full"
        ? next.fullY
        : (next.detentYs[target] ?? next.mediumY);
    applyImmediate(y);
  }, [applyImmediate, form, isCenteredForm, measureGeometry, mounted]);

  // Keep cached geometry fresh and smoothly adapt when content height changes
  // (e.g. switching Appearance tabs, deleting Notebook entries, or rotating).
  useEffect(() => {
    const panel = panelRef.current;
    if (!mounted || !panel) return;
    const onResize = () => {
      if (heightAnimRef.current) return;
      const prev = geometryRef.current;
      const next = measureGeometry();
      if (isDraggingRef.current || closingRef.current || activeAnim.current) {
        return;
      }
      if (!propsRef.current.hasDetents) {
        const delta = next.panelHeight - prev.panelHeight;
        if (
          prev.panelHeight > 0 &&
          Math.abs(delta) > 2 &&
          !reduceMotion() &&
          !propsRef.current.isCenteredForm
        ) {
          // Animate panel height directly so the card's bottom edge stays
          // anchored above the screen edge on both grow and shrink.
          const curve = springCurve(SPRINGS.snappy, Math.abs(delta));
          const wa = panel.animate(
            [
              { height: `${prev.panelHeight}px` },
              { height: `${next.panelHeight}px` },
            ],
            { duration: curve.duration, easing: curve.easing },
          );
          heightAnimRef.current = wa;
          wa.onfinish = () => {
            if (heightAnimRef.current === wa) heightAnimRef.current = null;
          };
          wa.oncancel = () => {
            if (heightAnimRef.current === wa) heightAnimRef.current = null;
          };
        } else {
          applyImmediate(0);
        }
        return;
      }
      const target = restTargetRef.current;
      const restY =
        target === "full" ? 0 : (next.detentYs[target] ?? next.mediumY);
      // Resting in full view (at full height, or at a detent its content is
      // shorter than), the sheet holds a height it grew to (holdHeightAt).
      if (restY <= 1) holdHeightAt(0);
      applyImmediate(restY);
    };
    const observer = new ResizeObserver(onResize);
    observer.observe(panel);
    window.addEventListener("resize", onResize);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", onResize);
    };
  }, [applyImmediate, holdHeightAt, measureGeometry, mounted]);

  // Pad scrollable lists above the phone's on-screen keyboard and track the
  // visual viewport height so centred form sheets sit above the iPad keyboard.
  useEffect(() => {
    if (!mounted) return;
    const vv = window.visualViewport;
    if (!vv) return;
    const syncKeyboard = () => {
      const root = rootRef.current;
      if (!root) return;
      const inset = Math.max(
        0,
        Math.round(window.innerHeight - vv.height - vv.offsetTop),
      );
      root.style.setProperty("--sheet-scroll-padding-y", `${inset}px`);
      // Only write visual viewport height when a real keyboard shrinks it, so
      // tests setting `--visual-viewport-height` on the overlay are preserved.
      if (inset > 0) {
        root.style.setProperty(
          "--visual-viewport-height",
          `${Math.round(vv.height)}px`,
        );
      } else if (root.dataset.vvManaged === "1") {
        root.style.removeProperty("--visual-viewport-height");
        delete root.dataset.vvManaged;
      }
      if (inset > 0) root.dataset.vvManaged = "1";
    };
    syncKeyboard();
    vv.addEventListener("resize", syncKeyboard);
    vv.addEventListener("scroll", syncKeyboard);
    return () => {
      vv.removeEventListener("resize", syncKeyboard);
      vv.removeEventListener("scroll", syncKeyboard);
    };
  }, [mounted]);

  // Allow Elements timeline scrubber (`SheetsSpecimen`) to drive position.
  useEffect(() => {
    const root = rootRef.current;
    if (!mounted || !root) return;
    const onScrub = (event: Event) => {
      const detail = (event as CustomEvent<{ progress: number | null }>).detail;
      if (!detail) return;
      const { panelHeight, mediumY, restYs } = measureGeometry();
      if (detail.progress === null) {
        const y = currentY.current;
        const nearest = restYs.reduce((best, detent) =>
          Math.abs(detent - y) < Math.abs(best - y) ? detent : best,
        );
        animateTo(nearest, { moveSpring: SPRINGS.sheet });
        return;
      }
      cancelRunningAnimations();
      const progress = clamp(detail.progress, 0, 1);
      const peekY = Math.round(panelHeight * (1 - PEEK_SHARE));
      const detentY = mediumY > 1 ? mediumY : 0;
      const y =
        progress <= 0.5
          ? peekY + (detentY - peekY) * (progress / 0.5)
          : detentY + (0 - detentY) * ((progress - 0.5) / 0.5);
      applyImmediate(y);
    };
    root.addEventListener("detent-sheet-scrub", onScrub);
    return () => root.removeEventListener("detent-sheet-scrub", onScrub);
  }, [
    animateTo,
    applyImmediate,
    cancelRunningAnimations,
    measureGeometry,
    mounted,
  ]);

  // Enter when opening; exit when parent sets `isOpen` false.
  useLayoutEffect(() => {
    if (!mounted) return;
    if (isOpen) {
      const wasClosing = closingRef.current;
      closingRef.current = false;
      const entry = stackEntryRef.current;
      if (entry) {
        entry.closing = false;
        if (wasClosing) {
          moveEntryToTop(entry);
          entry.setRecede(0, 0);
        }
      }
      rootRef.current?.removeAttribute("data-closing");
      syncStackRoles();
      const { fullY, mediumY, closedY } = measureGeometry();
      const autoFocusField = panelRef.current?.querySelector<HTMLElement>(
        "[data-sheet-autofocus]",
      );
      const openAtFull =
        !propsRef.current.hasDetents ||
        propsRef.current.isCenteredForm ||
        Boolean(autoFocusField);
      const restY = openAtFull ? fullY : mediumY;
      restTargetRef.current = openAtFull ? "full" : 0;

      if (!previouslyFocusedRef.current) {
        const active = document.activeElement;
        if (
          active instanceof HTMLElement &&
          !panelRef.current?.contains(active)
        ) {
          previouslyFocusedRef.current = active;
        }
      }

      if (!wasClosing) applyImmediate(closedY);
      animateTo(restY, { moveSpring: SPRINGS.sheet, entering: true });
      if (autoFocusField) {
        autoFocusField.focus({ preventScroll: true });
      } else if (
        panelRef.current &&
        !panelRef.current.contains(document.activeElement)
      ) {
        panelRef.current.focus({ preventScroll: true });
      }
      return;
    }
    if (!closingRef.current) dismiss(0, false);
  }, [
    animateTo,
    applyImmediate,
    dismiss,
    id,
    isOpen,
    measureGeometry,
    mounted,
  ]);

  // Escape closes the topmost active sheet (yielding to nested popups/menus)
  // and Tab wraps focus within the dialog.
  useEffect(() => {
    if (!mounted || !isOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const topActive = [...sheetStack]
        .reverse()
        .find((entry) => !entry.closing);
      if (topActive?.id !== id) return;
      const panel = panelRef.current;
      if (!panel) return;

      if (event.key === "Escape") {
        if (event.defaultPrevented) return;
        const target = event.target as Node | null;
        if (
          target &&
          !panel.contains(target) &&
          target !== document.body &&
          target !== document.documentElement
        ) {
          return;
        }
        event.preventDefault();
        dismiss(0, true);
        return;
      }

      if (event.key === "Tab") {
        const focusables = [
          ...panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
        ].filter((el) => el.offsetParent !== null);
        if (focusables.length === 0) {
          event.preventDefault();
          panel.focus({ preventScroll: true });
          return;
        }
        const first = focusables[0]!;
        const last = focusables[focusables.length - 1]!;
        const active = document.activeElement;
        if (event.shiftKey) {
          if (active === first || active === panel || !panel.contains(active)) {
            event.preventDefault();
            last.focus({ preventScroll: true });
          }
        } else if (active === last || !panel.contains(active)) {
          event.preventDefault();
          first.focus({ preventScroll: true });
        }
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [dismiss, id, isOpen, mounted]);

  // Direction-locked gesture coordinator with continuous medium -> full -> list
  // scroll handoff, UIKit velocity-projected flick release, and trackpad wheel
  // support for desktop/iPad testing.
  useEffect(() => {
    const panel = panelRef.current;
    if (!mounted || !panel) return;

    type GestureMode = "undecided" | "horizontal" | "native-scroll" | "sheet";
    let mode: GestureMode = "undecided";
    let activeTouchId: number | null = null;
    let startX = 0;
    let startY = 0;
    let lastY = 0;
    /** Raw unbanded Y for short menus so upward rubber-band never stalls. */
    let rawY = 0;
    let activeList: HTMLElement | null = null;
    let caughtInFlight = false;
    let inFlightTargetY = 0;
    let samples: { t: number; y: number }[] = [];
    let wheelTimer = 0;

    const recordSample = (y: number) => {
      const now = performance.now();
      samples.push({ t: now, y });
      while (samples.length > 2 && now - samples[0]!.t > 85) samples.shift();
    };

    const releaseVelocity = (): number => {
      if (samples.length < 2) return 0;
      const now = performance.now();
      const latest = samples[samples.length - 1]!;
      // Finger paused before lifting: zero throw velocity.
      if (now - latest.t > 75) return 0;
      const oldest = samples[0]!;
      const dt = (latest.t - oldest.t) / 1000;
      if (dt < 0.008) return 0;
      return (latest.y - oldest.y) / dt;
    };

    const startListMomentum = (
      list: HTMLElement,
      initialVelocityPxS: number,
    ) => {
      cancelAnimationFrame(momentumFrame.current);
      // velocity in px/ms, positive scrolls list further down.
      let v = initialVelocityPxS / 1000;
      if (Math.abs(v) < 0.15) return;
      let last = performance.now();
      let expectedScrollTop = list.scrollTop;
      const step = () => {
        if (Math.abs(list.scrollTop - expectedScrollTop) > 2) return;
        const now = performance.now();
        const dt = Math.min(32, now - last);
        last = now;
        const next = list.scrollTop + v * dt;
        const maxScroll = list.scrollHeight - list.clientHeight;
        if (next <= 0) {
          list.scrollTop = 0;
          return;
        }
        if (next >= maxScroll) {
          list.scrollTop = maxScroll;
          return;
        }
        list.scrollTop = next;
        expectedScrollTop = list.scrollTop;
        v *= Math.pow(0.92, dt / 16.67);
        if (Math.abs(v) > 0.08)
          momentumFrame.current = requestAnimationFrame(step);
      };
      momentumFrame.current = requestAnimationFrame(step);
    };

    const settleFromCurrentY = (vy: number) => {
      const { restYs, mediumY, panelHeight } = geometryRef.current;
      const y = currentY.current;
      const projectedY = y + vy * 0.16;
      const lowestRest = mediumY;
      const dismissThreshold = lowestRest + Math.min(180, panelHeight * 0.25);

      if (
        projectedY > dismissThreshold ||
        (vy > DISMISS_VELOCITY_PX_S && y > lowestRest - 40)
      ) {
        dismiss(vy, true);
        return;
      }

      const targetY = restYs.reduce((best, detent) =>
        Math.abs(detent - projectedY) < Math.abs(best - projectedY)
          ? detent
          : best,
      );
      const isThrow = Math.abs(vy) >= THROW_VELOCITY_PX_S;
      animateTo(targetY, {
        moveSpring: isThrow ? UIKIT_THROW_SPRING : SPRINGS.sheet,
        velocityPxS: vy,
      });
    };

    const onTouchStart = (event: TouchEvent) => {
      if (closingRef.current || activeTouchId !== null) return;
      const touch = event.changedTouches[0];
      if (!touch) return;
      cancelAnimationFrame(momentumFrame.current);
      heightAnimRef.current?.cancel();
      heightAnimRef.current = null;
      measureGeometry();
      activeTouchId = touch.identifier;
      startX = touch.clientX;
      startY = touch.clientY;
      lastY = startY;
      rawY = currentY.current;
      samples = [];
      recordSample(startY);

      const target = event.target as Element | null;
      // Never steal drags from range sliders (e.g. Appearance text size).
      if (target?.closest(SLIDER_SELECTOR)) {
        mode = "horizontal";
        activeList = null;
        caughtInFlight = false;
        return;
      }

      mode = "undecided";
      activeList = findVerticalScroller(target, panel);

      if (activeAnim.current && !activeAnim.current.closing) {
        inFlightTargetY = activeAnim.current.toY;
        caughtInFlight = true;
      } else {
        caughtInFlight = false;
      }
    };

    const onTouchMove = (event: TouchEvent) => {
      if (closingRef.current) return;
      const touch = findTouch(event.touches, activeTouchId);
      if (!touch) return;
      const dx = touch.clientX - startX;
      const dy = touch.clientY - startY;
      const stepDy = touch.clientY - lastY;
      lastY = touch.clientY;
      recordSample(touch.clientY);

      if (mode === "undecided") {
        if (Math.hypot(dx, dy) < 5) return;
        if (Math.abs(dx) > Math.abs(dy)) {
          mode = "horizontal";
          return;
        }
        if (caughtInFlight && activeAnim.current) {
          const { y } = cancelRunningAnimations();
          rawY = y;
        } else {
          rawY = currentY.current;
        }
        const atFull = currentY.current <= 0.5;
        if (activeList && atFull) {
          if (activeList.scrollTop > 1 || dy < 0) {
            mode = "native-scroll";
            return;
          }
          mode = "sheet";
          isDraggingRef.current = true;
        } else {
          mode = "sheet";
          isDraggingRef.current = true;
        }
      }

      if (mode !== "sheet") return;
      if (event.cancelable) event.preventDefault();

      const detentsActive =
        propsRef.current.hasDetents && geometryRef.current.mediumY > 1;
      if (activeList) {
        if (currentY.current <= 0.5 && activeList.scrollTop > 0) {
          const nextScroll = activeList.scrollTop - stepDy;
          if (nextScroll >= 0) {
            activeList.scrollTop = nextScroll;
            if (currentY.current !== 0) applyImmediate(0);
          } else {
            activeList.scrollTop = 0;
            applyImmediate(Math.max(0, -nextScroll));
          }
        } else {
          const nextY = currentY.current + stepDy;
          if (nextY < 0) {
            applyImmediate(0);
            activeList.scrollTop = clamp(
              activeList.scrollTop + -nextY,
              0,
              Math.max(0, activeList.scrollHeight - activeList.clientHeight),
            );
          } else {
            applyImmediate(nextY);
          }
        }
      } else {
        rawY += stepDy;
        if (rawY < 0) {
          if (detentsActive) {
            rawY = 0;
            applyImmediate(0);
          } else {
            applyImmediate(-rubberBand(-rawY, 120));
          }
        } else {
          applyImmediate(rawY);
        }
      }

      // Promptly blur a focused field once pulled >16 px below full height.
      if (propsRef.current.hasDetents && currentY.current > 16) {
        const field = document.activeElement;
        if (isTextField(field) && panel.contains(field)) {
          raisedFromRef.current = null;
          field.blur();
        }
      }
    };

    const onTouchEnd = (event: TouchEvent) => {
      if (findTouch(event.touches, activeTouchId)) return;
      activeTouchId = null;
      isDraggingRef.current = false;
      if (mode !== "sheet") {
        if (caughtInFlight && !activeAnim.current && mode === "undecided") {
          animateTo(inFlightTargetY, { moveSpring: SPRINGS.sheet });
        }
        mode = "undecided";
        return;
      }
      mode = "undecided";
      const vy = releaseVelocity();

      if (activeList && currentY.current <= 0.5 && activeList.scrollTop > 0) {
        startListMomentum(activeList, -vy);
        return;
      }

      settleFromCurrentY(vy);
    };

    // Trackpad/wheel support: scrolls sheet between detents and allows swipe-down
    // dismissal on iPad/desktop trackpads (`deltaY < 0` pulls sheet down).
    const onWheel = (event: WheelEvent) => {
      if (closingRef.current) return;
      if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) return;
      const target = event.target as Element | null;
      // A swipe that moved the sheet keeps it, as a trackpad latches its
      // scroll: the sheet slides out from under a pointer that stays put.
      const wheeling = wheelTimer !== 0;
      if (!wheeling && !(target && panel.contains(target))) return;
      const list = wheeling ? null : findVerticalScroller(target, panel);
      // At full height inside a scrollable list, let native wheel scroll run
      // unless pulling down at the very top of the list.
      if (list && currentY.current <= 0.5) {
        if (event.deltaY > 0 || list.scrollTop > 1) return;
      }
      event.preventDefault();
      cancelRunningAnimations();
      measureGeometry();
      const nextY = Math.max(0, currentY.current - event.deltaY);
      applyImmediate(nextY);
      window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        wheelTimer = 0;
        if (!closingRef.current) settleFromCurrentY(0);
      }, 120);
    };

    panel.addEventListener("touchstart", onTouchStart, { passive: true });
    panel.addEventListener("touchmove", onTouchMove, { passive: false });
    panel.addEventListener("touchend", onTouchEnd, { passive: true });
    panel.addEventListener("touchcancel", onTouchEnd, { passive: true });
    const overlay = rootRef.current ?? panel;
    overlay.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.clearTimeout(wheelTimer);
      isDraggingRef.current = false;
      cancelAnimationFrame(momentumFrame.current);
      panel.removeEventListener("touchstart", onTouchStart);
      panel.removeEventListener("touchmove", onTouchMove);
      panel.removeEventListener("touchend", onTouchEnd);
      panel.removeEventListener("touchcancel", onTouchEnd);
      overlay.removeEventListener("wheel", onWheel);
    };
  }, [
    animateTo,
    applyImmediate,
    cancelRunningAnimations,
    dismiss,
    measureGeometry,
    mounted,
  ]);

  if (!mounted) return null;

  const actions: DetentSheetActions = {
    snapTo,
    close: () => dismiss(0, true),
  };

  const backButton = onBack && (
    <button
      type="button"
      onClick={onBack}
      aria-label={backLabel}
      className="detent-sheet-back"
    >
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          d="m15 18-6-6 6-6"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </button>
  );

  return createPortal(
    <div
      ref={rootRef}
      className="detent-sheet-overlay"
      data-tray={tray ? "" : undefined}
      data-sheet-layout={form ? "form" : "phone"}
      data-position={isCenteredForm ? "center" : "bottom"}
    >
      <div
        ref={lvhProbeRef}
        className="detent-sheet-lvh-probe"
        aria-hidden="true"
      />
      {dim ? (
        <div
          ref={backdropRef}
          className="detent-sheet-backdrop"
          aria-hidden="true"
          onClick={() => dismiss(0, true)}
        />
      ) : (
        <div
          className="detent-sheet-dismiss"
          aria-hidden="true"
          onClick={() => dismiss(0, true)}
        />
      )}
      <div ref={stageRef} className="detent-sheet-stage">
        <div
          ref={panelRef}
          role="dialog"
          aria-modal="true"
          aria-label={title}
          tabIndex={-1}
          data-tall={height === "tall" ? "" : undefined}
          className={join(
            "detent-sheet",
            height === "tall" && "detent-sheet-tall",
          )}
          onFocus={(event) => {
            if (
              !hasDetents ||
              isCenteredForm ||
              !isTextField(event.target) ||
              closingRef.current
            ) {
              return;
            }
            if (activeAnim.current && activeAnim.current.toY <= 1) return;
            const y = liveY();
            if (!activeAnim.current && y <= 1) return;
            raisedFromRef.current = activeAnim.current
              ? activeAnim.current.toY
              : y;
            animateTo(0, { moveSpring: SPRINGS.snappy });
          }}
          onBlur={(event) => {
            const from = raisedFromRef.current;
            if (from === null || !isTextField(event.target)) return;
            const next = event.relatedTarget as Element | null;
            if (isTextField(next) && panelRef.current?.contains(next)) return;
            raisedFromRef.current = null;
            if (closingRef.current) return;
            const { restYs } = geometryRef.current;
            const home = restYs.reduce((best, detent) =>
              Math.abs(detent - from) < Math.abs(best - from) ? detent : best,
            );
            animateTo(home, { moveSpring: SPRINGS.snappy });
          }}
        >
          <div ref={recedeRef} className="detent-sheet-recede">
            <div
              className={join(
                "detent-sheet-content",
                bare && "detent-sheet-bare",
              )}
            >
              {bare ? (
                <div ref={measureBareBar} className="detent-sheet-bar">
                  <div className="detent-sheet-handle" aria-hidden="true" />
                  <div
                    ref={attachBarSlots}
                    className="detent-sheet-bar-controls"
                  >
                    {backButton}
                  </div>
                </div>
              ) : (
                <div className="detent-sheet-handle" aria-hidden="true" />
              )}
              {titleHidden || bare ? (
                <h2 className="detent-sheet-sr-only">{title}</h2>
              ) : (
                <div className="detent-sheet-header">
                  {tray ? (
                    <button
                      type="button"
                      className="detent-tray-action"
                      data-back={onBack ? "" : undefined}
                      aria-label={onBack ? backLabel : "Close"}
                      onClick={onBack ?? actions.close}
                    />
                  ) : (
                    (backButton ?? <div />)
                  )}
                  <h2 className={join("detent-sheet-title", titleClassName)}>
                    {title}
                  </h2>
                  <div />
                </div>
              )}
              <DetentSheetContext.Provider value={actions}>
                <SheetBarContext.Provider value={bare ? barSlots : null}>
                  <div className="detent-sheet-body" data-detent-body="">
                    {children}
                  </div>
                </SheetBarContext.Provider>
              </DetentSheetContext.Provider>
            </div>
            <div ref={dimRef} className="detent-sheet-dim" aria-hidden="true" />
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
