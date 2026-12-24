import { Log } from "../src/opfs/log.js";
import { execute, type Command, type Row } from "../src/opfs/replica.js";
import type { SyncRecord } from "../src/protocol.js";
import { PowerLoss, SimDisk } from "./disk.js";

type Link = "ok" | "lost" | "duplicate";
type Action = { node: number; tab: number } & (
  | { op: "restart" | "partition" }
  | {
      op: "edit";
      key: string;
      value: string | null;
      wall: number;
      cut?: number;
    }
  | { op: "push" | "pull"; delay: number; returnDelay: number; link: Link }
);
export type Schedule = Action[];

export function generate(seed: number, steps: number): Schedule {
  let state = seed >>> 0;
  function pick(n: number) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 4294967296) * n);
  }
  return Array.from({ length: steps }, (_, i): Action => {
    const peer = { node: pick(3), tab: pick(2) };
    const choice = pick(100);
    if (choice < 8) return { ...peer, op: "restart" };
    if (choice < 16) return { ...peer, op: "partition" };
    if (choice < 57)
      return {
        ...peer,
        op: "edit",
        key: "k" + pick(6),
        value: pick(5) ? "v" + i : null,
        wall: 1000 + pick(10),
        ...(pick(5) ? {} : { cut: pick(540) }),
      };
    const fault = pick(5);
    return {
      ...peer,
      op: choice < 81 ? "push" : "pull",
      delay: pick(8),
      returnDelay: pick(14),
      link: fault === 0 ? "lost" : fault === 1 ? "duplicate" : "ok",
    };
  });
}

class Device {
  readonly disk = new SimDisk();
  tabs = [new Log("library"), new Log("library")];
  offline = false;
  generation = 0;
  constructor(readonly id: string) {
    this.disk.chunk = 113;
    this.run(0, { op: "stats" });
  }
  restart() {
    this.generation++;
    this.tabs = [new Log("library"), new Log("library")];
  }
  run<C extends Command>(tab: number, cmd: C) {
    return execute(this.tabs[tab]!, this.disk, false, () => this.id, cmd);
  }
}

// Independent total-order oracle. It only sees acknowledged local edits.
function rank(row: Row) {
  return [
    String(row.hlc.wallTimeMs).padStart(16, "0"),
    String(row.hlc.counter).padStart(16, "0"),
    row.deviceId,
  ].join("/");
}
function same(a: Row | undefined, b: Row) {
  return (
    a &&
    rank(a) === rank(b) &&
    a.value === b.value &&
    a.isDeleted === b.isDeleted
  );
}

interface Event {
  time: number;
  label: string;
  run(): void;
}

