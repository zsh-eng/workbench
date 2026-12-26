import { db, persistenceReady } from "./persistence";
import { readReviewDays, rebuildReviewDays, studyZone, type ReviewDay } from "./review-stats";

type Snapshot = { days?: ReviewDay[]; zone: string; error?: boolean };
let snapshot: Snapshot = { zone: studyZone() };
const listeners = new Set<() => void>();
function publish(value: Snapshot) {
  snapshot = value;
  listeners.forEach((fn) => fn());
}

let worker: Worker | undefined;
let expiry: number | undefined;
function stopWorker() {
  window.clearTimeout(expiry);
  worker?.terminate();
  worker = undefined;
}

async function aggregate(zone: string) {
  // Terminate idle workers. During a review session reuse one across grades.
  try {
    window.clearTimeout(expiry);
    worker ??= new Worker(new URL("./stats.worker.ts", import.meta.url), { type: "module" });
    const task = worker;
    const complete = await new Promise<boolean>((resolve, reject) => {
      expiry = window.setTimeout(() => reject(new Error("Stats worker timed out")), 60000);
      task.onerror = reject;
      task.onmessageerror = reject;
      task.onmessage = ({ data }) =>
        data.failed ? reject(new Error("Stats worker failed")) : resolve(data.complete);
      task.postMessage({ name: db.name, zone });
    });
    window.clearTimeout(expiry);
    expiry = window.setTimeout(stopWorker, 30000);
    return complete;
  } catch {
    // A previous tab can lose its worker chunk during an update.
    stopWorker();
    return rebuildReviewDays(db, zone);
  }
}

let generation = 0;
let running = false;
let queued: number | undefined;
let restoring = false;
let misses = 0;

async function refresh() {
  queued = undefined;
  if (running || restoring) return;
  running = true;
  const revision = generation;
  const zone = studyZone();
  try {
    await persistenceReady;
    let days = await readReviewDays(db, zone);
    if (!days && revision === generation) {
      if (await aggregate(zone)) days = await readReviewDays(db, zone);
    }
    if (revision !== generation) return;
    if (!days || zone !== studyZone()) {
      if (++misses >= 3) {
        misses = 0;
        stopWorker();
        publish({ ...snapshot, error: true });
        return;
      }
      schedule();
      return;
    }
    misses = 0;
    publish({ days, zone });
  } catch {
    if (revision === generation) publish({ ...snapshot, error: true });
  } finally {
    running = false;
    if (revision !== generation) schedule();
  }
}
function schedule() {
  generation++;
  if (!running && !restoring && queued === undefined) queued = window.setTimeout(refresh, 0);
}

// Mounted once for the current browser profile, independently of the Stats route.
export function startStatsCache(source: {
  subscribe: (callback: () => void) => unknown;
  getSnapshot: () => { restoring: string | false };
}) {
  db.subscribe("reviewLogOperations", schedule);
  function resume() {
    if (snapshot.zone !== studyZone()) publish({ zone: studyZone() });
    schedule();
  }
  window.addEventListener("pageshow", resume);
  window.addEventListener("focus", resume);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) resume();
  });
  function phase() {
    const next = !!source.getSnapshot().restoring;
    if (restoring === next) return;
    restoring = next;
    // A fresh restore can follow a local account change.
    if (next) publish({ zone: studyZone() });
    schedule();
  }
  source.subscribe(phase);
  phase();
  schedule();
}
export const statsCache = {
  getSnapshot: () => snapshot,
  subscribe(fn: () => void) {
    listeners.add(fn);
    return () => {
      listeners.delete(fn);
    };
  },
  retry: schedule,
};
