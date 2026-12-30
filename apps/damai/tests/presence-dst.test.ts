import assert from "node:assert/strict";
import { isDeepStrictEqual } from "node:util";
import { ChangeSet } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { afterEach, it, vi } from "vite-plus/test";
import { AgentDisplays } from "../src/editor/agents";
import { publish, retainAgents } from "../src/editor/agent-layer";
import type { AgentMark, SelectionJob, SelectionReply } from "../src/editor/agent-positions";
import type { Buffer } from "../src/editor/documents";
import type { PresenceView } from "../src/vault/presence";
import type { Vault } from "../src/vault/store";
import { Sync } from "../src/vault/sync";

vi.mock("../src/editor/agent-layer", () => ({ publish: vi.fn(), retainAgents: vi.fn() }));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

const uuid = (id: number) => "00000000-0000-4000-8000-" + String(id).padStart(12, "0");
const text = "abcdefghijklmnop";
const clock = () => performance.now();
const serverOffset = 90000;
function report(
  id: number,
  file: number,
  anchor: number,
  head = anchor,
  revision = 1,
  lifetime = 20000,
) {
  return {
    session: uuid(id),
    label: "Guest " + id,
    file: uuid(file),
    revision,
    anchor,
    head,
    kind: anchor === head ? ("cursor" as const) : ("edit" as const),
    seq: revision + 2,
    expiresAt: clock() + lifetime,
  };
}
type Report = ReturnType<typeof report>;

// Keep the model in plain offsets. Only the mock resolver sees encoded
// positions. These synthetic revisions all have identical visible text.
function wire(r: Report): PresenceView {
  const point = (pos: number) => ({ cursor: btoa(String(pos)), after: true });
  return {
    session: r.session,
    file: r.file,
    kind: r.kind,
    label: r.label,
    seq: r.seq,
    expiresAt: r.expiresAt + serverOffset,
    selection: {
      frontiers: [{ peer: "7", counter: r.revision }],
      anchor: point(r.anchor),
      head: point(r.head),
    },
  };
}

function note(file: number, rev = 1) {
  const observers = new Set<() => void>();
  const basis = (n: number, deleted = false) => ({
    id: uuid(file),
    kind: "note" as const,
    text,
    snapshot: String(n),
    deleted,
  });
  return {
    basis: basis(rev),
    prefix: 0,
    get pending() {
      return ChangeSet.of({ from: 0, insert: "x".repeat(this.prefix) }, text.length).desc;
    },
    observeBase(fn: () => void) {
      observers.add(fn);
      return () => observers.delete(fn);
    },
    change(n: number, deleted = false) {
      this.basis = basis(n, deleted);
      for (const fn of observers) fn();
    },
    observers,
  };
}
type Note = ReturnType<typeof note>;
type Mark = Omit<AgentMark, "report" | "forward">;
function visible({ session, label, seq, kind, anchor, head }: Mark, prefix = 0): Mark {
  return { session, label, seq, kind, anchor: anchor + prefix, head: head + prefix };
}
type View = { note: Note; marks: readonly AgentMark[]; previous: Mark[]; close: () => void };