export function simulate(schedule: Schedule, trace?: string[]) {
  const devices = ["a", "b", "c"].map((id) => new Device(id));
  const expected = new Map<string, Row>();
  const server = new Map<string, SyncRecord>();
  let head = 0;
  let now = 0;
  const queue: Event[] = [];
  const metrics = {
    events: 0,
    writes: 0,
    torn: 0,
    lost: 0,
    duplicates: 0,
    restarts: 0,
    partitions: 0,
    stale: 0,
    head: 0,
  };
  function later(delay: number, label: string, run: () => void) {
    const event = { time: now + delay, label, run };
    const i = queue.findIndex((other) => other.time > event.time);
    queue.splice(i < 0 ? queue.length : i, 0, event);
  }
  function step(event: Event) {
    now = event.time;
    trace?.push(now + " " + event.label);
    metrics.events++;
    event.run();
  }
  function drain(until: number) {
    while (queue.length && queue[0]!.time <= until) step(queue.shift()!);
  }

  function perform(action: Action) {
    const device = devices[action.node]!;
    const { tab, op } = action;
    if (action.op === "partition") {
      device.offline = !device.offline;
      metrics.partitions++;
      return;
    }
    if (action.op === "restart") {
      device.restart();
      metrics.restarts++;
      return;
    }
    if (action.op === "edit") {
      const { key, value, wall, cut } = action;
      const before = device.run(tab, { op: "stats" });
      const prior = device.run(tab, { op: "read", keys: [key] })[0];
      device.disk.budget = cut ?? Infinity;
      try {
        const row = device.run(tab, {
          op: "edit",
          now: wall,
          edits: [{ key, value }],
        })[0]!;
        const previous = expected.get(key);
        if (prior && rank(row) <= rank(prior))
          throw new Error("Clock regression");
        if (!previous || rank(previous) < rank(row)) expected.set(key, row);
        metrics.writes++;
      } catch (error) {
        if (!(error instanceof PowerLoss)) throw error;
        device.restart();
        metrics.torn++;
        const after = device.run(tab, { op: "stats" });
        if (JSON.stringify(after) !== JSON.stringify(before))
          throw new Error("Torn write became visible");
      } finally {
        device.disk.budget = Infinity;
      }
      return;
    }
    if (!("delay" in action)) throw new Error("Unknown operation");
    if (device.offline) {
      metrics.lost++;
      return;
    }
    const generation = device.generation;
    const sent = op === "push" ? device.run(tab, { op: "pending" }) : undefined;
    const cursor = device.run(tab, { op: "stats" }).cursor;
    const name = device.id + tab + " " + op;
    later(action.delay, name + " request", () => {
      if (device.offline) {
        metrics.lost++;
        return;
      }
      const records = sent
        ? sent.map((change) => {
            const old = server.get(change.key);
            const row = { ...change, deviceId: device.id, serverSeq: head + 1 };
            if (old && rank(old) >= rank(row)) return old;
            head++;
            server.set(change.key, row);
            return row;
          })
        : [...server.values()]
            .filter((row) => row.serverSeq > cursor)
            .sort((a, b) => a.serverSeq - b.serverSeq)
            .slice(0, 3);
      const checkpoint = records.at(-1)?.serverSeq ?? cursor;
      if (action.link === "lost") {
        metrics.lost++;
        return;
      }
      function deliver() {
        if (device.offline || generation !== device.generation) {
          metrics.lost++;
          return;
        }
        const pending = sent ? device.run(tab, { op: "pending" }) : [];
        device.run(tab, { op: "receive", records, sent });
        if (!sent) {
          device.run(tab, { op: "checkpoint", cursor: checkpoint });
          return;
        }
        for (const edit of pending) {
          const original = sent.find((r) => r.key === edit.key);
          if (
            !original ||
            JSON.stringify(original.hlc) === JSON.stringify(edit.hlc)
          )
            continue;
          metrics.stale++;
          const current = device
            .run(tab, { op: "pending" })
            .find((r) => r.key === edit.key);
          if (JSON.stringify(current) !== JSON.stringify(edit))
            throw new Error("Stale ack erased edit");
        }
      }
      later(action.returnDelay, name + " reply", deliver);
      if (action.link === "duplicate") {
        metrics.duplicates++;
        later(action.returnDelay + 3, name + " duplicate", deliver);
      }
    });
  }

  schedule.forEach((action, i) => {
    drain(i);
    step({
      time: i,
      label: JSON.stringify(action),
      run: () => perform(action),
    });
  });
  drain(Infinity);
  // Heal all links, retry outboxes, then drain the bounded three-row pages.
  for (const device of devices) device.offline = false;
  const pages = Math.ceil(expected.size / 3);
  for (let round = 0; round <= pages; round++) {
    const op = round === 0 ? "push" : "pull";
    for (const node of devices.keys()) {
      perform({ op, node, tab: 0, delay: 0, returnDelay: 0, link: "ok" });
      drain(Infinity);
    }
  }
  if (server.size !== expected.size) throw new Error("Server key count");
  for (const [key, row] of expected) {
    if (!same(server.get(key), row)) throw new Error("Wrong winner " + key);
  }
  for (const device of devices) {
    device.restart();
    const stats = device.run(0, { op: "stats" });
    const rows = device.run(1, { op: "read" });
    if (stats.pending || stats.cursor !== head || rows.length !== expected.size)
      throw new Error("Incomplete recovery " + device.id);
    let bytes = 0,
      live = 0;
    for (const row of rows) {
      if (!same(expected.get(row.key), row))
        throw new Error("Divergent replica " + device.id);
      if (!row.isDeleted) {
        live++;
        bytes += new TextEncoder().encode(row.key + row.value).length;
      }
    }
    if (
      stats.rows !== live ||
      stats.bytes !== bytes ||
      stats.tombstones !== rows.length - live
    )
      throw new Error("Usage drift");
  }
  metrics.head = head;
  return metrics;
}

/** Delete chunks only if the same failure remains reproducible. */
export function shrink(
  input: Schedule,
  fails: (schedule: Schedule) => boolean,
) {
  let current = input;
  for (let n = Math.ceil(input.length / 2); n >= 1; n = Math.floor(n / 2)) {
    for (let i = 0; i < current.length; ) {
      const trial = [...current.slice(0, i), ...current.slice(i + n)];
      if (fails(trial)) current = trial;
      else i += n;
    }
  }
  return current;
}
