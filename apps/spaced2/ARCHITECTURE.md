# Spaced architecture

Spaced is a local-first flashcard PWA and a Cloudflare Worker in
`apps/spaced2`. Workbench owns its source and dependency installation. The
app consumes `@zsh-eng/local-sync` from `packages/local-sync`; packages do not
import Spaced code.

## Runtime

- Spaced uses Workbench's Vite+ catalog. [Vite config](vite.config.ts) resolves
  React and React DOM to Spaced's React 18 instance for shared components.
  The [Bun test setup](tests/setup.ts) does the same. Spaced validates its
  domain records, forms and imports with the same Zod Mini version as local-sync.
- Native IndexedDB stores operations, review logs and the durable sync outbox in
  `SpacedRecordsV3`. An in-memory projection supplies fast UI queries.
- FSRS-6 runs through ts-fsrs 5.4.2 with the fitted client defaults. Existing
  due dates are preserved. Statistics use the user's local study day, starting
  at 04:00. See `docs/FSRS_OPTIMIZATION.md`.
- The `spaced2` Worker (`server/index.ts`) serves the built frontend static
  assets only. Production auth, sync, images, and devices use
  `https://api.zsheng.app` in `apps/sync-server`, with namespace `spaced`.
  Local records, images and drafts use [separate profiles](../../packages/local-sync/README.md#browser-account-isolation)
  per API origin and account. The guest profile never uploads records.
  The local `metadataKv` table keeps the sync scope beside the outbox.
  Google callback: `https://api.zsheng.app/api/auth/callback/google`.

## Review statistics

Schema v2 adds the local [reviewStats](src/lib/db/review-stats.ts) store.
The first Stats visit groups visible reviews by study day, with counts,
durations, ratings and local hours. A time-zone marker makes an empty
history distinct from an unbuilt cache. A source count detects grades and
undos appended by an older tab. A local grade, undo or remote edit
updates the affected days in the source transaction. Only operations sync.
A zone change, physical deletion or batch over 32 rows invalidates the
marker. The next Stats read rebuilds from the original operations. This
bounds extra source lookups at 64 per batch, even during a large restore.
The count detects inserts from v1. It cannot detect an old writer replacing
an existing operation in place. Normal grades use fresh IDs and undo
appends a separate record.

Profile preloads the Stats summary and reads existing daily aggregates.
Only Stats can start a rebuild. A warm navigation uses the in-memory days
for the current zone while revalidating them. A history change invalidates
that copy. Week, calendar month and year views all group these same local
days. Detailed charts load separately so the summary stays usable if an
older tab loses access to a chart chunk.

The [browser test](tests/browser/tab-bar.browser.ts) traces IndexedDB
`getAll` requests at first open, after reload and after a live undo.
On 25 December 2026 the Chromium run read 9,464 synthetic reviews once.
The reload and undo each read 605 local rows (604 days and the marker)
and checked the source count. These measurements exclude rendering.
The [upgrade test](tests/review-stats.test.ts) compares the cached charts
with a full recount after edits, an aborted transaction and a restore.

## Local writes and sync

The [IndexedDB adapter](../../packages/local-sync/src/indexed/connection.ts) uses explicit transactions
and string keys. It opens the original records database at native version 20
and the image cache at version 10. The previous client multiplied its
schema versions by ten. Keep those names, versions, stores and indexes.
Changes reach local and older tabs after commit through the existing
`x-storagemutated-1` channel. Re-read the affected store in the same profile.
The [parity test](tests/storage-parity.test.ts) compares the rows and outbox from 100 seeded batches with a digest captured from the previous client.

A user action builds operations. One IndexedDB transaction stores the local
rows and outbox entries before publishing the change to memory. Background
sync uploads the outbox and downloads remote records. The generic shared
package handles HLC conflict ordering and the protocol. Spaced's record adapter
validates domain payloads. Deck membership is a last-write-wins boolean.

The app polls every 30 seconds while online and visible. Hidden tabs keep
periodic sync for pending writes. Reconnect and return can trigger a pass. Transient failures do not show a
retry banner. A new device pulls `operations` first (local-sync's priority
restore): its pages keep their frames until those records are stored, then
open while the review history restores, except Stats. An island that grows
out of the Spaced icon says the stage. Every page, tab and offline start
takes the phase from what the device saved. See `docs/FIRST_REVIEW.md`. A confirmed session loss or sign-out reopens the guest profile. Pending changes stay with their owner.

Network requests hold only the cross-tab network-sync lock. Local writes and
incoming transactions use a separate short lock. The app's sync state bridge
merges clocks when it publishes cursor progress, preserving clocks advanced
by local reviews during network waits. See `docs/REVIEW_LATENCY.md`.

The current review card is a session snapshot. Queue updates must not replace
it while the user is thinking. A successful grade or explicit action advances
the session; Undo restores the graded card. See `src/lib/review/session.ts`.

## App updates

The [shared Workbox installer](../../packages/background-activity/bench/README.md)
precaches the files selected in `vite.config.ts`. The worker in
`scripts/pwa/sw.ts` keeps KaTeX fonts and Elements on demand. A new version
downloads in the background and waits; `src/lib/app-update.ts` runs the
shared `createAppUpdate` from `@workbench/background-activity` and decides
when it takes over (`src/lib/update-policy.ts`): never while a card is on
the review screen or something a reload would lose is under way, by itself
at a launch or after two minutes away, and at once on "Restart to update".
At launch, allow 150 ms for the old worker's fetches to settle and check
the policy again. If the worker still waits, retry once after 1.5 seconds.
New input or a busy task defers a late reload. Only a confirmed controller
change followed by a reload sets the "Updated" message.

Review loads with the shell. The other study screens, command palette,
editor and sign-in form load on demand from the precache. Keep the entry small
and independent of code imported by deferred screens. It names the files
for those screens, so a reverse import would propagate a screen's new
hash through the bundle. See [load and update measurements](docs/LOAD_AND_UPDATES.md)
and the [production browser checks](tests/browser/app-update.browser.ts).

## Card Markdown

Cards are GFM Markdown with KaTeX maths, code and Mermaid diagrams.
`src/lib/markdown/render.worker.ts` renders them off the main thread with
Pierre Words, a WebAssembly Markdown renderer that Med also uses
(`packages/markdown-words`). The first text card starts this worker. KaTeX and Pierre's
highlighter (`@pierre/highlights`, as in Med) load in the worker only for a
card that needs them, and KaTeX's CSS loads with the first card that has
maths. `src/lib/markdown/cards.ts` keeps 256 rendered sides by text. Review
renders the current card and the next 20 at a lower priority, so the next
card after a grade paints from that cache. The worker keeps the KaTeX of
its last 256 formulas. `$…$` stays inline maths, as existing cards use it.
Raw HTML stays off.

Pele (`pele`, as in Med) draws each ` ```mermaid ` block on the page,
fitted to the card's width, with Full screen and zoom
(`src/lib/markdown/diagrams.ts`). Its colors are CSS variables in
`src/index.css`, so a theme change needs no new drawing. A source that does
not draw stays as code. The card form's Preview shows a card as review
shows it. Measurements: `docs/CARD_MARKDOWN.md`.

## Images

`ImageCacheV2` separates metadata and image blobs. Review HTML checks the local
cache before assigning an image URL. The current card and next 20 cards retain
deduplicated object URLs and decoded images, with four concurrent preloads.
Images outside the window release their references. Missing images can download
independently; cached display and local grading do not wait for network sync.
"Download all images" (`src/lib/images/images-activity.ts`) skips stored
images, asks for Spaced's own files up to 32 to a request, six requests at
once (`downloadMany` in `src/lib/images/db.ts`,
[bulk file downloads](../../docs/FILE_BATCH.md)), and keeps each image as it
arrives. Images on other sites download five at a time. One client keeps the
account's sync scope for file reads (`src/lib/files/shared-request.ts`), so a
read no longer asks `/sync/v3/state` first.

## Source and checks

- `src/routes`, `src/components`: UI and interactions.
- `src/lib/db`, `src/lib/sync`: persistence, projections and sync integration.
- `src/lib/review`, `src/lib/images`: scheduling, session state and image cache.
- `src/elements`: the Elements page at `/debug/elements` (see
  `../../docs/ELEMENTS.md`). It loads lazily and shows production components
  on sample data. Pages under `/debug/elements` do not start sync.
- `server`: static asset Worker entrypoint.
- `scripts`: import compiler (`spaced-compile.ts`), FSRS optimizer, and restore/IDB labs.
- `tests` and colocated tests: browser-DOM and IndexedDB regressions.

See [verification](README.md#verification) and the
[shared service migration record](../sync-server/MIGRATION.md).
