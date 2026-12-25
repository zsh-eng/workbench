# First card and offline updates

Measurements from 25 December 2026 compare the first Vite+ build
(`19c40d46`) with the route split. Sizes use decimal kB. The production
source map attributed about 128 kB of the 686 kB minified vendor file to
React DOM, 95 kB to Dexie and 84 kB to the two Zod versions. The original Review path loaded
all three. The main saving came from deferring the screens and forms that
Review does not use.

## First card

| Measurement                                                    | Before |  After |
| -------------------------------------------------------------- | -----: | -----: |
| HTML-linked JS and CSS, gzip                                   | 313 kB | 254 kB |
| Same files plus the Markdown worker, gzip                      | 396 kB | 336 kB |
| First card with a cold asset cache, median of 14               | 910 ms | 864 ms |
| First card on loopback without network throttling, median of 9 | 329 ms | 281 ms |

Chromium 147, 390 × 844, 4× CPU slowdown and 160 synthetic cards in an
on-disk profile. Cold runs keep IndexedDB, bypass the service worker and
disable the HTTP cache. The page target used 80 ms latency and 5 Mbit/s
download. The two sets of seven cold runs had medians of 879 and 938 ms
before, 798 and 866 ms after. Both profiles block service workers and route
API requests locally. The loopback runs use the same CPU slowdown without
network throttling. Timings end one frame after the card text appears.
These samples do not measure account restore, a physical phone or installation.

## Updates

For each row, rebuild after changing one string in the indicated file.
Compare URL and revision in `dist/sw-precache.json` against the unedited
build. Sum the changed files individually compressed with Node's
`gzipSync`. This models an intact previous cache and excludes the worker.

| Text edit                                                                    |  Before |   After |
| ---------------------------------------------------------------------------- | ------: | ------: |
| Review empty state in `components/review/empty.tsx`                          | 66.5 kB |  8.4 kB |
| Duplicate option in `routes/ImportRoute.tsx`                                 | 66.5 kB |  8.5 kB |
| Sign-in label in `components/profile/login-button.tsx`                       | 66.5 kB | 13.3 kB |
| Image command in `components/nav/command-bar.tsx`                            | 66.5 kB | 16.4 kB |
| Pending changes in `lib/sync/engine.ts`                                      | 66.5 kB | 24.9 kB |
| Discard confirmation in `components/card-actions/edit-flashcard-session.tsx` | 66.5 kB | 36.3 kB |

The [update replay](../../../packages/background-activity/bench/README.md#replay-two-builds)
timed the Import edit with the production queue of 16. From the update
check to a waiting worker, three Chromium runs gave a median of 369 → 278 ms
at 120 ms and 5 Mbit/s, and 63 → 65 ms at 20 ms and 50 Mbit/s. The faster
link showed no clear time saving. Activation waits for a safe moment.

The route split cached 110 files (1,095 kB gzip), up from
73 (1,074 kB). Switching from the original Vite+ layout once costs about
720 kB gzip in changed assets. A shared dependency change can still
invalidate many files.

## Activation and native storage

A controlled launch sometimes reached the ten-second deadline with the
new worker still waiting. In the failing trace the waiting worker received
`SKIP_WAITING` and a second message, but the first promise was still pending.
[Chromium checks the outgoing worker for outstanding work](https://github.com/chromium/chromium/blob/main/content/browser/service_worker/service_worker_registration.cc#L408-L435).
The trace does not identify which browser task held activation.

Spaced now gives the startup requests 150 ms to finish and rechecks the
launch policy. Manual restart still sends immediately. One retry covers a
lost message. A switch after new input leaves the page open. The original
ten-second fallback still offers another restart. The
[simulator](../../../packages/background-activity/test/service-worker.test.ts)
runs 1,000 seeds with a virtual clock. The final Chromium build applied all
50 updates at launch within the original deadline. Repeat the stress test with
`SPACED_UPDATE_LAUNCHES=50 bun run heavy bun run --cwd apps/spaced2 test:update`.

The next comparison starts from the route split at `6352ec23`. Spaced
now uses native IndexedDB and shares Zod Mini with local-sync. The figures
below pair the same device, 160 cards, Chromium settings and gzip responses
in baseline, candidate, candidate, baseline order. Each set has one warm-up
and seven measured reloads with the HTTP cache disabled.

| Measurement                                       |    Route split | Native storage |
| ------------------------------------------------- | -------------: | -------------: |
| Vendor, minified / gzip                           |   443 / 134 kB |    300 / 93 kB |
| HTML-linked JS and CSS, minified / gzip           |   868 / 254 kB |   728 / 214 kB |
| First text card including worker, minified / gzip | 1,039 / 336 kB |   899 / 296 kB |
| Other precached JS, minified / gzip               | 2,079 / 740 kB | 2,098 / 746 kB |
| Full offline cache, gzip                          |       1,095 kB |       1,061 kB |
| First card, median of 14                          |         755 ms |         676 ms |

The two baseline medians were 784 and 746 ms. The two candidate medians
were 675 and 682 ms. The one-time upgrade changes 618 kB gzip of cached
assets, excluding the worker. Subsequent updates reuse the unchanged files.

The [adapter](../src/lib/db/indexed.ts) and [subscription hook](../src/lib/db/use-stored.ts)
add about 220 lines to maintain. They handle transaction completion, abort,
connection lifetime and cross-tab refresh. They support the app's inline
string keys and bulk reads. Dexie (3.1 MiB on disk) stays in the test and
benchmark environment. The React hook package (216 KiB) is gone. The shared
Zod installation occupies 8.1 MiB, previously 832 KiB and 6.0 MiB for the
two separate versions. These directory sizes exclude workspace peers.

## Repeat the timing

From the Workbench root, build once and serve the production files.

```sh
bun run heavy bun run build:spaced2
bun run --cwd apps/spaced2 vp preview --host 127.0.0.1 --port 5861 --strictPort
```

From a second terminal, run twice per build. For loopback timing, use
`review-first-card.ts` as the steps file and nine runs. Give each trace
a separate path.

```sh
E2E_PORT=5861 bun run heavy bun run kit time / \
  --before apps/spaced2/tests/kit/markdown-cards.ts \
  --steps apps/spaced2/tests/kit/cold-review.ts \
  --disk --throttle 4 --runs 7 --warmup 1 --trace /tmp/spaced-cold.json
```
