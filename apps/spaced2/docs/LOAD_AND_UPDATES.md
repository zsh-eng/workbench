# First card and offline updates

Measurements from 25 December 2026 compare the first Vite+ build
(`19c40d46`) with the route split. Sizes use decimal kB. The production
source map attributed about 128 kB of the 686 kB minified vendor file to
React DOM, 95 kB to Dexie and 84 kB to the two Zod versions. Review needs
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

A full offline install now caches 110 files (1,095 kB gzip), up from
73 (1,074 kB). Switching from the original Vite+ layout once costs about
720 kB gzip in changed assets. A shared dependency change can still
invalidate many files.

The launch test sometimes reached its ten-second deadline with the new
worker still waiting. In six alternating Chromium trials per build, each
build timed out twice. Reusing the waiting registration also timed out once
in 14 trials. The split leaves [activation and recovery](../../../packages/background-activity/src/service-worker.ts)
unchanged. These samples are too small to estimate a production failure rate.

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
