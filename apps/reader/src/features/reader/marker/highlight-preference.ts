import { getRuntimeStorage } from "@/features/sync-lab/runtime";
import { useSyncExternalStore } from "react";
import {
  isHighlightMark,
  isPenNib,
  type HighlightMark,
  type PenNib,
} from "@zsh-eng/text-highlighter/pen";
export type HighlightNib = "plain" | PenNib;

function isHighlightNib(value: unknown): value is HighlightNib {
  return value === "plain" || isPenNib(value);
}

/**
 * The first setting, one choice for both: kept so a saved choice or an
 * old link carries over.
 */
const FROM_MARKS: Record<string, HighlightPreference> = {
  flat: { nib: "plain", mark: "highlight" },
  marker: { nib: "chisel", mark: "highlight" },
  round: { nib: "bullet", mark: "highlight" },
  underline: { nib: "chisel", mark: "underline" },
};

export interface HighlightPreference {
  nib: HighlightNib;
  mark: HighlightMark;
}

const DEFAULT_STYLE: HighlightPreference = { nib: "plain", mark: "highlight" };

// Keep the existing key so saved pen choices survive the removal of paper effects.
const STORAGE_KEY = "reader-paper-v1";

function readHighlightPreference(): HighlightPreference {
  try {
    const raw = getRuntimeStorage().getItem(STORAGE_KEY);
    const saved: Partial<HighlightPreference> & { marks?: string } = raw ? JSON.parse(raw) : {};
    const legacy = saved.marks ? FROM_MARKS[saved.marks] : undefined;
    return {
      nib: isHighlightNib(saved.nib) ? saved.nib : (legacy?.nib ?? DEFAULT_STYLE.nib),
      mark: isHighlightMark(saved.mark) ? saved.mark : (legacy?.mark ?? DEFAULT_STYLE.mark),
    };
  } catch {
    return DEFAULT_STYLE;
  }
}

let preference = readHighlightPreference();
const listeners = new Set<() => void>();

function publish(next: HighlightPreference): void {
  preference = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) publish(readHighlightPreference());
  };
  window.addEventListener("storage", onStorage);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("storage", onStorage);
  };
}

export function setHighlightPreference(change: Partial<HighlightPreference>): void {
  const next = { ...preference, ...change };
  try {
    getRuntimeStorage().setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Keep the in-memory choice when storage is unavailable.
  }
  publish(next);
}

export function useHighlightPreference(): HighlightPreference {
  return useSyncExternalStore(
    subscribe,
    () => preference,
    () => preference,
  );
}

/** Debug links can preview a pen without changing the saved choice. */
export function resolveHighlightPreference(
  debugEnabled: boolean,
  saved: HighlightPreference,
  params: URLSearchParams,
): HighlightPreference {
  if (!debugEnabled) return saved;
  const nib = params.get("nib");
  const mark = params.get("mark");
  const legacy = FROM_MARKS[params.get("marks") ?? ""];
  return {
    nib: isHighlightNib(nib) ? nib : (legacy?.nib ?? saved.nib),
    mark: isHighlightMark(mark) ? mark : (legacy?.mark ?? saved.mark),
  };
}
