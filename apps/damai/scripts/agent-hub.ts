import { encodeSelection, type PresenceSnapshot, type PresenceView } from "../src/vault/presence";
import { agentHint, listenForAgents, type Notice } from "./agent-ipc";
import { type HubStore, Problem } from "./hub-db";

// Presence is disposable. Never advance a sync cursor, write a journal row
// or keep a note's text alive on behalf of a long-poll request.
export class AgentHub {
  private version = crypto.randomUUID();
  private sessions = new Map<
    string,
    { view: PresenceView; timer: ReturnType<typeof setTimeout> }
  >();
  private pending = new Map<string, Notice>();
  private waiting = new Set<() => void>();
  private listener?: ReturnType<typeof listenForAgents>;
  private stopped = false;
  private window = 0;
  private count = 0;

  listen(store: HubStore, port: number) {
    this.listener = listenForAgents(store.home, port, (event) => this.report(store, event));
    return this.listener?.ready ?? false;
  }

  get available() {
    return !this.stopped && !!this.listener?.available();
  }

  private async report(store: HubStore, event: Notice) {
    const { hub, file, seq, kind, label, session, anchor, head } = event;
    if (this.stopped || hub !== store.hub.id || !label.trim()) return false;
    const now = Date.now();
    if (now - this.window >= 1000) {
      this.window = now;
      this.count = 0;
    }
    if (++this.count > 60) return false;
    const row = store.get(file);
    if (!row || row.seq !== seq || row.entry.deleted || row.entry.kind !== "note") return false;
    // Loading a snapshot can yield while a later selection arrives, even
    // on the same revision. Only publish the session's newest request.
    this.pending.set(session, event);
    let selection: PresenceView["selection"];
    try {
      selection = await encodeSelection(row.entry, anchor, head);
      // One oversized selection would otherwise invalidate the whole client snapshot.
      if (
        selection.frontiers.length > 256 ||
        this.pending.get(session) !== event ||
        !store.unchanged(file, row)
      )
        return false;
    } finally {
      if (this.pending.get(session) === event) this.pending.delete(session);
    }

    const previous = this.sessions.get(session);
    if (!previous && this.sessions.size >= 32) return false;
    clearTimeout(previous?.timer);
    const lifetime = kind === "edit" ? 6000 : 20000;
    const view = { file, seq, kind, label, session, selection, expiresAt: Date.now() + lifetime };
    const timer = setTimeout(() => {
      this.sessions.delete(session);
      this.changed();
    }, lifetime);
    this.sessions.set(session, { view, timer });
    this.changed();
    return true;
  }

  private changed() {
    this.version = crypto.randomUUID();
    for (const release of this.waiting) release();
  }

  async read(after: string | null, signal: AbortSignal): Promise<PresenceSnapshot> {
    if (!this.available) throw new Problem(503, agentHint);
    if (after === this.version && !signal.aborted) {
      if (this.waiting.size >= 64) throw new Problem(429, "Too many presence requests.");
      await new Promise<void>((resolve) => {
        const release = () => {
          clearTimeout(timeout);
          signal.removeEventListener("abort", release);
          this.waiting.delete(release);
          resolve();
        };
        const timeout = setTimeout(release, 15000);
        this.waiting.add(release);
        signal.addEventListener("abort", release, { once: true });
      });
    }
    const agents = Array.from(this.sessions.values(), ({ view }) => view);
    return { version: this.version, agents, now: Date.now() };
  }

  stop() {
    this.stopped = true;
    this.listener?.close();
    this.pending.clear();
    for (const { timer } of this.sessions.values()) clearTimeout(timer);
    this.sessions.clear();
    this.changed();
  }
}
