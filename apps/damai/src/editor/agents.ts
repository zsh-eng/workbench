import type { EditorView } from "@codemirror/view";
import type { AgentFeed } from "../vault/agent-feed";
import type { Entry } from "../vault/types";
import type { PresenceView } from "../vault/presence";
import type { Buffer } from "./documents";
import { publish, retainAgents } from "./agent-layer";
import { mapMark, type SelectionJob, type SelectionReply } from "./agent-positions";

type Slot = {
  views: Set<EditorView>;
  key: number;
  base: Entry;
  peers: readonly PresenceView[];
  cached: boolean;
  release: () => void;
};
type Job = {
  buffer: Buffer;
  slot: Slot;
  base: Entry;
  key: number;
  request: number;
  peers: readonly PresenceView[];
};

// Expiry refreshes and unrelated peers do not move a visible cursor.
function sameReport(a: PresenceView, b: PresenceView) {
  const x = a.selection,
    y = b.selection;
  return (
    a === b ||
    (a.session === b.session &&
      a.seq === b.seq &&
      a.label === b.label &&
      a.kind === b.kind &&
      x.anchor.cursor === y.anchor.cursor &&
      x.anchor.after === y.anchor.after &&
      x.head.cursor === y.head.cursor &&
      x.head.after === y.head.after &&
      x.frontiers.length === y.frontiers.length &&
      x.frontiers.every(
        (v, i) => v.counter === y.frontiers[i]!.counter && v.peer === y.frontiers[i]!.peer,
      ))
  );
}

// One resolver for the workspace, one job per file across all of its views.
// Coalesce at the file boundary, before copying any note text into a worker.
export class AgentDisplays {
  private slots = new Map<Buffer, Slot>();
  private pending = new Set<Buffer>();
  private worker?: Worker;
  private active?: Job;
  private peers: readonly PresenceView[] = [];
  private serial = 0;
  private idle?: ReturnType<typeof setTimeout>;
  private release: () => void;
  constructor(feed: AgentFeed) {
    this.release = feed.subscribe((peers) => {
      this.peers = peers;
      for (const [buffer, slot] of this.slots) this.refresh(buffer, slot);
    });
  }

  attach(buffer: Buffer, view: EditorView) {
    let slot = this.slots.get(buffer);
    if (!slot) {
      const release = buffer.observeBase(() => {
        const current = this.slots.get(buffer);
        if (current) this.refresh(buffer, current);
      });
      slot = {
        views: new Set(),
        key: ++this.serial,
        base: buffer.basis,
        peers: [],
        cached: false,
        release,
      };
      this.slots.set(buffer, slot);
    }
    slot.views.add(view);
    if (this.peers.length) this.refresh(buffer, slot, true);
    return () => {
      slot.views.delete(view);
      if (!slot.views.size) {
        slot.release();
        this.pending.delete(buffer);
        this.slots.delete(buffer);
        this.forget(slot);
      }
    };
  }
  private forget(slot: Slot) {
    if (this.worker) this.worker.postMessage({ release: slot.key });
    slot.key = ++this.serial;
    slot.cached = false;
    if (this.worker && !Array.from(this.slots.values()).some((other) => other.peers.length)) {
      clearTimeout(this.idle);
      this.idle = setTimeout(() => this.stopWorker(), 10000);
    }
  }
  private refresh(buffer: Buffer, slot: Slot, joining = false) {
    const base = buffer.basis;
    const peers = base.deleted ? [] : this.peers.filter((peer) => peer.file === base.id);
    const previous = slot.peers;
    const same =
      peers.length === previous.length && peers.every((p, i) => sameReport(p, previous[i]!));
    if (same && base === slot.base && !joining) return;
    if (!same) slot.peers = peers;
    if (!peers.length) {
      if (previous.length) {
        this.forget(slot);
        for (const view of slot.views) publish(view, []);
      }
      this.pending.delete(buffer);
      slot.base = base;
      return;
    }
    // Remove expired or departing agents immediately, even while a
    // costly snapshot for a different selection is still resolving.
    if (!same && previous.some((old) => !peers.some((now) => now.session === old.session))) {
      const live = new Set(peers.map((p) => p.session));
      for (const view of slot.views) retainAgents(view, live);
    }
    if (slot.base !== base) {
      this.forget(slot);
      slot.base = base;
    }
    clearTimeout(this.idle);
    if (
      this.active?.slot === slot &&
      this.active.key === slot.key &&
      this.active.peers === slot.peers
    )
      return;
    this.pending.add(buffer);
    this.start();
  }
  private start() {
    if (this.active) return;
    const buffer = this.pending.values().next().value;
    if (!buffer) return;
    this.pending.delete(buffer);
    const slot = this.slots.get(buffer)!;
    const { base, peers, key } = slot;
    const request = ++this.serial;
    try {
      if (!this.worker) {
        const worker = (this.worker = new Worker(new URL("./agents.worker.ts", import.meta.url), {
          type: "module",
        }));
        worker.onmessage = ({ data }: MessageEvent<SelectionReply>) => {
          if (this.worker === worker) this.finish(data);
        };
        worker.onmessageerror = worker.onerror = () => {
          if (this.worker === worker) this.stopWorker();
        };
      }
      this.active = { buffer, slot, key, base, peers, request };
      const job: SelectionJob = {
        key,
        request,
        agents: peers,
        base: slot.cached
          ? undefined
          : { kind: base.kind, id: base.id, text: base.text, snapshot: base.snapshot },
      };
      this.worker.postMessage(job);
    } catch {
      this.stopWorker();
    }
  }
  private finish(reply: SelectionReply) {
    const job = this.active;
    if (!job || job.request !== reply.request) return;
    this.active = undefined;
    const { buffer, slot, base, peers } = job;
    if (
      this.slots.get(buffer) === slot &&
      slot.key === job.key &&
      buffer.basis === base &&
      slot.peers.length
    ) {
      slot.cached = reply.cached;
      if (reply.missing) this.pending.add(buffer);
      // A peer can move repeatedly within one journal sequence. Keep the
      // last visible mark until the latest coalesced selection resolves.
      else if (slot.peers === peers) {
        const local = buffer.pending;
        const mapped = local ? reply.marks.map((mark) => mapMark(mark, local)) : reply.marks;
        for (const view of slot.views) publish(view, mapped);
      }
    }
    this.start();
  }
  private stopWorker() {
    clearTimeout(this.idle);
    this.worker?.terminate();
    this.worker = undefined;
    this.active = undefined;
    this.pending.clear();
    for (const slot of this.slots.values()) {
      slot.peers = [];
      slot.cached = false;
      for (const view of slot.views) publish(view, []);
    }
  }
  close() {
    this.release();
    clearTimeout(this.idle);
    this.stopWorker();
    for (const slot of this.slots.values()) slot.release();
    this.slots.clear();
  }
}
