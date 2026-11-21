/**
 * A highlight the reader just went to, from Notes or the Highlights page, to
 * be drawn on again once its page shows, so the eye finds it
 * (`MarkerStrokes`). It is kept a few seconds: the page may first have to be
 * laid out and turned, and a jump that never lands should not retrace later.
 */
const KEEP_MS = 5000;

let pending: { id: string; until: number } | undefined;
const listeners = new Set<(id: string) => void>();

export function retraceHighlight(id: string): void {
  pending = { id, until: performance.now() + KEEP_MS };
  for (const listener of listeners) listener(id);
}

/** The highlight still waiting to be retraced, if any. */
export function pendingRetrace(): string | undefined {
  if (pending && performance.now() > pending.until) pending = undefined;
  return pending?.id;
}

export function retraced(id: string): void {
  if (pending?.id === id) pending = undefined;
}

export function onRetrace(listener: (id: string) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
