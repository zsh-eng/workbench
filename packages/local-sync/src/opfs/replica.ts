import { ReplicaError } from "./errors.js";
import { compareSyncHlc, observeSyncHlc, tickSyncHlcBatch } from "../clock.js";
import {
  compareSyncVersions,
  syncDeviceIdSchema,
  syncPushChangeSchema,
  syncRecordSchema,
  type SyncHlc,
  type SyncPushChange,
  type SyncRecord,
} from "../protocol.js";
import { Log, type Disk, type Mutation } from "./log.js";

export interface Usage {
  rows: number;
  bytes: number;
}
export const plans = {
  free: { rows: 50_000, bytes: 256 * 1024 ** 2 },
  member: { rows: 500_000, bytes: 2 * 1024 ** 3 },
};

export interface Edit {
  key: string;
  value: string | null;
  /** Some protocols retain a complete encoded row on deletion. */
  isDeleted?: boolean;
  schemaVersion?: number;
  /** Omit for blind writes. Null requires a key that has never existed. */
  expected?: string | null;
}

export type Command =
  | { op: "read"; keys?: string[] }
  | { op: "scan"; prefix: string; after?: string; limit: number }
  | { op: "stats" }
  | { op: "edit"; edits: Edit[]; now: number; limit?: Usage }
  | { op: "pending" }
  | {
      op: "receive";
      records: SyncRecord[];
      sent?: SyncPushChange[];
      resumeCursor?: number;
    }
  | { op: "checkpoint"; cursor: number };

export interface Row extends SyncPushChange {
  deviceId: string;
  serverSeq: number;
}
export function version(row: Row) {
  return JSON.stringify([row.deviceId, row.hlc.wallTimeMs, row.hlc.counter]);
}
const utf8 = new TextEncoder();
function account(usage: Usage, row: Row | undefined, sign: number) {
  if (!row || row.isDeleted) return;
  usage.rows += sign;
  usage.bytes +=
    sign * (utf8.encode(row.key).length + utf8.encode(row.value).length);
}
export function checkGrowth(before: Usage, after: Usage, limit: Usage) {
  for (const name of ["rows", "bytes"] as const) {
    if (!Number.isSafeInteger(limit[name]) || limit[name] < 0)
      throw new Error("Invalid quota");
    if (after[name] > Math.max(limit[name], before[name]))
      throw new ReplicaError("quota", "quota_exceeded:" + name);
  }
}

export interface Stats extends Usage {
  deviceId: string;
  cursor: number;
  bootstrapped: boolean;
  hlc: SyncHlc;
  pending: number;
  tombstones: number;
  slot: number;
  fileBytes: number;
  frames: number;
}

export interface Results {
  stats: Stats;
  read: Row[];
  scan: Row[];
  pending: SyncPushChange[];
  checkpoint: void;
  edit: Row[];
  receive: { applied: number; skipped: number; keptLocal: string[] };
}

