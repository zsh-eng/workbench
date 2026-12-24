# OPFS storage and deterministic simulation

See [large workloads and latency budgets](SCALE.md) for 500k and 1M records, the
indexed snapshot design, repeatable calibration and current results.

**Opt-in.** Existing IndexedDB stores remain authoritative. Start with the
[typed API and rollout checks](ROLLOUT.md). Use disposable profiles for the
rehearsals. Format upgrades, live writer handoff and account deletion still
need operational support.

The unit of storage is a versioned opaque record. An app chooses keys and
codecs. Its UI projects rows. The sync layer owns version order, pending
changes and the cursor. [Account design](PRODUCT.md) specifies how an app
should choose the library before it renders anything.

## Reproduce a failure

From the repository root, with the normal Bun install:

```sh
bun run --cwd packages/local-sync simulate --seed 42 --steps 300 --trace /tmp/trace.json
bun run --cwd packages/local-sync simulate --replay /tmp/trace.json --trace /tmp/replayed.json
cmp /tmp/trace.json /tmp/replayed.json
bun run heavy bun packages/local-sync/lab/run.ts --seed 1 --runs 10000 --steps 150
bun run heavy bun run --cwd packages/local-sync check:lab
bun run heavy bun run --cwd packages/local-sync build
SYNC_RUNS=128 SYNC_STEPS=80 bun run heavy bun run --cwd packages/local-sync test
OPFS_BENCH=1 bun run heavy bun run test:shared:e2e --config playwright.opfs.config.ts
```

[The runner](../lab/run.ts) prints JSON. A trace contains the seed, input
schedule, virtual delivery order and counters. A simulation failure writes a
reduced schedule for the same error to `sync-failure-<seed>.json` in the
working directory, or to `--trace`. Replay that file, fix the code and add the
small case to [the regression suite](../test/dst.test.ts). Use synthetic
values only. The schedule includes edit contents.

[The scheduler](../lab/simulator.ts) generates the entire input before running
it. Three devices have two tab caches each. A device has one simulated file.
Each local command runs atomically under the same serialization assumption
the worker gets from Web Locks. Requests and replies are separate virtual
events. Equal deadlines use insertion order. Queued replies to a restarted
device expire. A request already sent can reach the server. Clock rollback,
deletes, partitions, reordered pages, duplicate and missing replies, short IO
and torn appends all use the same [log](../src/opfs/log.ts) and
[replica](../src/opfs/replica.ts) code as the worker.

An independent oracle retains the highest (wall time, counter, device) of all
successful edits per key. The scheduler checks clock order, torn edits and
stale acknowledgements. After reconnecting it retries pending work, drains
three-row pages, drops caches, compares each replica and the server against
the oracle, and recounts rows, tombstones and UTF-8 bytes. The server is a
model. [HTTP integration tests](../test/opfs.test.ts) separately use the real
SyncClient, scoped HTTP, Hono routes and D1 statements on SQLite. Browser
tests use actual OPFS handles, independent workers and Web Locks.

The original full-replay implementation at seeds 1–10,000 and 150 steps produced 2,380,034 events, 541,832 successful
writes, 73,175 torn writes, 39,163 stale acknowledgements and 120,107
restarts. [Counters](evidence/simulation.json) matched across Bun and AOT.
Seed 42 at 300 steps had byte-identical traces. This is finite evidence.
It does not prove all schedules or browser power-loss behavior.

## Use the adapter

Start a dedicated module worker. [Synchronous OPFS handles](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemFileHandle/createSyncAccessHandle)
require a dedicated worker. Check storage availability before offering local
durability. On this Mac an ephemeral WebKit context failed to open OPFS.
The tests use disk-backed profiles on both browsers.

```ts
// storage.worker.ts
import { installWorker } from "@zsh-eng/local-sync/opfs/worker";
installWorker(self);
```

