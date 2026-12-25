# Sync engine decisions and evidence

Start with the edit someone cannot afford to lose. A highlight must survive a
crash before the first network request. A second device must eventually see
the winning edit after both devices reconnect. Measure those events separately.

## What commits where

1. In one IndexedDB transaction, write the row and its pending version to
   the outbox. [Dexie middleware](../src/dexie/middleware.ts) reserves a
   hybrid logical clock (HLC) before writing. Gaps after an abort are OK.
   Render local state as soon as that transaction commits.
2. Pin origin, user, namespace, stream epoch and device for a pass.
   A cold device discovers its scope once. A bound device sends it on each
   request. The [host](../../../apps/sync-server/src/index.ts) authenticates,
   compares the header with its current scope and refuses mismatches before
   accessing records. Check the echoed scope. A late reply must never bind a
   replacement device. A stale account or epoch needs explicit recovery.
3. Pull a fixed window of server sequences. Commit one page while fetching
   the next. Store the cursor **after** the data transaction. A crash in the
   gap replays a page. Never checkpoint a partly applied page. The separate
   [priority restore](PRIORITY_RESTORE.md) can paint the shelf early, but only
   a complete, unfiltered pull advances the durable cursor.
4. Push bounded batches. [D1](../src/hono/d1.ts) stores one winner per scoped
   key ordered by wall time, logical counter and device ID. An accepted
   write gets a fresh sequence. A repeated push returns the current winner.
   Compare the sent snapshot to the pending edit in the same transaction
   that clears it. On lost acknowledgement, retry. A push answer cannot
   advance a pull cursor because it may skip other writers.
5. Keep binary transfer independent. A missing EPUB must not delay a note.
   Preserve deletion markers until a retention protocol can prove old
   replicas cannot resurrect data.

This is per-key convergence. Two offline edits to different fields of one
record can still overwrite one another. Prefer separate keys for independent
intent. Use immutable event IDs for review history. Keep a recoverable competing
version for authored text where silently taking one winner is unacceptable.
Treat a reading position as a deliberate move, including a move backwards.
These are app decisions. Do not infer the user's intention from the largest
page number or promise conflict-free text editing from a single timestamp.

## Connection plan

