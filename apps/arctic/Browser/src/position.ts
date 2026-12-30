import {
  afterScrollInput,
  capturePlace,
  resumePlace,
  type Position,
} from "./place";
import { useLayoutEffect, useRef } from "react";
import {
  useDerived,
  useSession,
  reportError,
  dismissToast,
  showToast,
} from "./state";
import { deviceId } from "./sync/session";
import type { RecordStorage } from "./sync/storage";

// Older native clients require the session/ prefix but ignore values without
// a visit ID. Keep checkpoints distinct from time and from each other.
const prefix = "session/position/";
const maxClockSkew = 5 * 60_000;
export function validPosition(value: Position | null | undefined): value is Position {
  return (
    value != null &&
    Number.isSafeInteger(value.savedAt) &&
    value.savedAt > 0 &&
    value.savedAt <= Date.now() + maxClockSkew &&
    Number.isInteger(value.index) &&
    Number.isFinite(value.fraction) &&
    typeof value.anchor === "string" &&
    Number.isFinite(value.progress) &&
    value.progress >= 0 &&
    value.progress <= 1
  );
}

function checkpoint(storage: RecordStorage, key: string) {
  const row = storage.view(key);
  if (!row || row.isDeleted) return;
  try {
    const value: Position = JSON.parse(row.value);
    if (validPosition(value)) return value;
  } catch {
    // One damaged checkpoint must not hide other articles.
  }
}

export function positions(storage: RecordStorage) {
  const latest = new Map<string, Position>();
  for (const key of storage.keys()) {
    if (!key.startsWith(prefix)) continue;
    const id = key.slice(prefix.length).split("/")[0];
    const value = checkpoint(storage, key);
    if (value && value.savedAt > (latest.get(id)?.savedAt ?? 0))
      latest.set(id, value);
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

export function useReadingPosition(
  id: string,
  ready: boolean,
  {
    finding = false,
    startOver = false,
    passage = false,
    resume,
  }: {
    finding?: boolean;
    startOver?: boolean;
    passage?: boolean;
    resume?: Position;
  } = {},
) {
  const session = useSession();
  const lookup = useRef(finding);
  useLayoutEffect(() => {
    lookup.current = finding;
  }, [finding]);
  // Pulls can advance the timestamp for future writes but never the
  // location of the article already on screen.
  const current = useDerived(session.reading, positions).get(id);
  const observed = useRef(current);
  useLayoutEffect(() => {
    observed.current = current;
  }, [current]);
  const initial = useRef({ id, startOver, passage, resume });
  if (initial.current.id !== id)
    initial.current = { id, startOver, passage, resume };
  // Reset on mount after the outgoing page has flushed its last scroll.
  useLayoutEffect(() => {
    if (!initial.current.passage)
      window.scrollTo({ top: 0, behavior: "instant" });
  }, [id]);
  // Sample once. A pull must never scroll an open article.
  useLayoutEffect(() => {
    if (!ready) return;
    const key = prefix + id + "/" + deviceId();
    const local = checkpoint(session.reading, key);
    const latest = observed.current;
    const saved =
      initial.current.resume ??
      (local && local.savedAt === latest?.savedAt ? local : latest);
    // Looking up a quote must not replace the last reading checkpoint.
    // Start tracking at the revealed passage and save only subsequent moves.
    const share =
      initial.current.resume?.progress ??
      (initial.current.startOver || initial.current.passage
        ? 0
        : progress(id, saved));
    let last: number | null = initial.current.passage ? null : window.scrollY;
    const cancel =
      last === null
        ? afterScrollInput(() => {
            last = window.scrollY;
          })
        : undefined;
    // Accept modest clock drift without copying a corrupt future date.
    // An explicit choice must outrank the checkpoint it replaced.
    let stamp = latest?.savedAt ?? 0;
    const write = (position: Position) => {
      stamp = Math.max(
        Date.now(),
        stamp + 1,
        (observed.current?.savedAt ?? 0) + 1,
      );
      const value = JSON.stringify({ ...position, savedAt: stamp });
      void session.reading
        .write([{ key, value }])
        .then(() => session.syncSoon())
        .catch(reportError);
    };
    const restored = () => {
      if (last !== null) last = window.scrollY;
    };
    // A parked tab, a quote lookup and a fresh start have their own intent.
    // Only compare a synced opening with this browser's previous location.
    const previous =
      !initial.current.passage &&
      !initial.current.startOver &&
      saved &&
      progress(id, saved) &&
      local &&
      progress(id, local) &&
      saved.savedAt === latest?.savedAt &&
      saved.savedAt > local.savedAt
        ? local
        : undefined;
    let notice: number | undefined;
    const offerUndo = (place: Position) => {
      notice = showToast("Resumed from another device", {
        label: "Undo",
        done: "Position restored",
        run: () => {
          stop?.();
          stop = resumePlace(place.progress, place, restored);
          write(place);
        },
      });
    };
    let stop = resumePlace(
      share,
      saved,
      restored,
      previous ? { local: previous, onRemote: offerUndo } : undefined,
    );
    let timer: ReturnType<typeof setTimeout> | undefined;
    const save = () => {
      clearTimeout(timer);
      timer = undefined;
      if (
        lookup.current ||
        last === window.scrollY ||
        last === null ||
        document.documentElement.scrollHeight <= window.innerHeight
      )
        return;
      last = window.scrollY;
      write(capturePlace());
    };
    const onScroll = () => {
      clearTimeout(timer);
      timer = setTimeout(save, 400);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("pagehide", save);
    return () => {
      if (notice !== undefined) dismissToast(notice);
      stop?.();
      cancel?.();
      if (timer) save();
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("pagehide", save);
    };
  }, [id, ready, session]);
}