```ts
import { bind, connect, sync } from "@zsh-eng/local-sync/opfs";

// An explicit activation. Capture the generation before showing the
// decision. A later account change must make this operation fail.
const { db, close } = connect(
  new Worker(new URL("./storage.worker.ts", import.meta.url), {
    type: "module",
  }),
  onPeerInvalidation,
);
const profile = {
  app: "library",
  origin: verifiedScope.origin,
  owner: { kind: "account" as const, id: verifiedScope.userId },
};
const expected = await db({ op: "generation", profile });
const lease = await db({ op: "activate", profile, expected });
const stream = {
  ...lease,
  namespace: verifiedScope.namespace,
  epoch: verifiedScope.epoch,
};
const run = bind(db, stream);
await run({
  op: "edit",
  now: Date.now(),
  edits: [
    { key: "notes/1", value: JSON.stringify({ text: "One" }), expected: null },
  ],
});
const [note] = await run({ op: "read", keys: ["notes/1"] });
const usage = await run({ op: "stats" });
await sync(db, stream);
close();
```

- Use `join` for another tab of the verified profile. Reserve `activate` for
  initial setup and explicit profile changes. The app supplies an authenticated
  scope. Treat a changed epoch as recovery. Do not open an empty replacement
  on a scope error. A guest uses a separate stable ID and local epoch.
  A guest has no outbox or network transfer. No automatic guest adoption.
- Clear the old projection on switch. Abort old work and drop old responses
  in the view. Invalidation carries only app, origin and reason. Recheck the
  lease on resume, even after a missed broadcast. Storage checks the generation
  before each command. A → B → A invalidates the first A lease. This prevents
  accidental mixing by cooperating clients. It provides no encryption against
  code running in the same origin or a person with browser storage access.
- Pass `expected: version(note)` for compare-and-set. Null requires absence.
  Omit the field for a blind edit. A null value creates a tombstone. Batch
  keys must be unique. Local edits atomically commit the materialized record,
  pending index, clock and usage deltas. Conflict resolution is per key.
  Split independent fields into separate keys when they must both survive.
- `stats` returns active stream bytes, live row and UTF-8 key/value totals,
  tombstones, pending count, cursor, clock, device, bootstrap state and
  frame count. File size excludes the control log, staging and user files.
  Never export raw device IDs as telemetry. An optional edit `limit` tests
  local growth policy. Free and member values are illustrative. Admin is
  a permission. No server quota, billing or admin endpoint changed.

## Commit and recover

[One foreground lock](../src/opfs/profile.ts) per app and API origin guards the
profile generation, control log and data files. Each worker caches up to
eight indexes. An operation opens a handle, consumes the new suffix, runs,
closes the handle and releases the lock. A separate [transfer lock](../src/opfs/client.ts)
serializes network passes per stream. HTTP uses the pinned scope. An old
request can finish only in its original server scope. Every local reply
application checks the lease again. An unfiltered page can persist a
resume cursor in the same frame as its edits. Only a completed pull marks
bootstrap complete, including at cursor zero. A crash can repeat work.
Priority pages and push replies cannot skip the general pull.

Each frame starts with four big-endian 32-bit words for magic, length,
inverted length and CRC32 of the payload. The payload stores the file
identity, sequence and changes in UTF-8 JSON. A frame is limited to 64 MiB.
A write is acknowledged only after flush. Recovery truncates a short tail,
rejects invalid complete frames and flushes any replayed suffix before using
it. A failed flush has an ambiguous result. Reopen and inspect before
retrying a non-idempotent operation. CRC detects accidental corruption.
The recovery model assumes append-prefix failure and durable successful flushes.

A compacted data file begins with immutable sorted blocks and a checksummed
directory referenced by the control log. The append frames follow the directory.
A fresh worker reads the directory and replays the suffix. A point lookup
validates the block index and selected row. The point cache charges up to
16 MiB per snapshot for keys and values. The JS heap also contains runtime
overhead, directory entries, the pending index and unbounded newer log entries.
Use `run({op:"scan",prefix,limit:500,after})` to read bounded pages including
tombstones. Omit `after` on the first page. Point lists retain caller order.
A full read merges in ascending key order.

