import { useEffect, useSyncExternalStore, useState, type ReactNode, type FormEvent } from "react";
import * as stylex from "@stylexjs/stylex";
import { d, t } from "../design/tokens.stylex";
import { Panel } from "./controls";
import { BackupPanel } from "./BackupPanel";
import { describe } from "./stream";
import type { Journal } from "./store";
import { syncJournal, type Pairing } from "./sync";

type Phase = "private" | "updating" | "offline" | "ready" | "error";
type Status = { phase: Phase; address?: string; message?: string; last?: number };
const sessionKey = "damai.journal.session.1";
function checked(pair: Pairing) {
  const address = pair.address.trim().replace(/\/$/, ""),
    token = pair.token.trim();
  if (window.damaiNative && window.damaiNative.journalOrigin !== address)
    throw Error("Use the journal hub configured for this installation.");
  if (!URL.canParse(address) || new URL(address).origin !== address)
    throw Error("Enter the hub’s exact HTTPS or loopback address.");
  const url = new URL(address);
  if (
    url.protocol !== "https:" &&
    !(url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
  )
    throw Error("Use HTTPS for a remote journal hub.");
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(token)) throw Error("Check the journal pairing key.");
  return {
    address,
    token,
    ...(typeof pair.restored === "string" ? { restored: pair.restored } : {}),
  };
}