The existing [per-user Durable Object](../../../apps/sync-server/src/notifier.ts)
fans out hints on `/api/events` for CLI watchers. D1 owns committed state.
A [Durable Object](https://developers.cloudflare.com/durable-objects/) is a
named coordinator that can own storage and sockets. Its
[hibernation API](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)
keeps accepted sockets connected while the object sleeps. Assume the object
can restart with no heap state. A [page can freeze or be discarded](https://developer.chrome.com/docs/web-platform/page-lifecycle-api).

Next increment for web clients, still proposed:

- Extend Reader's [per-pass lock](../../../apps/reader/src/lib/sync-service.ts) to elect one active owner per app origin and account with a
  [Web Lock](https://developer.mozilla.org/en-US/docs/Web/API/Web_Locks_API).
  Coordinate tabs over BroadcastChannel. Keep local editing independent.
  Different app origins cannot share this lock. Subscribe once for all of
  Arctic's namespaces, and keep each namespace's cursor separate.
- Before enabling web watchers, verify browser origin policy, session
  expiry, logout and account switching. Bind the connection to a session
  generation. Revoke old subscriptions. Minimize hints to a namespace
  and optional high-water mark. Never put record values in a wake-up.
- Connect, then pull. On any relevant hint during a pass, set one dirty bit
  and pull again after it finishes. Keep HTTP catch-up on reconnect, resume
  and an infrequent safety timer for missed notifications. Never copy the
  hinted cursor into storage. A dropped or duplicated hint affects latency.
- Back off with jitter. Release ownership when frozen or signed out. Recover
  from a dead owner before slowing the existing periodic checks. Test the
  race between subscription and first pull, duplicate owners, eviction,
  idle timeout, a silent partition, account revocation and hint storms.
- Track connection, auth, restore, pending edits, transfer and notification
  health independently. A quiet or disconnected socket says nothing about
  whether an edit committed. Reuse the [controller](SYNC_STATES.md) and
  [metadata-only journal](SYNC_HISTORY.md). A network failure must never
  sign a person out.

[Cloudflare Tunnel](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/)
publishes a service running behind a private network over an outbound connector.
[Tailscale](https://tailscale.com/docs/concepts/what-is-tailscale) connects
enrolled machines on a private network. Both are useful for private hosts or
test devices. The existing Worker already has a public endpoint. Neither
supplies application cursors, permissions, conflict policy or durable replay.

## What to measure

Keep client request traces, browser commit timings and end-to-end replication
latency separate. Track local edit to durable commit, oldest pending edit,
remote commit to visible update, first useful screen, full catch-up, bytes,
request count, long tasks, peak memory and retries per logical change.
Report p50 and p95 by browser, device, RTT, cold or warm state, pending keys
and payload distribution. Compare the same seeded workload before and after.

### Scope requests

The [regression test](../test/simulation.test.ts) uses the HTTP adapter, Hono
handlers and actual SQL on SQLite. These are application requests, excluding
CORS preflights, session checks, files and extra stream windows.

| One full sync, no priority filter | Before | Now | Now, in order      |
| --------------------------------- | -----: | --: | ------------------ |
| Cold, empty                       |      3 |   2 | state, pull-stream |
| Warm, idle                        |      3 |   1 | pull-stream        |
| Warm, one pending edit            |      4 |   2 | pull-stream, push  |

An explicit standalone `push()` and `remote.getScope()` refresh scope.
Only a transport enforcing the expected scope on every exchange may accept
`"allow-bound"`. A server mismatch still stops the pass with 409. The number
of requests saved is measured. Time saved depends on the actual transport.

### Browser storage

Tuomas Artman's [announcement](https://x.com/artman/status/2122695878440067171)
described a Rust database on the origin private file system (OPFS) and a
roughly 600× result for Linear's multi-key workload. The 100× batch-write
comparison in [his replies](https://www.teapaw.org/artman/with_replies) was
against SQLite. Neither establishes our expected speedup. The post does not supply
a reproducible benchmark for those figures.
[OPFS](https://developer.mozilla.org/en-US/docs/Web/API/File_System_API/Origin_private_file_system)
offers file primitives, including synchronous worker access. It leaves the
database responsible for indexes, atomic commits and recovery.

Keep IndexedDB. The [matched browser trials](WB_QUERIES.md) compared
the same index on both stores. The OPFS pilot and CLI verifier were retired.
Use the [Reader comparison](READER_BENCH.md) for import and sync timings.

### Outbox lookups during restore

[The Dexie adapter](../src/dexie/storage.ts) reads at most one page of
outbox keys. If the result is shorter than the page, it contains every
pending key. Only matches need value reads. Otherwise the adapter checks
every incoming key. A single row goes straight to its normal lookup. The
probe, conflict checks and puts share one read/write transaction.

[The adapter test](../test/dexie.test.ts) checks 500 incoming rows with
0, 1, 2, 500 and 501 pending keys. With one competing edit and one
unrelated edit, one value is fetched. A full probe still reads all 500
values by key. These are request counts, not elapsed times.

### Previous empty-outbox optimization

The following measurements compared the original per-key reads with a
one-key probe that skipped value reads only for an empty outbox. They
predate the intersection check.

Local headless browser sample, 500 synthetic notes with 400-character bodies,
40 timed pages per adapter per browser and condition. The
[kit step](../../../apps/reader/test/e2e/kit/sync-page.ts) times prepared
records through IndexedDB commit in the real Reader schema, excluding
network, setup and validation. Both bundles use the same browser and database
in alternating before/after/after/before blocks. Each run checks the row count.

| Engine   | Pending edits | Median before → after (ms) | p95 before → after (ms) |
| -------- | ------------: | -------------------------: | ----------------------: |
| WebKit   |             0 |                    46 → 26 |                 93 → 57 |
| WebKit   |   1 competing |                  40.5 → 41 |                131 → 83 |
| Chromium |             0 |                  201 → 207 |               375 → 362 |
| Chromium |   1 competing |                  197 → 197 |               368 → 366 |

On WebKit the empty case improved in 37 of 40 adjacent pairs. With a
competing edit there was no clear median improvement. Chromium timings
drifted from tens to hundreds of milliseconds within a run, even after
reusing one database. Treat Chromium as inconclusive. Check a physical
phone and a long mixed restore before extrapolating. Timing data is noisy.
The request counts and number of skipped lookups are deterministic.

From the repository root, use an isolated baseline. Start a Reader e2e
server on a free port in another terminal, e.g. `cd apps/reader &&
E2E_PORT=5296 bun run e2e:serve`. Stop it when done.

```sh
export SYNC_COMPARE_DIR=$(mktemp -d)
git archive da3ac541 packages/local-sync/src | tar -x -C "$SYNC_COMPARE_DIR"
ln -s "$PWD/packages/local-sync/node_modules" "$SYNC_COMPARE_DIR/packages/local-sync/node_modules"
bun build "$SYNC_COMPARE_DIR/packages/local-sync/src/dexie/storage.ts" --target browser --outfile "$SYNC_COMPARE_DIR/before.js"
bun build packages/local-sync/src/dexie/storage.ts --target browser --outfile "$SYNC_COMPARE_DIR/after.js"
cd apps/reader
E2E_PORT=5296 bun run heavy bun run kit time / --browser webkit \
  --before test/e2e/kit/signed-out.ts --storage sync-pending=0 \
  --steps test/e2e/kit/sync-page.ts --warmup 8 --runs 80 \
  --out "$SYNC_COMPARE_DIR/empty-webkit.json"
```

Repeat with `--browser chromium` and `sync-pending=1` using distinct output
paths. The kit prints combined statistics. Split its JSON `samples` by
zero-based index modulo four. Indices 0 and 3 are before, 1 and 2 after.
Use the mean of the two central samples and the nearest-rank p95.

## Correctness and replay

[The existing status model](SYNC_STATES.md) checks what the UI is allowed
to say. Data correctness needs different tests. Following the approach
described in the [FoundationDB paper](https://www.foundationdb.org/files/fdb-paper.pdf),
control inputs and fault boundaries, then check invariants against a simpler
model. Always build first. The package tests import its built entry points.

```sh
bun run heavy bun run --cwd packages/local-sync build
SYNC_SEED=1 SYNC_RUNS=128 SYNC_STEPS=80 bun run heavy bun run --cwd packages/local-sync test
SYNC_SEED=37 SYNC_RUNS=1 SYNC_STEPS=80 bun run heavy bun run --cwd packages/local-sync test test/simulation.test.ts
```

The [seeded test](../test/simulation.test.ts) prints a failing seed and
ordered actions. Shorten `SYNC_STEPS` to isolate a failing prefix. Save the
smallest case as a named regression. Use synthetic data only.

- Three replicas use the production sync client, middleware, Dexie on
  fake-indexeddb, the HTTP adapter, Hono routes and the actual namespaced SQL
  on SQLite. Auth and the network are local fixtures.
- The generator varies clock readings, devices, keys, edits, tombstones,
  pulls, offline attempts, database reconnects, lost responses after commit
  and a competing deletion before acknowledgement. Every pass creates a
  new client. A separate comparison uses the emitted version of each edit.
- Require monotone cursors, no bootstrap reversal, coalesced simultaneous
  sync calls, drain after healing, identical rows on every device including
  a new one, and a subsequent idle pass. Two rounds suffice in this model
  after writes stop and all links recover.
- This controls application actions and selected await boundaries. It
  does not control every promise, real process death, storage eviction,
  multi-tab races, browser scheduling, D1 replication or the auth service.
  The oracle checks version ordering and convergence, not HLC generation.
  Add an explicit scheduler for persisting the database, clock and cursor
  independently, delivery of partial responses, two competing tabs and
  dropped wake-ups. Shrink failing action lists as well as prefixes.

### Small exhaustive check

[PushAck.tla](push-ack/PushAck.tla) checks one key, one writer, one request
at a time, up to four edits per store, one store replacement and two lost
requests or replies. Send, commit and receive have weak fairness. New edits
can supersede earlier edits. The model requires a drained outbox to match the
latest durable version, and eventual drain under these bounds.

```sh
cd packages/local-sync/docs/push-ack
java -cp "$TLA_JAR" tlc2.TLC -workers 1 -config PushAck.cfg PushAck.tla
```

TLC explored 566 distinct states with both guards. In separate copies of
[the configuration](push-ack/PushAck.cfg), set either `CheckIdentity` or
`CheckSnapshot` to `FALSE`. Each produces a counterexample to `NoLostEdit`.
One permits an old reply to clear an identical edit in another store.
The other clears a newer edit in the same store. These are properties of a
bounded abstraction. The implementation must also isolate databases per
account, abort old clients on disposal and compare complete snapshots inside
the transaction. Replacing a store with the same device and identical scope
is indistinguishable without a separate generation or cancellation.