`await db({ op: "compact", stream })` writes live state, pending keys, clock,
cursor and tombstones to an alternate slot. It flushes the new snapshot
before publishing the pointer and releases the old space afterwards. Check
`reclaimed` for cleanup failure. Staged snapshots never enter a tab cache.
The [compactor](../src/opfs/profile.ts) reserves the spare slot under a
separate maintenance lock. Use the high-level `compact()` to run it in its
own worker. It pins the source length, replays up to a 256 KiB budget per
slice and finishes whole frames even if they exceed the budget. Sorted
output is built between foreground operations. Input access and publication
check the lease and active slot under the foreground lock. After the base
flush it copies later transactions in order, including pending edits. It
closes the target before publishing. After 64 unsuccessful catch-up passes
it reports `busy` and leaves the original active.

Budget space for both copies and heap for a second copy of the uncompacted
suffix. The first log-only build can need substantial memory. A worker
restart discards its cache. A failed publication flush still requires a
reopen to determine which slot won. The profile control log grows on
switches and compactions.

## Original full-replay measurements

[Raw samples](evidence/opfs-browser.json) and [Playwright harness](../../../apps/sync-server/e2e/opfs.spec.ts).
Apple M1 Pro, Chromium 147 and WebKit 26.4. Each cell in the read columns
shows deterministic scattered keys, median milliseconds across 12 trials,
**direct IndexedDB / worker OPFS**. The IndexedDB control issues gets in
one readonly transaction. OPFS looks up warm indexed rows and copies them
back over the worker boundary. Both return the same records. Single-key
WebKit timings below clock resolution appear as zero.

| Engine   |    Rows |     1 key |   100 keys |   500 keys | Reopen OPFS (ms) |
| -------- | ------: | --------: | ---------: | ---------: | ---------------: |
| Chromium |   1,000 | 0.2 / 1.0 |  1.2 / 1.6 | 6.25 / 3.2 |               38 |
| Chromium |  10,000 | 0.2 / 1.2 | 1.5 / 1.75 |  5.8 / 3.1 |             61.7 |
| Chromium | 100,000 | 0.2 / 1.4 | 2.15 / 1.8 |     10 / 3 |            370.3 |
| WebKit   |   1,000 |     0 / 1 |      3 / 1 |   17.5 / 3 |               42 |
| WebKit   |  10,000 |     0 / 1 |      4 / 1 | 14.5 / 2.5 |               71 |
| WebKit   | 100,000 |     0 / 1 |      6 / 2 | 25.5 / 3.5 |              451 |

Each library grew by pages of 500 synthetic records with about 400 characters
per value. The 100k file was about 61.5 MB. Reopen is one fresh worker and
full replay with a warm OS cache. Before bounded read-ahead and the checksum
loop change, one 100k sample took 508 ms and 1,012 ms respectively. Other
workloads ran on the machine. These probes include no real network or UI
rendering. No IDB cache, native device, heap or battery comparison was made.
The initial implementation held all values in memory. The [new snapshot](../src/opfs/snapshot.ts)
uses a sparse index after explicit compaction. Check heap use on iPhone before
considering any migration.

## Runtime decision

Use TypeScript and native promises for one implementation shared by tests
and browsers. Explicit file, clock and scheduler boundaries let the simulator
control failure points. We did not need another runtime or a WASM boundary.
Reconsider Rust if a measured codec or indexing bottleneck warrants it.

[Bun AOT](https://bun.com/docs/compiler/aot) is an optional native runner.
Run `bun run heavy /path/to/bun-1.5 packages/local-sync/lab/bench-aot.ts`
with a Bun 1.5 binary. The [benchmark](../lab/bench-aot.ts) alternates run
order, includes process startup and compares counters. [Six trials per
mode](evidence/bun-aot.json) on Bun 1.5.0 had medians of 32.8 ms
with the standard runtime and 14.05 ms AOT for one 100-step schedule, then
298.2 ms and 235.95 ms for 200 schedules. Compilation took 732 ms and produced
a 59.9 MB executable. The first native launch took 854 ms. Use ordinary Bun
for iteration. A long-lived or repeatedly invoked fuzzing job can amortize
the build. This compiler produces no performance change in the PWA.