// Authentication is opt-in per window. Only the identity and cursors are
// durable. No vault key, pairing, export or agent message crosses over.
export class JournalConnection {
  draftAddress = "";
  rememberAddress(value: string) {
    // Only remember the origin being typed, never URL credentials or parameters.
    this.draftAddress = /^https?:\/\/[^/?#@]*\/?$/i.test(value) ? value : "";
  }
  private pair?: Pairing;
  private life?: AbortController;
  private pass?: AbortController;
  private timer?: number;
  private queued = false;
  private listeners = new Set<() => void>();
  private status: Status = { phase: "private" };
  constructor(readonly db: Journal) {}
  read = () => this.status;
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  private publish(next: Status) {
    this.status = next;
    for (const fn of this.listeners) fn();
  }
  // A cached page can return after another document in this tab has
  // disconnected. Suspend all work and re-read the tab's current pairing
  // before a visibility or online event can upload anything.
  private suspend = () => {
    clearTimeout(this.timer);
    this.queued = false;
    this.pair = undefined;
    this.pass?.abort();
    this.pass = undefined;
  };
  private resume = () => {
    this.suspend();
    try {
      const encoded = sessionStorage.getItem(sessionKey);
      if (encoded) this.pair = checked(JSON.parse(encoded));
    } catch {
      /* A missing or unreadable key means local only. */
    }
    if (this.pair) this.wake();
    else this.publish({ phase: "private" });
  };
  start = () => {
    const life = new AbortController();
    this.life = life;
    const { signal } = life;
    this.resume();
    const stop = this.db.subscribe(({ local }) => {
      if (local && this.pair) this.schedule(360);
    });
    window.addEventListener("online", this.wake, { signal });
    document.addEventListener("visibilitychange", this.wake, { signal });
    window.addEventListener("pagehide", this.suspend, { signal });
    window.addEventListener(
      "pageshow",
      (event) => {
        if (event.persisted) this.resume();
        else this.wake();
      },
      { signal },
    );
    return () => {
      stop();
      life.abort();
      this.suspend();
      this.life = undefined;
    };
  };
  connect = (next: Pairing) => {
    const pair = checked(next);
    this.pause();
    this.pair = pair;
    void this.run();
  };
  pause = () => {
    this.suspend();
    try {
      sessionStorage.removeItem(sessionKey);
    } catch {
      /* The app can still work in memory. */
    }
    this.publish({ phase: "private" });
  };
  private schedule = (delay: number) => {
    clearTimeout(this.timer);
    if (this.pair && this.life && !document.hidden)
      this.timer = window.setTimeout(this.wake, delay);
  };
  wake = () => {
    if (this.life && !document.hidden && this.pair) void this.run();
  };
  private async run() {
    const pair = this.pair;
    if (!pair || !this.life) return;
    if (this.pass) {
      this.queued = true;
      return;
    }
    if (!navigator.onLine) {
      this.publish({ phase: "offline", address: pair.address });
      this.schedule(45000);
      return;
    }
    const controller = new AbortController(),
      { signal } = controller;
    this.pass = controller;
    this.publish({ phase: "updating", address: pair.address, last: this.status.last });
    try {
      await syncJournal(this.db, pair, signal);
      if (signal.aborted) return;
      try {
        sessionStorage.setItem(sessionKey, JSON.stringify(pair));
      } catch {
        /* Session only. */
      }
      this.publish({ phase: "ready", address: pair.address, last: Date.now() });
    } catch (e) {
      if (signal.aborted) return;
      this.publish({
        phase: navigator.onLine ? "error" : "offline",
        address: pair.address,
        message: describe(e),
      });
    } finally {
      if (this.pass === controller) {
        this.pass = undefined;
        this.schedule(this.queued ? 250 : this.status.phase === "ready" ? 28000 : 75000);
        this.queued = false;
      }
    }
  }
}
const s = stylex.create({
  area: { padding: "1px 20px 20px", display: "flex", flexDirection: "column", gap: 15 },
  hint: { fontSize: d.ui, lineHeight: "1.55", color: t.muted, overflowWrap: "anywhere" },
  status: {
    borderRadius: d.xl,
    backgroundColor: t.panel,
    display: "flex",
    flexDirection: "column",
    gap: 5,
    padding: 15,
  },
  headline: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    gap: "5px 10px",
  },
  line: { minHeight: "1.55em" },
  label: { fontWeight: 580, letterSpacing: "-.014em", fontSize: 15 },
  small: { fontSize: d.small, fontWeight: 485, paddingLeft: 2, color: t.muted },
  form: { display: "flex", flexDirection: "column", gap: 11 },
  input: {
    display: "block",
    padding: "10px 12px",
    borderRadius: d.l,
    borderWidth: 0,
    backgroundColor: t.panel,
    width: "100%",
    fontSize: 14,
    outline: "none",
    color: t.ink,
    caretColor: t.accent,
    marginTop: 5,
    ":focus": { boxShadow: "0 0 0 1px var(--ring)" },
    "@media (pointer:coarse)": { fontSize: 16 },
  },
  row: { display: "flex", gap: 8, alignItems: "center", justifyContent: "flex-end", marginTop: 3 },
  key: {
    fontSize: 14,
    fontWeight: 515,
    color: t.ink,
    paddingInline: 14,
    height: 38,
    borderRadius: 99,
    ":disabled": { opacity: 0.54 },
  },
  primary: { backgroundColor: t.ink, color: t.canvas },
  warning: { color: t.danger, fontSize: d.ui, lineHeight: "1.45" },
});
const phase = {
  private: "On this device",
  updating: "Syncing",
  offline: "Offline",
  ready: "Up to date",
  error: "Sync needs attention",
};
export function Pair({
  wire,
  mobile,
  close,
}: {
  wire: JournalConnection;
  mobile: boolean;
  close: () => void;
}) {
  const native = window.damaiNative;
  const state = useSyncExternalStore(wire.subscribe, wire.read);
  const [counts, update] = useState<{
    entries: number;
    waiting: number;
    objects: number;
    restored?: string;
    paired: boolean;
    earlier: boolean;
  }>();
  const [message, warn] = useState("");
  const [review, confirm] = useState<Pairing>();
  const [joining, join] = useState(false);
  const [publishing, publish] = useState(false);
  useEffect(() => {
    let alive = true;
    const read = async () => {
      const db = wire.db;
      const [entries, waiting, objects, restored, cursor] = await Promise.all([
        db.count(),
        db.unsent(),
        db.missing(),
        db.restored(),
        db.cursor(),
      ]);
      if (alive)
        update({
          entries,
          waiting,
          objects,
          restored,
          paired: !!cursor,
          earlier: !!cursor && (cursor.before !== undefined || cursor.after === undefined),
        });
    };
    let timer = 0;
    const stop = wire.db.subscribe(() => {
      clearTimeout(timer);
      timer = window.setTimeout(() => void read().catch((e) => warn(describe(e))), 260);
    });
    void read().catch((e) => warn(describe(e)));
    return () => {
      alive = false;
      stop();
      clearTimeout(timer);
    };
  }, [wire, state]);
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const data = new FormData(e.currentTarget),
      origin = data.get("address"),
      token = data.get("key");
    try {
      confirm(
        checked({
          address: typeof origin === "string" ? origin : "",
          token: typeof token === "string" ? token : "",
          restored: counts?.restored,
        }),
      );
      warn("");
    } catch (err) {
      warn(describe(err));
    }
  };
  const leave = () => {
    warn("");
    if (review) confirm(undefined);
    else if (joining) join(false);
    else close();
  };
  const address = state.address;
  const summary = (badge?: ReactNode) => (
    <div {...stylex.props(s.status)} aria-live="polite">
      <div {...stylex.props(s.headline)}>
        <span {...stylex.props(s.label)}>{phase[state.phase]}</span>
        {badge}
      </div>
      {address && <div {...stylex.props(s.hint)}>{address}</div>}
      <div {...stylex.props(s.hint, s.line)}>
        {counts && (
          <>
            {counts.entries.toLocaleString()} {counts.entries === 1 ? "entry" : "entries"}
            {(address || counts.paired) && counts.waiting > 0
              ? " · " + counts.waiting + " to upload"
              : ""}
            {counts.earlier ? " · Earlier entries to download" : ""}
            {counts.objects > 0 ? " · " + counts.objects + " to download" : ""}
          </>
        )}
      </div>
    </div>
  );
  return (
    <Panel title="Sync & backup" mobile={mobile} close={publishing ? undefined : leave}>
      <div {...stylex.props(s.area)}>
        {joining && summary()}
        {(message || state.message) && (
          <div role="alert" {...stylex.props(s.warning)}>
            {message || state.message}
          </div>
        )}
        {!joining && (
          <BackupPanel
            db={wire.db}
            summary={summary}
            publishing={publishing}
            publish={publish}
            ready={
              !!counts && !counts.earlier && (!!counts.entries || (!counts.paired && !address))
            }
            restore={!counts?.entries && !counts?.paired && !address}
            connect={!address && (!native || native.journalOrigin) ? () => join(true) : undefined}
          />
        )}
        {address ? (
          <>
            <div {...stylex.props(s.hint)}>
              Sync is enabled for this session. Disconnecting keeps your entries here and clears
              this window’s key.
            </div>
            <div {...stylex.props(s.row)}>
              <button {...stylex.props(s.key)} onClick={wire.pause}>
                Disconnect
              </button>
              <button
                {...stylex.props(s.key, s.primary)}
                disabled={state.phase === "updating"}
                onClick={wire.wake}
              >
                Sync now
              </button>
            </div>
          </>
        ) : joining ? (
          <>
            {review && (
              <div {...stylex.props(s.form)}>
                <strong>Connect to {review.address}?</strong>
                <p {...stylex.props(s.hint)}>
                  Sync all Journal entries, revisions and original files in both directions. This
                  includes future entries. Notes stay separate.
                </p>
                <div {...stylex.props(s.row)}>
                  <button {...stylex.props(s.key)} onClick={leave}>
                    Back to setup
                  </button>
                  <button
                    {...stylex.props(s.key, s.primary)}
                    onClick={() => {
                      try {
                        wire.connect(review);
                        confirm(undefined);
                        join(false);
                        warn("");
                      } catch (err) {
                        warn(describe(err));
                      }
                    }}
                  >
                    Connect and sync
                  </button>
                </div>
              </div>
            )}
            <div hidden={!!review}>
              <form {...stylex.props(s.form)} onSubmit={submit} autoComplete="off">
                <label {...stylex.props(s.small)}>
                  Journal hub
                  <input
                    {...stylex.props(s.input)}
                    name="address"
                    type="url"
                    spellCheck={false}
                    placeholder="https://"
                    defaultValue={native?.journalOrigin ?? wire.draftAddress}
                    onChange={(event) => {
                      const value = event.currentTarget.value;
                      wire.rememberAddress(value);
                    }}
                    readOnly={!!native}
                    required
                  />
                </label>
                <label {...stylex.props(s.small)}>
                  Pairing key
                  <input
                    {...stylex.props(s.input)}
                    name="key"
                    type="password"
                    autoComplete="off"
                    spellCheck={false}
                    required
                  />
                </label>
                <p {...stylex.props(s.hint)}>
                  This window syncs the whole Journal, including changes from other windows. Use a
                  hub you trust with all versions and original files.
                </p>
                <div {...stylex.props(s.row)}>
                  <button
                    type="button"
                    {...stylex.props(s.key)}
                    onClick={() => {
                      join(false);
                      warn("");
                    }}
                  >
                    Cancel
                  </button>
                  <button type="submit" {...stylex.props(s.key, s.primary)} disabled={!counts}>
                    Review connection
                  </button>
                </div>
              </form>
            </div>
          </>
        ) : null}
      </div>
    </Panel>
  );
}
