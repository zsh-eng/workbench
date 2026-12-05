import { useSyncExternalStore } from "react";
import type { Article } from "./articles";
import type { Session } from "./sync/session";

/**
 * Keeps saved articles' text in this browser for offline reading. Opened
 * articles are kept anyway; this downloads the rest, many in each request,
 * after every sync (`downloadNew`), and when Settings asks (`downloadAll`).
 */
type Offline = {
  running: boolean;
  /** Texts of saved articles: kept here, and in all. */
  kept: number;
  total: number;
  failed: number;
  bytes: number;
};

let state: Offline = { running: false, kept: 0, total: 0, failed: 0, bytes: 0 };
let stop: AbortController | undefined;
const listeners = new Set<() => void>();
const set = (next: Partial<Offline>) => {
  state = { ...state, ...next };
  listeners.forEach((listener) => listener());
};

export function useOffline() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => state,
  );
}

/** Counts what this browser keeps of the saved articles' text. */
export async function countKept(session: Session, articles: Article[]) {
  const kept = await session.keptFiles();
  const files = savedFiles(articles);
  set({
    kept: files.filter((file) => kept.has(file.id)).length,
    total: files.length,
    bytes: files.reduce(
      (sum, file) => sum + (kept.has(file.id) ? file.bytes : 0),
      0,
    ),
  });
  return { kept, files };
}

/**
 * Downloads every saved article's text, and asks the browser not to clear it
 * when space runs low. Firefox asks the reader about that, so only a
 * reader's own request asks.
 */
export async function downloadAll(session: Session, articles: Article[]) {
  if (state.running) return;
  void navigator.storage?.persist?.().catch(() => false);
  await download(session, articles);
}

async function download(session: Session, articles: Article[]) {
  if (state.running) return;
  stop = new AbortController();
  const signal = stop.signal;
  set({ running: true, failed: 0 });
  try {
    const { kept, files } = await countKept(session, articles);
    const sizes = new Map(
      files.filter((file) => !kept.has(file.id)).map((f) => [f.id, f.bytes]),
    );
    let settled = 0;
    await session
      .keepFiles([...sizes.keys()], {
        signal,
        onKept: (id) => {
          settled++;
          set({
            kept: state.kept + 1,
            bytes: state.bytes + (sizes.get(id) ?? 0),
          });
        },
        onFailed: () => {
          settled++;
          set({ failed: state.failed + 1 });
        },
      })
      .catch(() => {
        // Signed out or no space: the rest could not download. Stop is not
        // a failure.
        if (!signal.aborted)
          set({ failed: state.failed + sizes.size - settled });
      });
  } finally {
    set({ running: false });
  }
}

export function stopDownload() {
  stop?.abort();
}

/** Whether the browser asks to save data (the Save-Data hint). */
export const saveData = () =>
  (navigator as Navigator & { connection?: { saveData?: boolean } }).connection
    ?.saveData === true;

/**
 * After each sync, new text downloads, whatever the Offline setting says
 * (`offline` in settings.ts stays for older saves): online, and not when
 * the browser asks to save data.
 */
export function downloadNew(session: Session, articles: Article[]) {
  if (navigator.onLine && !saveData()) void download(session, articles);
}

function savedFiles(articles: Article[]) {
  const files = new Map<string, number>();
  for (const article of articles)
    if (article.saved && article.copy)
      files.set(article.copy.file, article.copy.bytes);
  return [...files].map(([id, bytes]) => ({ id, bytes }));
}
