# Reader handoff on a local stack

This is a controlled developer pilot for book ratings. Run on a fresh
localhost origin, with a local API and disposable data. The production
build has no pilot entry point. Installed versions without the bootstrap
gate cannot be fenced by this protocol.

## Exercise the complete cycle

From the workspace root, with the default shared ports free, run

```sh
SHARED_APPS=reader SHARED_PERSIST_TO="$(mktemp -d /tmp/pilot.XXXXXX)" bun run heavy bun run test:shared:e2e priority-restore.spec.ts -g 'controlled handoff'
```

[The integration test](../../../apps/sync-server/e2e/priority-restore.spec.ts)
seeds 603 synthetic records. It checks exclusion of another tab, refusal
with a note draft, offline rating changes, version conflicts, restart,
a lost acknowledgement after server acceptance, a stale lease, a second
ordinary online return and the rating in the original Reader.

For manual development, use a fresh browser profile and a fresh local stack.
Restore an account, finish sync, then close its Reader tabs. Open
[the operator document](http://localhost:5175/debug/replica) on that stack.
Use the browser console. The example needs a known book ID from the fixture.

```js
const saved = await readerPilot.pilotStatus();
const { lease } = saved ?? (await readerPilot.beginPilot());
const pilot = await readerPilot.openPilot(lease);
const book = await pilot.book("priority-book-0");
if (saved?.phase !== "returning") {
  await pilot.rate("priority-book-0", book.version, 4);
}
await pilot.returnToIndexedDB();
```

Call `pilot.close()` to release the worker without returning ownership.
After an interruption, get the saved lease and reopen. If the phase is
`returning`, retry the return when connected. Never clear storage or
discard an unsent edit. A missing store, account change or mismatched
audit requires investigation. Local offline editing requires a loaded
worker. The development server must be reachable to reload its scripts.

## Ownership and failure boundaries

1. Normal Reader documents take a [shared lifetime lock](../../../apps/reader/src/lib/sync-v2/pilot-gate.ts)
   before loading the application. The operator document does not start
   the application. It must acquire the exclusive lock for every operation.
2. [Begin](../../../apps/reader/src/lib/sync-v2/pilot.ts) requires the existing
   bootstrapped identity and empty queues. Pull into the matching replica,
   build an index, retire the import worker and reopen. Compare both stores
   before publishing one ownership record in a separate IndexedDB database.
   A crash before publication leaves the original writer in charge.
3. While active, normal startup stops. OPFS owns edits. Every operation
   checks the handoff ID, original device and scope, replica device and
   generation. A second handoff invalidates handles from the first.
4. Persist the returning phase before network activity. This blocks further
   edits across restarts. Drain the outbox. After a push, pull again because
   a push acknowledgement does not advance the general pull cursor. Pull
   into the original store, audit both copies and only then remove the
   ownership record. If another device moves the server head between pulls,
   retry from the returning phase.

The seven synchronized tables are compared. Files stay in place. The pilot
exposes one workload and withholds the full Reader UI during the handoff.
See the [remaining release gates](ROLLOUT.md#gates-before-changing-the-default).

## Investigating the 270 ms write

The original sample recorded elapsed time only. In [nine instrumented
runs and four staged runs](evidence/spikes.json) on Chromium 147, the
[worker probe](../../../apps/sync-server/e2e/opfs-trace.ts) measured
dispatch, callback delay, critical section, file handles, IO and flush.
Chrome trace timestamps align the page and workers via phase marks.
Each phase retains its slowest edit, any overlapping builder holds of
at least 5 ms and top-level GC events of at least 5 ms. Wall times
overlap. Do not add GC to lock wait or handle time.

Four of nine concurrent first builds had an edit over 200 ms. In all four
cases a major collection interrupted the editing worker near publication.
The table uses milliseconds. The final column is the time in synchronous
flush calls during the edit.

| Run |  Edit | Major GC | Lock callback delay | Handle time | Flush |
| --- | ----: | -------: | ------------------: | ----------: | ----: |
| 5   | 235.8 |    211.4 |               211.9 |         1.4 |   3.8 |
| 7   | 207.9 |    186.6 |                 0.4 |       188.2 |   8.2 |
| 8   | 346.1 |    290.4 |               292.4 |         1.6 |  28.5 |
| 9   | 398.9 |    346.2 |               346.9 |         2.1 |   4.7 |

When the worker pauses, its callback cannot start. The same pause can
appear as file access latency if it occurs during an asynchronous open.
The original 269.9 ms write has no phase trace. Its exact cause remains
unknown. The large live map built during log replay is a plausible source
of heap pressure. The trace does not identify the allocating objects.

The pilot holds edits until the first snapshot is built, then starts a fresh
worker. At 1M synthetic rows that first build took 5.30–8.36 s and reopening
to verify one pending edit took 43.5–70.2 ms. These exclude initial load,
network transfer and the full Reader audit. During the next indexed rebuild,
2,450 edits had per-run p99 of 18.7–28.1 ms and maxima of 25.5–46.1 ms.
The concurrent control's indexed rebuilds also had maxima of 25–54.9 ms.
This moves expensive work before editing. It does not establish an independent
benefit from worker rotation or fix arbitrary concurrent first builds.

### Reproduce

```sh
OPFS_TRACE=1 OPFS_MAINTENANCE=1 bun run heavy bun run test:shared:e2e --config playwright.opfs.config.ts --project=chromium --reporter=line --repeat-each=5 -g 'foreground writes' > /tmp/concurrent.log 2>&1
OPFS_TRACE=1 OPFS_MAINTENANCE=1 OPFS_REOPEN=1 bun run heavy bun run test:shared:e2e --config playwright.opfs.config.ts --project=chromium --reporter=line --repeat-each=4 -g 'foreground writes' > /tmp/staged.log 2>&1
bun packages/local-sync/lab/spikes.ts /tmp/concurrent.log /tmp/staged.log
```

One million 256-character values, batches of 500 and one hot key. Wait
5 ms after each durable reply. The first four exploratory traces also
enabled the DevTools timeline category. The remaining runs used V8 and
user timing. Other workloads shared this machine. Counts are observations,
not a bound on production latency.
