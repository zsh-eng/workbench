import { z } from "zod/mini";
import type { PresenceSnapshot, PresenceView } from "./presence";

const point = z.object({
  cursor: z.string().check(z.maxLength(512), z.regex(/^[a-zA-Z0-9+/]+=*$/)),
  after: z.boolean(),
});
const limit = z.int().check(z.nonnegative());
const stamp = z.object({
  peer: z.string().check(
    z.regex(/^\d{1,20}$/),
    z.refine((s) => s.length <= 20 && /^\d+$/.test(s) && BigInt(s) <= (1n << 64n) - 1n),
  ),
  counter: z.int().check(z.nonnegative(), z.lte(2147483647)),
});
const schema = z.object({
  version: z.uuid(),
  now: limit,
  agents: z
    .array(
      z.object({
        session: z.uuid(),
        label: z.string().check(z.minLength(1), z.maxLength(48), z.regex(/^[^\p{Cc}\p{Cf}]+$/u)),
        kind: z.enum(["cursor", "edit"]),
        file: z.uuid(),
        seq: limit,
        expiresAt: limit,
        selection: z.object({
          frontiers: z.array(stamp).check(z.maxLength(256)),
          anchor: point,
          head: point,
        }),
      }),
    )
    .check(z.maxLength(32)),
});

export type Poll = (version: string, signal: AbortSignal) => Promise<unknown>;

// One pending request per connected, visible workspace. No cursor traffic
// goes into the journal or blocks the regular offline sync loop.
export class AgentFeed {
  private running?: AbortController;
  private listeners = new Set<(items: readonly PresenceView[]) => void>();
  private expiry?: ReturnType<typeof setTimeout>;
  private current: PresenceView[] = [];
  subscribe(fn: (items: readonly PresenceView[]) => void) {
    this.listeners.add(fn);
    fn(this.current);
    return () => {
      this.listeners.delete(fn);
    };
  }
  private apply(agents: PresenceView[]) {
    clearTimeout(this.expiry);
    const now = performance.now();
    const previous = this.current;
    this.current = agents.filter((a) => a.expiresAt > now);
    if (this.current.length) {
      const remaining = Math.min(...this.current.map((a) => a.expiresAt - now));
      this.expiry = setTimeout(() => this.apply(this.current), Math.ceil(remaining));
    }
    if (previous.length || this.current.length) for (const fn of this.listeners) fn(this.current);
  }
  open(poll: Poll, changed: (high: number) => void) {
    if (this.running) return;
    const controller = (this.running = new AbortController());
    const run = async () => {
      let version = "";
      while (!controller.signal.aborted) {
        const then = performance.now();
        const value = await poll(version, controller.signal);
        if (controller.signal.aborted) return;
        const data = schema.parse(value) as PresenceSnapshot;
        const now = performance.now();
        if (data.version !== version) {
          version = data.version;
          this.apply(
            data.agents.map((agent) => ({
              ...agent,
              expiresAt: now + Math.min(20_000, agent.expiresAt - data.now),
            })),
          );
          if (this.current.length) changed(Math.max(...this.current.map((item) => item.seq)));
        } else if (now - then < 1000) break;
        // A proxy or incompatible endpoint must not spin at network speed.
        if (now - then < 16) await new Promise((resolve) => setTimeout(resolve, 16));
      }
    };
    void run()
      .catch(() => {})
      .finally(() => {
        // Normal sync reconnects the optional channel on a later successful cycle.
        if (this.running === controller) this.stop();
      });
  }
  stop() {
    this.running?.abort();
    this.running = undefined;
    this.apply([]);
  }
}