function setup() {
  vi.useFakeTimers({ toFake: ["performance", "setTimeout", "clearTimeout"] });
  const doc = Object.assign(new EventTarget(), { hidden: false });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("window", new EventTarget());
  const sync = new Sync({
    key: "presence-simulation",
    subscribe: () => () => {},
  } as unknown as Vault);
  const feed = sync.agents;
  const displays = new AgentDisplays(feed);
  let received: readonly PresenceView[] = [];
  const unsubscribe = feed.subscribe((items) => (received = items));
  const views = new Map<EditorView, View>();
  const detached: EditorView[] = [];
  vi.mocked(publish).mockImplementation((view, marks) => {
    const target = views.get(view);
    if (!target) detached.push(view);
    else target.marks = marks;
  });
  vi.mocked(retainAgents).mockImplementation((view, sessions) => {
    const target = views.get(view);
    if (!target) detached.push(view);
    else target.marks = target.marks.filter((m) => sessions.has(m.session));
  });
  const replies: (() => void)[] = [];
  class Resolver {
    static current: Resolver;
    onmessage?: (e: { data: SelectionReply }) => void;
    onerror?: () => void;
    stopped = false;
    cache = new Map<number, NonNullable<SelectionJob["base"]>>();
    constructor() {
      Resolver.current = this;
    }
    terminate() {
      this.stopped = true;
    }
    postMessage(job: SelectionJob | { release: number }) {
      if ("release" in job) {
        this.cache.delete(job.release);
        return;
      }
      if (job.base) this.cache.set(job.key, job.base);
      const base = this.cache.get(job.key);
      const marks: AgentMark[] = [];
      for (const a of job.agents) {
        if (base?.id !== a.file || a.selection.frontiers[0]!.counter > Number(base.snapshot))
          continue;
        marks.push({
          session: a.session,
          label: a.label,
          kind: a.kind,
          seq: a.seq,
          report: job.request,
          anchor: Number(atob(a.selection.anchor.cursor)),
          head: Number(atob(a.selection.head.cursor)),
        });
      }
      const data = { request: job.request, marks, cached: !!base, missing: !base };
      // Let an already-posted message arrive even after terminate().
      replies.push(() => this.onmessage!({ data }));
    }
  }
  vi.stubGlobal("Worker", Resolver);
  const polls: { after: string; signal: AbortSignal; resolve: (value: unknown) => void }[] = [];
  const wakes: number[] = [];
  let active: Report[] = [];
  let version = "";
  let serial = 100;
  const open = () =>
    feed.open(
      (after, signal) => {
        const next = Promise.withResolvers<unknown>();
        polls.push({ after, signal, resolve: next.resolve });
        return next.promise;
      },
      (high) => wakes.push(high),
    );
  open();
  const tick = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const live = () => active.filter((r) => r.expiresAt > clock());
  const check = (settled = false) => {
    const reports = live();
    assert.deepEqual(
      received,
      reports.map((r) => ({ ...wire(r), expiresAt: r.expiresAt })),
    );
    assert.deepEqual(wakes, []);
    assert.deepEqual(detached, []);
    assert(polls.filter((p) => !p.signal.aborted).length <= 1);
    for (const view of views.values()) {
      const { basis, prefix } = view.note;
      const peers = reports.filter((r) => r.file === basis.id && !basis.deleted);
      const actual = view.marks.map((m) => visible(m));
      // A prior position may persist while a new one resolves, but only
      // for sessions still present on this note. Once drained, demand the
      // complete latest projection from the model, even when it is empty.
      const retained = view.previous.filter((m) => peers.some((p) => p.session === m.session));
      if (settled || !isDeepStrictEqual(actual, retained)) {
        const expected = peers
          .filter((p) => p.revision <= Number(basis.snapshot))
          .map((p) => visible(p, prefix));
        assert.deepEqual(actual, expected);
      }
      view.previous = actual;
    }
  };
  const poll = async () => {
    if (!polls.some((p) => !p.signal.aborted)) {
      await tick(16);
      check();
    }
    const available = polls.filter((p) => !p.signal.aborted);
    assert.equal(available.length, 1, "one live long poll");
    const pending = available[0]!;
    assert.equal(pending.after, version);
    polls.splice(polls.indexOf(pending), 1);
    return pending;
  };
  const send = async (next: Report[]) => {
    const p = await poll();
    version = uuid(++serial);
    active = next.map((r) => ({ ...r, expiresAt: Math.min(r.expiresAt, clock() + 20000) }));
    p.resolve({ version, agents: next.map(wire), now: serverOffset + clock() });
    await tick(0);
    assert.deepEqual(wakes.splice(0), live().length ? [Math.max(...live().map((r) => r.seq))] : []);
  };
  const attach = (note: Note) => {
    const view = {} as EditorView;
    const state: View = { note, marks: [], previous: [], close: () => {} };
    views.set(view, state);
    state.close = displays.attach(note as unknown as Buffer, view);
    return view;
  };
  const detach = (view: EditorView) => {
    views.get(view)!.close();
    views.delete(view);
  };
  const hide = () => {
    doc.hidden = true;
    doc.dispatchEvent(new Event("visibilitychange"));
    active = [];
    version = "";
    assert(polls.every((p) => p.signal.aborted));
    check(true);
  };
  const reconnect = () => {
    doc.hidden = false;
    doc.dispatchEvent(new Event("visibilitychange"));
    // A successful exchange reopens the feed with an empty version.
    open();
  };
  const late = async () => {
    const index = polls.findIndex((p) => p.signal.aborted);
    if (index < 0) return;
    const [old] = polls.splice(index, 1);
    old!.resolve({
      version: uuid(++serial),
      now: serverOffset + clock(),
      agents: [wire(report(99, 1, 4))],
    });
    await tick(0);
    check();
  };
  const heartbeat = async () => {
    if (!version) await send([]);
    const pending = await poll();
    await tick(15000);
    pending.resolve({ version, now: serverOffset + clock(), agents: live().map(wire) });
    await tick(0);
    check();
  };
  const drain = () => {
    for (let n = 0; replies.length; n++) {
      assert(n < 30, "worker did not quiesce");
      replies.shift()!();
      check();
    }
    check(true);
  };
  function sessions(view: EditorView) {
    return views.get(view)!.marks.map((mark) => mark.session);
  }
  function close() {
    feed.stop();
    for (const view of views.keys()) detach(view);
    displays.close();
    unsubscribe();
    sync.destroy();
    assert.deepEqual(detached, []);
  }
  return {
    attach,
    detach,
    views,
    replies,
    drain,
    send,
    tick,
    sessions,
    close,
    worker: () => Resolver.current,
    live,
    check,
    hide,
    reconnect,
    late,
    heartbeat,
  };
}

