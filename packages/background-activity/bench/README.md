# Offline updates

Reader and Spaced use `precacheApp` from
[`@workbench/background-activity/precache`](../src/precache.ts) in a classic
worker built with Vite PWA's `injectManifest`. The app passes the injected list,
navigation exclusions and runtime asset policy. The full Workbox controller
owns routing and activation. Up to 16 jobs [draw from one iterator](../src/install.ts)
during installation. Each asks Workbox to install one entry in the same cache.
Workbox checks the cache, applies revisions and handles the request. A failure
rejects installation. No job can activate the worker or evict old files.

Keep the page's restart policy in the app. For example, Spaced waits while
a card is open. Arctic uses a different protocol with two retained shells
and a refresh on navigation. It already fetches missing files in parallel.

## Count an update

Add `precacheReport().plugin` and the same instance's `transform` as the last
manifest transform. Include `manifest.webmanifest` in the glob so the report
gets its size. Vite PWA injects that entry separately. See
[Spaced](../../../apps/spaced2/vite.config.ts) for a small example.

The build writes `sw-precache.json` and compares it with the previous **local**
build. The deploy command also runs a [read-only comparison](../../../scripts/pwa-update.ts)
against the published manifest before the Cloudflare CLI uploads. Run it separately
from the repository root after building.

```sh
bun run --cwd apps/reader update:report
bun run --cwd apps/spaced2 update:report
```

Each new URL or changed revision costs one file for an intact cache of the
previous version. Totals exclude the worker itself, metadata checks and
on-demand assets. Byte counts are uncompressed. A device that missed releases
or lost cached files can need more. A missing public report leaves the count
unknown until the first release that publishes it.

## Replay two builds

Keep the old report outside the output directory before rebuilding. Use
two builds with different precache entries. The same command works with
`apps/spaced2/.cloudflare/output/v1/workers/default/assets`. Use the pinned Node version with Bun, OpenSSL and Playwright browsers.

```sh
cp apps/reader/.cloudflare/output/v1/workers/default/assets/sw-precache.json /tmp/old-reader.json
# Build the next revision with bun run heavy bun run build.
bun run heavy bun run benchmark:updates /tmp/old-reader.json apps/reader/.cloudflare/output/v1/workers/default/assets 3 > /tmp/reader.jsonl
BROWSER=webkit bun run heavy bun run benchmark:updates /tmp/old-reader.json apps/reader/.cloudflare/output/v1/workers/default/assets 3 > /tmp/reader-webkit.jsonl
```

Each JSON line records one installation from `registration.update()` to
a waiting worker. Request timestamps are relative to the server receiving
the worker check. The fixture warms a new context with the unchanged files,
then uses the real Workbox installer on the full new list. It checks the exact
set of asset requests and the peak in flight. The two local HTTP/2 profiles
add a fixed delay and serialize the transfer budget for whole gzip responses.
They approximate bandwidth and latency. They do not model packet loss,
radio wake-up, a busy page, or time spent waiting for a safe restart.

## December 2026 measurements

Apple M1 Pro, Playwright Chromium 147 and WebKit 26.4, no CPU throttling.
Medians in milliseconds over three runs per configuration. Reader changed
41 of 194 entries (1,235,599 bytes) between two published manifests. Spaced
changed an estimated 7 of 71 (834,173 bytes) based on the previous deployment's
hashed paths, the HTML change and the current worker. The Spaced comparison
uses the reconstructed set of unchanged files.

| App and engine  | Delay / shared bandwidth | Prior installer | Queue of 16 |
| --------------- | ------------------------ | --------------: | ----------: |
| Reader Chromium | 20 ms / 50 Mbps          |             456 |         393 |
| Reader Chromium | 120 ms / 5 Mbps          |            2743 |        2288 |
| Reader WebKit   | 20 ms / 50 Mbps          |             433 |         140 |
| Reader WebKit   | 120 ms / 5 Mbps          |            2500 |         939 |
| Spaced Chromium | 20 ms / 50 Mbps          |             243 |         107 |
| Spaced Chromium | 120 ms / 5 Mbps          |            1418 |         699 |
| Spaced WebKit   | 20 ms / 50 Mbps          |             260 |          90 |
| Spaced WebKit   | 120 ms / 5 Mbps          |            1445 |         639 |

Reader previously used four fixed lists. Spaced used one. On the slower
Reader profile, WebKit took 1,171 ms at 8 slots, 939 at 16, 933 at 24 and
934 at 32. On the faster one, 32 saved another 16 ms over 16. Chromium
had at most three concurrent asset requests in this replay. Its four-slot
queue took 2,252 ms on the slower profile. We chose 16 as a shared ceiling
to keep the WebKit gains while bounding work on cold installs. Recheck
with new release sizes and engines before raising it.

No new dependency versions or page assets. The combined gzip worker size
changed from 11,321 to 11,381 bytes in Reader and from 9,518 to 9,666 in Spaced.
