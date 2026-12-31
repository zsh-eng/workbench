import { z } from "zod/mini";
import type { Draft } from "./store";

const index = z.int().check(z.nonnegative());
const edits = z.array(z.tuple([index, index, index, index]));
const record = z.object({
  actor: z.uuid(),
  id: z.uuid(),
  token: z.uuid(),
  at: index,
  order: index,
  revision: z.optional(index),
  text: z.string(),
  edits: z.optional(edits),
  after: z.optional(z.object({ token: z.uuid(), edits })),
});
export type Departure = z.infer<typeof record>;

// Verify all unchanged spans before allowing an interrupted edit to
// replace a live note. A bad offset must never reach the WASM writer.
export function matchesEdits(base: string, text: string, edits: Draft["edits"]) {
  if (!edits) return false;
  let a = 0,
    b = 0;
  for (const [from, to, start, end] of edits) {
    if (
      from < a ||
      to < from ||
      to > base.length ||
      start < b ||
      end < start ||
      end > text.length ||
      from - a !== start - b ||
      base.slice(a, from) !== text.slice(b, start)
    )
      return false;
    a = to;
    b = end;
  }
  return base.slice(a) === text.slice(b);
}

// Browsers can drop even an explicitly committed transaction during a
// navigation. The normal typing path uses only IndexedDB. If the page is
// leaving with a write still in flight, keep the unconfirmed text until
// the database acknowledges that draft or a successor.
export class Departures {
  private prefix: string;
  private pending = new Map<string, { draft: Draft; revision?: number }>();
  private sealed = new Map<string, string>();
  private listening = false;
  constructor(vault: string) {
    this.prefix = "damai.departure.1." + encodeURIComponent(vault) + ".";
  }
  track(draft: Draft, revision?: number) {
    if (typeof window === "undefined") return;
    this.pending.set(draft.id, { draft, revision });
    if (this.listening) return;
    this.listening = true;
    window.addEventListener("pagehide", this.seal);
    window.addEventListener("beforeunload", this.leave);
    document.addEventListener("visibilitychange", this.visibility);
  }
  outstanding(id: string) {
    return this.pending.has(id) || this.sealed.has(id);
  }
  done(draft: Draft) {
    if (this.pending.get(draft.id)?.draft.token !== draft.token) return;
    this.pending.delete(draft.id);
    const token = this.sealed.get(draft.id);
    if (token && this.clear(draft.actor, draft.id, token)) this.sealed.delete(draft.id);
    if (!this.pending.size) this.detach();
  }
  private detach() {
    if (!this.listening) return;
    this.listening = false;
    window.removeEventListener("pagehide", this.seal);
    window.removeEventListener("beforeunload", this.leave);
    document.removeEventListener("visibilitychange", this.visibility);
  }
  close() {
    this.seal();
    this.detach();
  }
  private visibility = () => {
    if (document.hidden) this.seal();
  };
  private leave = (event: BeforeUnloadEvent) => {
    if (this.seal()) return;
    // With no synchronous storage available, only warn for an unconfirmed write.
    event.preventDefault();
    event.returnValue = true;
  };
  private key(actor: string, id: string) {
    return this.prefix + actor + "/" + id;
  }
  private seal = () => {
    let ok = true;
    for (const { draft, revision } of this.pending.values()) {
      if (this.sealed.get(draft.id) === draft.token) continue;
      const { actor, id, text, edits, after, token, at, order } = draft;
      try {
        localStorage.setItem(
          this.key(actor, id),
          JSON.stringify({ actor, id, text, edits, after, token, at, order, revision }),
        );
        this.sealed.set(id, token);
      } catch {
        ok = false;
      }
    }
    return ok;
  };
  list() {
    const pending: Departure[] = [];
    if (typeof window === "undefined") return pending;
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key?.startsWith(this.prefix)) continue;
        const [actor, id] = key.slice(this.prefix.length).split("/");
        const value = this.read(actor, id);
        if (value) pending.push(value);
      }
    } catch {
      /* IndexedDB recovery still runs if Web Storage is blocked. */
    }
    return pending;
  }
  read(actor: string, id: string): Departure | undefined {
    if (typeof window === "undefined") return;
    try {
      const raw = localStorage.getItem(this.key(actor, id));
      if (!raw) return;
      const parsed = record.safeParse(JSON.parse(raw));
      if (parsed.success && parsed.data.actor === actor && parsed.data.id === id)
        return parsed.data;
    } catch {
      /* Never apply a malformed handoff to a note. */
    }
  }
  clear(actor: string, id: string, token: string) {
    try {
      if (this.read(actor, id)?.token !== token) return false;
      localStorage.removeItem(this.key(actor, id));
      return true;
    } catch {
      // A checkpoint remembers the sealed order if cleanup failed.
      return false;
    }
  }
}