/** Every invocation runs inside a single exclusive file lock. No network or callbacks. */
export function execute<C extends Command>(
  log: Log,
  disk: Disk,
  guest: boolean,
  createId: () => string,
  cmd: C,
): Results[C["op"]];
export function execute(
  log: Log,
  disk: Disk,
  guest: boolean,
  createId: () => string,
  cmd: Command,
): Results[keyof Results] {
  log.refresh(disk);
  if (
    guest &&
    cmd.op !== "stats" &&
    cmd.op !== "edit" &&
    cmd.op !== "read" &&
    cmd.op !== "scan"
  )
    throw new Error("Guest profiles cannot sync");
  let deviceId = log.get("meta", "device");
  if (!deviceId) {
    deviceId = syncDeviceIdSchema.parse(createId());
    log.commit(disk, [["meta", "device", deviceId]]);
  }
  function get(key: string): Row | undefined {
    const encoded = log.row(disk, key);
    return encoded === undefined ? undefined : JSON.parse(encoded);
  }
  const checkpoint = log.get("meta", "cursor");
  const cursor = Math.max(
    Number(checkpoint ?? 0),
    Number(log.get("meta", "resume") ?? 0),
  );
  const hlc: SyncHlc = JSON.parse(
    log.get("meta", "clock") ?? '{"wallTimeMs":0,"counter":0}',
  );
  const usage: Usage = JSON.parse(
    log.get("meta", "usage") ?? '{"rows":0,"bytes":0}',
  );
  const after = { ...usage };
  const writes: Mutation[] = [];
  let total = log.rowCount();
  function put(row: Row, pending: boolean, old: Row | undefined) {
    if (!old) total++;
    account(after, old, -1);
    account(after, row, 1);
    writes.push(
      ["rows", row.key, JSON.stringify(row)],
      ["pending", row.key, pending ? "1" : null],
    );
  }
  function save(clock: SyncHlc) {
    if (!writes.length && compareSyncHlc(clock, hlc) === 0) return;
    writes.push(
      ["meta", "clock", JSON.stringify(clock)],
      ["meta", "usage", JSON.stringify(after)],
      ["meta", "rowCount", String(total)],
    );
    log.commit(disk, writes);
  }
  switch (cmd.op) {
    case "stats":
      return {
        ...usage,
        deviceId,
        cursor,
        bootstrapped: checkpoint !== undefined,
        hlc,
        pending: log.count("pending"),
        tombstones: total - usage.rows,
        slot: Number(log.get("meta", "slot") ?? 0),
        fileBytes: log.bytes,
        frames: log.revision,
      };
    case "scan": {
      if (!Number.isSafeInteger(cmd.limit) || cmd.limit < 1 || cmd.limit > 500)
        throw new Error("Invalid scan limit");
      const page: Row[] = [];
      for (const [, value] of log.rows(disk, cmd.prefix, cmd.after)) {
        page.push(JSON.parse(value));
        if (page.length === cmd.limit) break;
      }
      return page;
    }
    case "read":
      return cmd.keys
        ? cmd.keys.flatMap((key) => get(key) ?? [])
        : Array.from(log.rows(disk), ([, value]) => JSON.parse(value) as Row);
    case "pending":
      return Array.from(log.entries("pending"), ([key]) => {
        const { deviceId: _id, serverSeq: _seq, ...change } = get(key)!;
        return change;
      });
    case "checkpoint":
      if (!Number.isSafeInteger(cmd.cursor) || cmd.cursor < 0)
        throw new Error("Invalid checkpoint");
      if (
        cmd.cursor >= cursor &&
        (checkpoint === undefined ||
          cmd.cursor !== Number(checkpoint) ||
          log.get("meta", "resume") !== undefined)
      )
        log.commit(disk, [
          ["meta", "cursor", String(cmd.cursor)],
          ["meta", "resume", null],
        ]);
      return;
    case "edit": {
      unique(cmd.edits);
      const clocks = tickSyncHlcBatch(hlc, cmd.edits.length, cmd.now);
      const rows = cmd.edits.map((edit, i) => {
        const old = get(edit.key);
        if (
          edit.expected !== undefined &&
          edit.expected !== (old ? version(old) : null)
        )
          throw new ReplicaError("conflict", "Version conflict");
        const change = syncPushChangeSchema.parse({
          key: edit.key,
          value: edit.value ?? "",
          isDeleted: edit.value === null || edit.isDeleted === true,
          schemaVersion: edit.schemaVersion ?? old?.schemaVersion ?? 1,
          hlc: clocks[i],
        });
        const row = { ...change, deviceId, serverSeq: 0 };
        put(row, !guest, old);
        return row;
      });
      if (cmd.limit) checkGrowth(usage, after, cmd.limit);
      save(clocks.at(-1) ?? hlc);
      return rows;
    }
    case "receive": {
      unique(cmd.records);
      const sent = cmd.sent;
      if (cmd.resumeCursor !== undefined) {
        const resume = cmd.resumeCursor;
        if (
          sent ||
          !Number.isSafeInteger(resume) ||
          resume < 0 ||
          cmd.records.some((r) => r.serverSeq > resume)
        )
          throw new Error("Invalid page checkpoint");
        if (resume > cursor) writes.push(["meta", "resume", String(resume)]);
      }
      if (sent && sent.length !== cmd.records.length)
        throw new Error("Missing push results");
      const keptLocal: string[] = [];
      let applied = 0;
      for (const [i, input] of cmd.records.entries()) {
        const row = syncRecordSchema.parse(input);
        const current = get(row.key);
        const request = sent?.[i];
        if (sent && request?.key !== row.key)
          throw new Error("Wrong push result");
        if (current && log.get("pending", row.key)) {
          if (
            (request && compareSyncHlc(request.hlc, current.hlc) !== 0) ||
            compareSyncVersions(current, row) > 0
          ) {
            keptLocal.push(row.key);
            continue;
          }
        } else if (current && current.serverSeq >= row.serverSeq) continue;
        put(row, false, current);
        applied++;
      }
      save(
        observeSyncHlc(
          hlc,
          cmd.records.map((row) => row.hlc),
        ),
      );
      return { applied, skipped: cmd.records.length - applied, keptLocal };
    }
  }
}

function unique(rows: readonly { key: string }[]) {
  if (new Set(rows.map((row) => row.key)).size !== rows.length)
    throw new Error("Duplicate key");
}
