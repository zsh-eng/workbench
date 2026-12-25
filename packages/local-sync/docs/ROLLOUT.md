# Adopting the file replica

**Current decision** — use the engine for offline verification and isolated
Reader rehearsals. Keep the deployed apps on IndexedDB. Keep SQLite as the
`wb` mirror. No automatic migration, dual writes or background rebuilds.

The [local Reader pilot and latency investigation](PILOT.md) exercise
a controlled switch for ratings, including a cold restart and rollback.

## One session per verified library

The [Reader binding](../../../apps/reader/src/lib/sync-v2/replica.ts)
uses Reader's seven existing table codecs and priority prefixes. Other apps
can supply their own schema, table map and module worker to
[openReplica](../src/opfs/open.ts). Install the worker once in its own
[entry file](../../../apps/reader/src/lib/sync-v2/replica.worker.ts).

```ts
// First explicit activation in an empty test profile. Get scope from
// the authenticated service. Omit activate to join on later opens.
const library = await openReaderReplica({ scope, activate: 0 });
try {
  await library.sync({ pullOnly: true });
  const books = library.table("books");
  const found = await books.get(bookId);
  if (found && !found.row.isDeleted) {
    await library.commit([books.edit({ ...found.row, title }, found.version)]);
    await library.sync();
  }
  const { rows, bytes, pending, cursor } = await library.stats();
} finally {
  library.close();
}
```

- For an account change, capture `library.generation` before the user
  decides. Clear the old UI, close that session and pass the captured
  generation as `activate`. Never retry a failed switch with a freshly read
  generation without checking intent. Recheck on resume. A peer's
  `onInvalidate` notification can be missed.
- Use `table.page(after, 250)` for bounded reads. Continue with `next` until
  undefined. Pages include tombstones. Treat a scan across writes as a
  moving view. Apply UI filters after decoding. Use `edit(row, null)` for
  insert only. Use the read version for changes, including deletion via
  `isDeleted`. Prepare every edit in a batch on the same session.
- A local commit includes the outbox. Show saved locally after success.
  Check pending work separately. Close aborts transfers and maintenance.
  After interruption or an IO failure, reopen and inspect the record before
  retrying. An acknowledgement can be lost after a durable write.
- Handle [ReplicaError codes](../src/opfs/errors.ts) at the storage
  boundary. On conflict, reload and reconcile. On profile or epoch change,
  stop and reverify the account. On quota or unavailable storage, preserve
  the existing library. On corruption, stop writes and retain the files
  for recovery. Report aggregate counts and timings only.
- Run `await library.compact(signal)` explicitly with space for the old and
  new files. A busy result means retry later. Check `reclaimed` separately
  from publication. See [commit and recovery](OPFS.md).

## Rehearse with one writer

1. Run `bun run wb db verify-replica --json` against an existing local mirror.
   [The verifier](../../../apps/sync-backup/src/verify-replica.ts) uses a
   read-only SQLite snapshot and the same file engine with native descriptors.
   [verifyCopy](../src/opfs/copy.ts) checks the account, namespace, origin and
   epoch, requires an empty isolated destination, copies in server order,
   compacts, drops caches and checks every field a second time. It imports
   no cursor. Missing server rows and file contents are outside this test.
2. Run the [Reader rehearsal](../../../apps/reader/test/e2e/replica.spec.ts)
   in disposable Chromium and WebKit profiles. The mirror option is local
   only. Disable tracing for private records. Check both projections and a
   typed deletion through the existing Dexie adapter.
3. Run the [local service test](../../../apps/sync-server/e2e/priority-restore.spec.ts)
   with a fresh local D1 directory. The synthetic account restores 603
   records. The test reopens an offline edit, syncs it and checks that the
   current Reader shows it. The [read-only audit](../../../apps/reader/src/lib/sync-v2/replica-audit.ts)
   requires matching scopes and completed pull cursors. It checks pending
   edits, drafts and uploads, compares projected rows and counts, then
   checks the fences again. This requires an idle library. No transaction
   spans both databases.
4. For a real handoff, first fence **all** old writers, including suspended
   tabs and older PWA builds. Drain outgoing work and enforce one writer
   through the switch. If the audit fails, stay on the original database.
   After switching, rollback requires draining the new outbox and pulling
   into the old store before resuming edits. If offline with unsent changes,
   preserve that replica and wait. Never delete a database to fix a mismatch.

```sh
bun run heavy bun run --cwd packages/local-sync build
bun run heavy bun run wb db verify-replica --json
E2E_PORT=5296 READER_REPLICA_MIRROR=1 bun run --cwd apps/reader test:e2e replica.spec.ts --reporter=line --workers=1 --trace off
SHARED_PERSIST_TO="$(mktemp -d /tmp/replica-stack.XXXXXX)" bun run heavy bun run test:shared:e2e
```

SQLite has indexed SQL queries, a snapshot catalog and transactions across
mirror metadata. The shared engine handles versioned keys and per-stream
state. Replacing SQLite would require a second query and backup system.
Use the common record path where parity is valuable.

