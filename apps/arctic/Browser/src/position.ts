import { useLayoutEffect } from "react";
import { useDerived, useSession, reportError } from "./state";
import { deviceId } from "./sync/session";
import type { RecordStorage } from "./sync/storage";

// Older native clients require the session/ prefix but ignore values without
// a visit ID. Keep checkpoints distinct from time and from each other.
const prefix = "session/position/";
type Position = {
  index: number;
  anchor: string;
  fraction: number;
  progress: number;
  savedAt: number;
};

function positions(storage: RecordStorage) {
  const latest = new Map<string, Position>();
  for (const key of storage.keys()) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length).split("/")[0];
    const row = storage.view(key);
    if (!row || row.isDeleted) continue;
    try {
      const value: Position = JSON.parse(row.value);
      if (
        Number.isSafeInteger(value.savedAt) &&
        value.savedAt > (latest.get(id)?.savedAt ?? 0) &&
        Number.isInteger(value.index) &&
        Number.isFinite(value.fraction) &&
        typeof value.anchor === "string" &&
        Number.isFinite(value.progress) &&
        value.progress >= 0 &&
        value.progress <= 1
      )
        latest.set(id, value);
    } catch {
      // One damaged checkpoint must not hide other articles.
    }
  }
  return latest;
}

function progress(id: string, position?: Position) {
  let value = position?.progress;
  if (value === undefined) {
    // Keep the pre-sync browser's place until a device records a new one.
    try {
      value = Number(localStorage.getItem(`arctic:position:${id}`));
    } catch {
      return 0;
    }
  }
  return value > 0.02 && value < 0.98 ? value : 0;
}

export function useProgress(id: string) {
  return progress(id, useDerived(useSession().reading, positions).get(id));
}

// Match Resources/reader-position.js. Heading counts can differ across
// extractions, so confirm the text before trusting an index.
const blocks = () => [
  ...document.querySelectorAll(".article :is(h1,h2,h3,p,li,pre)"),
];
const anchor = (node: Element) =>
  node.textContent.trim().replace(/\s+/g, " ").slice(0, 180);
const height = () => document.documentElement.scrollHeight - window.innerHeight;
const top = 64;

function restore(id: string, saved?: Position) {
  const share = progress(id, saved);
  if (!share) return;
  let y = share * height();
  if (saved?.anchor) {
    const nodes = blocks();
    const indexed = nodes[saved.index];
    const node =
      indexed && anchor(indexed) === saved.anchor
        ? indexed
        : nodes.find((node) => anchor(node) === saved.anchor);
    if (node) {
      const rect = node.getBoundingClientRect();
      // The opening animation translates the sheet by 14px. Read the
      // untransformed layout, even on the animation's first frame.
      const sheet = node.closest(".article")!;
      const { transform } = getComputedStyle(sheet);
      const offset =
        transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
      y =
        window.scrollY + rect.top - offset + saved.fraction * rect.height - top;
    }
  }
  window.scrollTo({ top: y, behavior: "instant" });
}

export function useReadingPosition(id: string, ready: boolean) {
  const session = useSession();
  // Reset on mount after the outgoing page has flushed its last scroll.
  useLayoutEffect(() => window.scrollTo({ top: 0, behavior: "instant" }), [id]);
  // Sample once. A pull must never scroll an open article.
  useLayoutEffect(() => {
    if (!ready) return;
    restore(id, positions(session.reading).get(id));
    let last = window.scrollY;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = undefined;
      if (last === window.scrollY || height() <= 0) return;
      last = window.scrollY;
      const nodes = blocks();
      const index = nodes.findIndex(
        (node) => node.getBoundingClientRect().bottom > top + 1,
      );
      const node = nodes[index];
      const rect = node?.getBoundingClientRect();
      const position: Position = {
        index,
        anchor: node ? anchor(node) : "",
        fraction: rect ? (top - rect.top) / Math.max(1, rect.height) : 0,
        progress: Math.max(0, Math.min(1, last / height())),
        savedAt: Date.now(),
      };
      const key = prefix + id + "/" + deviceId();
      void session.reading
        .write([{ key, value: JSON.stringify(position) }])
        .then(() => session.syncSoon())
        .catch(reportError);
    };
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      if (timer) save();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
    };
  }, [id, ready, session]);
}