it("removes one expired selection while another on the same note is still resolving", async () => {
  const s = setup();
  const view = s.attach(note(1));
  const first = report(11, 1, 2, 4, 1, 6000);
  const second = report(12, 1, 5);
  await s.send([first, second]);
  s.drain();
  assert.deepEqual(s.sessions(view), [first.session, second.session]);
  await s.send([first, report(12, 1, 7)]);
  await s.tick(6000);
  assert.deepEqual(s.sessions(view), [second.session]);
  s.drain();
  s.close();
});

it("retries a renewed selection on an unchanged revision after a resolver crash", async () => {
  const s = setup();
  const view = s.attach(note(1));
  await s.send([report(11, 1, 7)]);
  s.worker().onerror!();
  await s.tick(100);
  await s.send([report(11, 1, 7)]);
  s.drain();
  assert.deepEqual(s.sessions(view), [uuid(11)]);
  s.close();
});

it("rejects both late poll and resolver messages after a hidden window reconnects", async () => {
  const s = setup();
  const n = note(1);
  s.attach(n);
  await s.send([report(11, 1, 2)]);
  await s.tick(16);
  const previous = s.worker();
  s.hide();
  await s.tick(10001);
  assert(previous.stopped);
  s.reconnect();
  await s.send([report(12, 1, 8)]);
  assert.notEqual(previous, s.worker());
  n.prefix = 2;
  s.replies.pop()!();
  s.check(true);
  await s.late();
  s.drain();
  await s.heartbeat();
  s.check(true);
  s.close();
});

it("discards superseded ranges and re-resolves evicted or replaced bases", async () => {
  const s = setup();
  const n = note(1);
  const a = s.attach(n);
  await s.send([report(11, 1, 2)]);
  s.drain();
  s.worker().cache.clear();
  await s.send([report(11, 1, 3)]);
  const b = s.attach(n);
  for (let i = 4; i <= 8; i++) await s.send([report(11, 1, i)]);
  assert.equal(s.replies.length, 1);
  s.drain();
  await s.send([report(11, 1, 3, 9, 2)]);
  s.drain();
  assert.deepEqual(s.sessions(b), []);
  n.change(2);
  s.detach(a);
  n.change(3);
  s.attach(n);
  s.drain();
  assert.deepEqual(s.sessions(b), [uuid(11)]);
  s.close();
});