## Reproduce load and failure tests

```sh
bun run heavy bun packages/local-sync/lab/run.ts --seed 1 --runs 10000 --steps 150
bun run heavy bun packages/local-sync/lab/run-maintenance.ts 1 10000
OPFS_SCALE=1 OPFS_BENCH=1 OPFS_MAINTENANCE=1 bun run heavy bun run test:shared:e2e --config playwright.opfs.config.ts --reporter=line > /tmp/opfs.log 2>&1
bun packages/local-sync/lab/scale.ts /tmp/opfs.log
# Use a booted disposable iOS simulator.
bun run heavy bun apps/sync-server/scripts/opfs-ios/run.ts "$UDID"
```

The [maintenance simulator](../lab/maintenance.ts) schedules a second tab
between lock acquisitions and injects IO failures into the real compactor.
Replay one seed with `bun packages/local-sync/lab/run-maintenance.ts 513 1`.
The two 10,000-seed campaigns exercised 2,380,034 sync events and 8,307
simulated maintenance crashes. They assume a durable flushed prefix.
See [counters and browser samples](evidence/maintenance.json).

## What the probes measured

[Fresh scale run](evidence/scale-incremental.json) on an M1 Pro. Times in
milliseconds to a useful 500-row page from a new worker, warm OS cache.
The model adds worker start, directory read and checksum, empty command
and reply copy. Index parsing and point lookup still cost time.
See [workload definitions and calculations](SCALE.md).

| Browser and model         | Full log replay | Indexed | Modeled indexed | Ratio |
| ------------------------- | --------------: | ------: | --------------: | ----: |
| Chromium 147, Reader 500k |          1547.7 |    50.6 |            29.1 | 30.6× |
| Chromium 147, Spaced 1M   |          2657.6 |    56.1 |            31.5 | 47.4× |
| WebKit 26.4, Reader 500k  |            2119 |      65 |            38.4 | 32.6× |
| WebKit 26.4, Spaced 1M    |            4680 |      68 |            36.8 | 68.8× |

Both columns use OPFS. Initial restore and UI rendering are separate.
The local model leaves roughly 22–31 ms to investigate on reopen. These
runs shared the machine with other work. In particular, the second
desktop campaign overlapped other checks. Use isolated trials to choose
latency targets. For direct IndexedDB comparisons see the read samples.

[Foreground edits](../../../apps/sync-server/e2e/opfs.spec.ts) during
two successive rebuilds of 1M synthetic rows. The sender waits 5 ms
after each acknowledgement before updating one position again. Each pair
is run 1 / run 2, in milliseconds except for counts. Edit latency includes
the worker round trip and durable append. It does not isolate lock time.

| Browser and source |     Rebuild |     Edits |       p50 |         p99 |        Worst |
| ------------------ | ----------: | --------: | --------: | ----------: | -----------: |
| Chromium log       | 5948 / 6022 | 636 / 615 | 2.2 / 2.2 | 27.8 / 22.6 | 42.2 / 269.9 |
| Chromium indexed   | 4994 / 5375 | 505 / 548 | 2.8 / 2.6 | 21.3 / 20.7 |   161.1 / 26 |
| WebKit log         | 5024 / 5921 | 623 / 710 |     2 / 2 |      8 / 10 |      30 / 31 |
| WebKit indexed     | 3449 / 3785 | 425 / 438 |     1 / 2 |     14 / 14 |      25 / 33 |

Every phase copied concurrent writes and reclaimed the old slot. After
reopening, the latest pending edit and row count matched. The first rebuild
held about 923 MB of combined log and snapshot data at this test size.
Frame size, IO and scheduling can cause outliers. Do not promise a maximum
latency or start maintenance during interaction by default.

[Safari simulator probe](../../../apps/sync-server/scripts/opfs-ios/safari.ts)
on iPhone 18 Pro Max, iOS 27.0, 100k synthetic records. Four reloads returned
the first 500 books in 478, 77, 54 and 42 ms. All retained the cursor and the
latest pending edit. Edit p99 was 50, 33, 31 and 9 ms. The simulator shared
the host workload. The first run included a fresh simulator session.

## Gates before changing the default

- Test on physical iPhones under memory and storage pressure. Measure peak
  heap on first build, background suspension, eviction, quota exhaustion
  and interruption during flush. Verify recovery with files and drafts.
- Extend the local writer handoff to installed versions. Add upgrades, per-account recovery
  and a user-visible way to handle unsynced work. Keep guest adoption explicit.
  Exercise old and new installed builds at once.
- Keep Reader files, drafts, uploads and secondary queries on their existing
  paths until their own migration tests pass. Verify Spaced and Arctic
  domain projections independently. Opaque row equality alone cannot do this.
- Rehearse staged rollout and rollback on a restorable copy. Track mismatch,
  stale account, quota, pending count and oldest pending age without contents
  or account identifiers. Stop on any unexplained mismatch.
