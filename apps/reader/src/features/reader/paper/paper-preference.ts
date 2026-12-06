import { getRuntimeStorage } from "@/features/sync-lab/runtime";
import { useSyncExternalStore } from "react";
import {
  isHighlightMark,
  isPenNib,
  type HighlightMark,
  type PenNib,
} from "@zsh-eng/text-highlighter/pen";
import { isPaperGrain, type PaperGrain } from "./paper-grain";

/** `curl` is the leaf you can hold; `curl-v1` the first curl, kept to compare. */
export type PageTurnStyle = "slide" | "curl" | "curl-v1";

export function isPageTurnStyle(value: unknown): value is PageTurnStyle {
  return value === "slide" || value === "curl" || value === "curl-v1";
}

/**
 * Where the ink sits: `on` the grain, as first built; `in` it, the grain
 * multiplied over the text and the ink thinned on the tooth; or `gl`, the
 * page's ink drawn into the paper by WebGL under transparent live text.
 */
export type PaperInk = "on" | "in" | "gl";

export function isPaperInk(value: unknown): value is PaperInk {
  return value === "on" || value === "in" || value === "gl";
}

/**
 * Where a hand holds the leaf (Debug curl). `anywhere` holds the paper
 * under the finger and turns the fold with the pull: a roll from the middle
 * of the edge, a cone from a corner. `edge` is the first leaf: the
 * fore-edge carried ahead of the finger round a roll that tilts only near a
 * corner.
 */
export type LeafGrip = "anywhere" | "edge";

export function isLeafGrip(value: unknown): value is LeafGrip {
  return value === "anywhere" || value === "edge";
}

/**
 * The pen highlights are drawn with: `plain`, the app's own fill and
 * bands, or a highlighter's nib (`marker/`). On paper with grain (Debug), a
 * pen's highlight is pigment in the sheet (`PaperMarks`).
 */
export type HighlightNib = "plain" | PenNib;

export function isHighlightNib(value: unknown): value is HighlightNib {
  return value === "plain" || isPenNib(value);
}

/**
 * The first setting, one choice for both: kept so a saved choice or an
 * old link carries over.
 */
const FROM_MARKS: Record<string, Pick<PaperPreference, "nib" | "mark">> = {
  flat: { nib: "plain", mark: "highlight" },
  marker: { nib: "chisel", mark: "highlight" },
  round: { nib: "bullet", mark: "highlight" },
  underline: { nib: "chisel", mark: "underline" },
};

/**
 * Paper in the Reader: how a swipe turns the page, the grain under the
 * text, the turn's feel, and how highlights are drawn. One choice for this
 * device. All but the highlights are a prototype, applied only while Debug
 * mode is on.
 */
export interface PaperPreference {
  pageTurn: PageTurnStyle;
  grain: PaperGrain;
  ink: PaperInk;
  /** The pen highlights are drawn with, and where its mark lies. */
  nib: HighlightNib;
  mark: HighlightMark;
  grip: LeafGrip;
  /**
   * The book around the leaf: the unread leaves' fore-edges at the right,
   * and the read leaves' stack shading the gutter.
   */
  bookBlock: boolean;
  /** The front's ink shows faintly through the back of a curling page. */
  showThrough: boolean;
  haptics: boolean;
  sound: boolean;
}

export const PLAIN_PAPER: PaperPreference = {
  pageTurn: "slide",
  grain: "off",
  ink: "in",
  nib: "plain",
  mark: "highlight",
  grip: "anywhere",
  bookBlock: true,
  showThrough: true,
  haptics: true,
  sound: false,
};

export const PAPER_STORAGE_KEY = "reader-paper-v1";

function readPaperPreference(): PaperPreference {
  try {
    const raw = getRuntimeStorage().getItem(PAPER_STORAGE_KEY);
    const saved: Partial<PaperPreference> & { marks?: string } = raw
      ? JSON.parse(raw)
      : {};
    const legacy = saved.marks ? FROM_MARKS[saved.marks] : undefined;
    return {
      pageTurn: isPageTurnStyle(saved.pageTurn) ? saved.pageTurn : "slide",
      grain: isPaperGrain(saved.grain) ? saved.grain : PLAIN_PAPER.grain,
      ink: isPaperInk(saved.ink) ? saved.ink : PLAIN_PAPER.ink,
      nib: isHighlightNib(saved.nib)
        ? saved.nib
        : (legacy?.nib ?? PLAIN_PAPER.nib),
      mark: isHighlightMark(saved.mark)
        ? saved.mark
        : (legacy?.mark ?? PLAIN_PAPER.mark),
      grip: isLeafGrip(saved.grip) ? saved.grip : PLAIN_PAPER.grip,
      bookBlock: saved.bookBlock !== false,
      showThrough: saved.showThrough !== false,
      haptics: saved.haptics !== false,
      sound: saved.sound === true,
    };
  } catch {
    return PLAIN_PAPER;
  }
}

let preference = readPaperPreference();
const listeners = new Set<() => void>();

function publish(next: PaperPreference): void {
  preference = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === PAPER_STORAGE_KEY || event.key === null)
      publish(readPaperPreference());
  };
  window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setPaperPreference(change: Partial<PaperPreference>): void {
  const next = { ...preference, ...change };
  try {
    getRuntimeStorage().setItem(PAPER_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Keep the in-memory choice when storage is unavailable.
  }
  publish(next);
}

export function usePaperPreference(): PaperPreference {
  return useSyncExternalStore(
    subscribe,
    () => preference,
    () => preference,
  );
}

/**
 * The paper the Reader shows. In Debug mode, `?turn=`, `?paper=`, `?ink=`,
 * `?nib=`, `?mark=`, `?grip=`, `?block=` and `?showThrough=` override the
 * saved choice without saving it, for checks and tests; an older link's
 * `?marks=` still works.
 */
export function resolvePaper(
  debugEnabled: boolean,
  saved: PaperPreference,
  params: URLSearchParams,
): PaperPreference {
  if (!debugEnabled)
    return { ...PLAIN_PAPER, nib: saved.nib, mark: saved.mark };
  const turn = params.get("turn");
  const grain = params.get("paper");
  const ink = params.get("ink");
  const nib = params.get("nib");
  const mark = params.get("mark");
  const legacy = FROM_MARKS[params.get("marks") ?? ""];
  const grip = params.get("grip");
  const block = params.get("block");
  const showThrough = params.get("showThrough");
  return {
    ...saved,
    pageTurn: isPageTurnStyle(turn) ? turn : saved.pageTurn,
    grain: isPaperGrain(grain) ? grain : saved.grain,
    ink: isPaperInk(ink) ? ink : saved.ink,
    nib: isHighlightNib(nib) ? nib : (legacy?.nib ?? saved.nib),
    mark: isHighlightMark(mark) ? mark : (legacy?.mark ?? saved.mark),
    grip: isLeafGrip(grip) ? grip : saved.grip,
    bookBlock:
      block === "off" ? false : block === "on" ? true : saved.bookBlock,
    showThrough:
      showThrough === "off"
        ? false
        : showThrough === "on"
          ? true
          : saved.showThrough,
  };
}