// DAMAI_PRESENCE_SEED=N replays one schedule. Set DAMAI_PRESENCE_CASES
// to exercise a contiguous range beginning at that seed.
const first = Number(process.env.DAMAI_PRESENCE_SEED ?? 7);
const cases = Number(process.env.DAMAI_PRESENCE_CASES ?? (process.env.DAMAI_PRESENCE_SEED ? 1 : 4));
if (
  !Number.isInteger(first) ||
  first < 0 ||
  first > 0xffffffff ||
  !Number.isInteger(cases) ||
  cases < 1 ||
  cases > 256
)
  throw Error("Use an unsigned 32-bit DAMAI_PRESENCE_SEED and 1–256 DAMAI_PRESENCE_CASES.");

for (let i = 0; i < cases; i++) {
  const seed = (first + i) >>> 0;
  it("tracks the latest live selections across schedules, seed " + seed, async () => {
    let state = seed;
    const random = (n: number) => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return Math.floor((state * n) / 4294967296);
    };
    const s = setup();
    const notes = [note(1), note(2, 2), note(3, 3)];
    for (const n of notes) {
      n.prefix = random(4);
      s.attach(n);
    }
    let step = 0;
    let op = "";
    try {
      for (; step < 160; step++) {
        const n = notes[random(notes.length)]!;
        const live = s.live();
        const item = live[random(live.length)];
        const choice = random(18);
        if (choice < 6) {
          op = "move";
          const id = 11 + random(4);
          const anchor = 1 + random(14);
          const range = random(4) === 0;
          const r = report(
            id,
            1 + random(3),
            anchor,
            range ? 1 + random(14) : anchor,
            1 + random(3),
            range ? 6000 : 20000,
          );
          await s.send([...live.filter((a) => a.session !== r.session), r]);
        } else if (choice === 6) {
          op = "renew";
          await s.send(live.map((p) => (p === item ? { ...p, expiresAt: clock() + 20000 } : p)));
        } else if (choice === 7) {
          op = "leave";
          await s.send(live.filter((p) => p !== item));
        } else if (choice === 8) {
          op = "attach";
          if (s.views.size < 6) s.attach(n);
          else s.detach([...s.views.keys()][random(s.views.size)]!);
        } else if (choice === 9) {
          op = "detach";
          if (s.views.size > 1) s.detach([...s.views.keys()][random(s.views.size)]!);
        } else if (choice === 10) {
          op = "replace basis";
          n.change(1 + random(4), random(5) === 0);
        } else if (choice === 11) {
          op = "advance clock";
          await s.tick([1, 15, 16, 1000, 6000, 20000][random(6)]!);
        } else if (choice === 12) {
          op = "hide and reconnect";
          s.hide();
          await s.tick(random(2) ? 10001 : 20);
          s.reconnect();
        } else if (choice === 13) {
          op = "long poll";
          await s.heartbeat();
        } else if (choice === 14) {
          op = "late response";
          await s.late();
          s.replies.pop()?.();
        } else if (choice === 15) {
          op = "evict";
          s.worker()?.cache.clear();
        } else {
          op = "worker reply";
          s.replies.shift()?.();
        }
        s.check();
        if (step % 13 === 12) s.drain();
      }
      s.drain();
      await s.tick(20001);
      s.drain();
      s.close();
      for (const n of notes) assert.equal(n.observers.size, 0);
    } catch (cause) {
      throw Error(
        "Step " +
          step +
          " (" +
          op +
          ") at " +
          clock() +
          " ms. Replay with DAMAI_PRESENCE_SEED=" +
          seed +
          " bun run heavy bun run test:damai tests/presence-dst.test.ts",
        { cause },
      );
    }
  });
}
