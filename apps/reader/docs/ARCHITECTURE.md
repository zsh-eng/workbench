# Architecture and performance principles

This document records the main design decisions and guides future changes.
Source code defines current behavior. Older plans describe implementation
history; they do not override these decisions.

## Optimize the reading experience

Prioritize the time from user intent to useful, stable content, then fast
navigation and interaction. Measure the first useful spread, settled visible
content, and full pagination separately. Full pagination must complete, but it
does not need to block the first spread.

Preserve coherent rendering: stable page geometry, native text selection,
correct fonts and images, and predictable controls. Reader text must remain
native flowing paragraph text in the DOM (never per-line block boxes that break
triple-click selection). A faster intermediate frame is not a win if the visible
page then shifts or the reading position changes.

## Complete pagination and reuse prepared work

Exact page numbers and full-book pagination are product requirements. The
worker prioritizes the visible location, then completes the remaining chapters.
Navigation must remain responsive while background preparation continues.

Keep useful book content, chapter artifacts, and pagination data in memory for
fast reuse. Persistent caches support later app launches; they do not replace
memory caches. Avoid repeated storage reads, parsing, measurement, and layout
when the inputs have not changed. Introduce eviction only when measured memory
pressure justifies the cost of rebuilding data.

Loading order, storage granularity, and memory retention are separate choices.
Loading the first chapter earlier does not require discarding other chapters.
Bulk reads and batched writes can be faster than many small operations. Keep
the current bulk source-loading path unless a measured alternative improves
the relevant user interaction. Use bounded concurrency or yielding when work
competes with rendering; more parallel work is not automatically faster.

## Local data and sync

Production Reader uses `https://api.zsheng.app` for auth, sync, files, and devices,
with namespace `reader`. `apps/sync-server` owns that service. Browser stores are
scoped to the API origin and [local profile](../../../packages/local-sync/README.md#browser-account-isolation).
Guest work stays local. Sign-out closes the account library and keeps its
outbox for the same account. Recreating an evicted database resets the pull
cursor so the first pull includes this device’s own records. Version 9 adds
a local `_sync_metadata` table to keep the account and server epoch alongside
the outbox. Version 10 adds a profile-local `journalImports` store. Journal
combines live Reader records with an optional Libby, Kindle and Goodreads file.
Per-book Kindle timers and dictionary counts stay separate from dated sessions.

### Earlier highlights

Reader derives earlier highlights locally from the history snapshot and each
available EPUB. The same background scan runs on startup, history changes,
import and local book preparation. It never downloads an unopened book. A
synced book gains positions when its files become available on this device.
A partial scan cannot establish a unique match.

Explicit book links win. Otherwise a unique title and author need one long,
unique passage for automatic placement. Subtitle or author variants need two
non-overlapping witnesses. Exact metadata with weaker evidence can be reviewed.
The matcher compares whole words in canonical chapter text and returns original
UTF-16 offsets. A long quote can omit a bracketed footnote reference. A short
or repeated quote needs a unique named chapter, corroborated Play Books
location or manual choice. Review shows at most 16 options per mark.
Unplaced marks remain available in the original history.

For collections, top-level contents entries must identify individual works
by title and author and begin on distinct, ordered spine items. Each volume
gets a separate search and page origin. A metadata-only link to the collection
does not prevent matching its component works. The Journal keeps their
identities and dates separate even when the links open the same EPUB.

Play Books positions are estimates. Approximate each spine item's length in
2,000-character pages and calibrate against unique text on at least four
other source pages spanning ten pages. Keep editions separate. Reject
conflicting chapter offsets and out-of-order anchors. A clipped final word
or attached reference number needs location support. Five independently
supported pages can establish a match for a volume with only short marks.
The review sheet lets the reader skip, confirm, change or remove a position.
Store the mark ordinal within the hashed source revision, never the display
order of unresolved rows.

The display layer groups marks on the same range. Journal keeps each source
event. Imported ink has no synced annotation, timer or progress of its own.
Explicitly choosing ink creates a normal Reader highlight. Removing that
highlight reveals the earlier ink. An explicit visit may temporarily reveal
one hidden passage without moving the reading checkpoint. Visibility and
unlinking are device preferences scoped by profile, work and EPUB file.
Confirmations for account history sync through one `readingSettings` record
per mark. Older clients already understand this table and read only its
`default` row. A match row carries an opaque revision, mark ordinal and
position. A cleared position is an explicit value so older local choices
cannot restore it. Each device verifies the position against its own EPUB.
Older local matches can be copied explicitly from Earlier highlights.
Copies have lower priority than direct choices, even if a stale device
uploads a copy later. Numeric keys restore earlier review options only.
Device-only imports keep their choices local. Neither confirming nor clearing
a position rewrites the original history or creates a Reader highlight.

### Reading history

Journal infers a reread from Finished → Reading in the synced status log.
The menu and shelf keep the ordinary Reading status until the next change.
Opening a finished book alone leaves its status and checkpoint intact.
Journal counts distinct titles and reports completed rereads separately.
Same-day finishes across sources overlap unless an explicit restart separates
Reader finishes. On the Goodreads Read shelf, `readCount` is a lower bound
through `goodreadsThrough`, or across all history if the cutoff is absent.
An optional sorted `datesRead` list preserves individual Goodreads finishes
and month-only precision. Month-only entries never create daily activity.
Explicit `readerFinishIds` link duplicate status records to these imports,
including one omnibus status for several volumes. Combined statistics use
the imported dates while source-specific views retain the original records.
A reconstructed year can place one existing undated finish in the combined annual statistics. It never adds a read, a source date or a day of activity.
Only dated finishes enter calendar periods. Undated reads never acquire
the date the book was rated, added to a shelf or imported.

The Libby position plot uses only recorded mark locations, grouped by edition
and calendar date. It does not interpolate missing days or infer completions. It
validates the file with the shared `@workbench/reader-history` schema.
Guest imports and older device-only imports stay local. Signing in never uploads
them. A signed-in import creates a single account file. Removing that file
requires confirmation and leaves Reader books and progress untouched. Both
actions require a connection. Use [Workbench](../../sync-backup/README.md#reader-history)
to seed an empty account.

After a successful record sync, check the scoped file catalogue at most once
per 30 seconds or on manual sync. History transfer runs independently of reading
progress. The verified file and its revision commit in one IndexedDB transaction
under a profile-specific Web Lock. The account copy takes precedence over a
device-only import. Keep the last readable copy through offline starts and
transfer failures. Flag unsupported snapshots for removal in Sources and skip
repeat downloads. These entries stay outside the sync table map, EPUB library
and book upload queue. A history file
can supply an inclusive Reader start date. Later Libby visits and marks stay
available for reference without adding activity days. Goodreads shelf names
remain independent of Reader status. The Library shows a matched Goodreads
score as a personal rating with its source. A Reader rating takes precedence.
Clearing it reveals the imported score again. Only explicit Reader ratings
are written to the book record.

The Reader Worker (`server/index.ts`) serves static
assets only; legacy Reader sync, file, auth, and Arctic routes have been retired.
See the [migration evidence](../../sync-server/MIGRATION.md).

Domain data lives in IndexedDB. Local writes must work without the network;
the sync outbox records durable changes with those writes. The server stores
opaque records and resolves versions without owning book-specific behavior.

`@zsh-eng/local-sync` owns the protocol, clock, and sync engine. Its `/indexed`
adapter commits local rows and their outbox entries together. The core
resolves competing edits. `/hono` supplies the generic D1 endpoints. Reader supplies schemas, value codecs, authentication,
storage identity, lifecycle, and query invalidation. The package core must not
import Reader, React, or browser storage. See the
[package contract](../../../packages/local-sync/README.md).

Keep the native database version at 100 for Reader schema 10. Use the scoped
connection inside every transaction, including calls to helpers. Publish
query refreshes and start uploads only after commit. The raw connection
applies remote writes without adding them back to the outbox.

Binary EPUB and cover files are separate from synced domain values. Books hold
file references. Expanded EPUB entries and Reader caches are local, derived
data that can be rebuilt. Keep generic file transfer separate from decisions
about which book or resource the application needs first.

Library, Highlights and Journal switch in place. Once the Library is visible,
an idle callback prepares the profile's local records and annotations. Only
the sync service initiates account history transfers. A committed write
cancels an overlapping index read before invalidation. The highlight index
keeps annotations as long as the book list so Back can restore a scrolled
passage. On a fresh visit render the first rows, then append the rest in
batches. A calendar jump or history restoration needs its target immediately.

Refresh cached data when its inputs change. Prefer targeted invalidation to
clearing or reloading unrelated warm data. Local persistence, remote sync, and
UI refresh are separate phases; report and test failures at the correct phase.

## Ownership and correctness

Give each stateful process a clear owner and lifetime. Async work must not
publish into a newer book or configuration after it is superseded. Keep cache
identity consistent between prefetch and active reading, including source
content and all settings that affect the cached result.

Keep reading location separate from reading-duration accounting. Navigation,
relayout, and reopen must preserve the latest committed content location; a
page number can change when the layout changes. Test persistence and restore
as one interaction sequence, not only as separate helpers.

Use React for composition and presentation. Keep substantial scheduling,
persistence, and layout rules in modules with explicit inputs and outputs.
Split modules by responsibility when that makes ownership easier to follow.
Avoid extra abstraction layers that only forward calls or move complexity.

Group feature-owned UI and orchestration under `src/features/<feature>`, with
flat folders and direct imports until a larger structure earns its place.
Library owns its page, grid cards, and import flow in `src/features/library`;
the app shell can use that flow through its provider and hook. Keep shared book
queries, cover loading, sorting, and reusable book UI outside the feature, and
keep persistence in `src/data`. Highlights owns its grouped view, filtering,
and virtual list, including imported Libby passages. Devices groups Reader clients by
last contact, folding those inactive for more than 30 days. Signed-in browser
sessions appear separately because they lack client IDs.
Journal combines the timeline and books with Statistics.
The existing `/reading-sessions` route supplies Statistics and its day view.
Statistics combines dated Kindle activity with Reader visits. Libby book totals
and any Kindle timer surplus count in the month or year shared by the evidence,
or only All time when undated or spread across years. The chart omits amounts
that cannot be assigned to one bucket. Matched Goodreads and Reader finishes
count once per work in each period. Undated Read shelves count only in All time.
Only Reader visits contribute to the typical visit. Reader groups returns
under 30 seconds into the nearest qualifying visit to that book within three
minutes before bucketing visits by local date. Isolated brief opens add no
time or days. Dated annotations and explicit status changes remain visible.
The book detail combines Reader active time, qualifying Libby ebook time and
the larger of Kindle dated time or the longest device timer. It never adds
overlapping Kindle exports or apportions cumulative time across dates. Reader keeps its existing content pipeline,
hooks, controls, and diagnostics together under `src/features/reader`, including
the toolbar and settings panels shared by its reading and debug views.

## Navigation and temporary reading

`readerPath` encodes a readable title and a lossless key. The key resolves the
book even after a rename, without a network request. Old ID links still work.
The Journal and Highlights resolve shorter title slugs against available rows.
Do not put imported source identifiers, search terms, quotes or notes in links.

Reader compares the last movement of each device when opening a book. It
captures the available local rows once. A newer place in the same edition
opens at its content anchor, with chapter percentage as the fallback.
When both places are in the opening chapter, resolve them at the current
font and keep the local place if they differ by at most one page turn.
Across adjacent chapters, only an exact end and start qualify at opening.
A late offer uses the same threshold across the fully paginated book.
A passive resume inherits the source movement time so a background save cannot
bounce the other device back. A later sync can offer Continue. It never
repositions an open book. Keep the prior place in local jump history after
Undo expires. If the source clock is ahead, Undo remembers that device and
movement in the same local history so reopening skips that exact update
without changing sync timestamps. Count committed turns and settled scroll distance for the
return ribbon. Preview and layout events leave it alone.

From Highlights, copying a passage has no navigation or progress effects.
An explicit `?highlight=` link is a temporary visit. Resolve only a matching
highlight in that book. Page turns, scrolling, reload, page hide and exit
must preserve checkpoints, the precise scroll line, jump history, reading
sessions and status. Missing targets stay temporary. **Read from here** removes
the query and adopts the current place. It must not remount the book, replay
the initial jump or count time spent previewing. The outgoing screen keeps
the same identity throughout a route fade.

## PWA performance

Optimize repeat use as well as first installation. Cached assets avoid repeat
downloads; a fresh app process still has initialization work. Measure an
existing-process resume separately from a fresh launch with cached assets.
Bundle size alone does not justify route splitting. Preserve offline access
when changing asset loading or caching.

The service worker precaches what every reader needs, so a fresh install
opens the Library and any downloaded book offline. That includes code that
loads on first use but every reader can open, such as Account → Activity.
Debug pages and labs, the public Design pages (`/design`), and fonts beyond
the default faces, download on first use into a runtime cache
(`scripts/pwa/sw.ts`). Device animations and stills use a separate cache of
up to 100 requested variants. Unseen devices have an offline outline fallback.
Journal source icons install with the app. The optional illustrations and
sample covers have a separate 24-entry cache. Both apps check the built
files against the install manifest, runtime routes and explicit exclusions.

A new EPUB can arrive offline even before WebKit has downloaded the WebP
encoder. If native WebP is unavailable, a disposable worker tries the codec.
If that fails, the import transaction records the expanded image path on
the local materialization marker. The book opens with a typeset cover.
Library retries the image in the background on a later visit or reconnect.
The cover file, upload and reference commit together only if the same copy
is still present. The marker never goes into sync.

React and the bundler's helpers live in their own chunk, so a release changes only the files whose code
changed and the chunks that name them.

`scripts/pwa/precache.ts` selects the files. Reader and Spaced use the
[shared Workbox installer](../../../packages/background-activity/bench/README.md).
It draws from one queue with up to 16 active jobs. A failed install leaves
the running version usable offline. Only activation removes obsolete files.
The page still chooses when to restart.

Split code by screen, then prefetch the next likely screen. The Reader is out
of the bundle the Library paints with; the Library loads it in the background
once it has painted and is idle, and at once when a pointer or focus reaches a
book (`src/features/reader/load-reader.ts`), so a tap downloads and parses
nothing. A launch straight into a book starts the Reader beside the app, not
after it. Only the entry names the Reader's file, so a Reader release renames
no Library chunk. The Reader route reads the loaded code with `use`, without a
Suspense boundary: React.lazy would flash its fallback and then hold the page
for React's 300 ms reveal throttle. Prefetch the next screen only, not every
screen, to keep memory down on a phone.

## Measure and test real interactions

Use Playwright, computer use, or the Reader Diagnostic Harness to exercise
interaction and performance changes. Reproduce the exact action order and
timing, including rapid navigation, close/reopen, resize, and background/resume
where relevant. Inspect both visible behavior and stored state. Automated unit
and integration tests complement these checks; they do not prove the browser
interaction works. State any browser or device verification that remains open.

Start with existing performance traces. Add focused spans where attribution is
missing: storage, source preparation, fonts, worker execution and message wait,
React commit, image decode, and settled content. Trace async work with enough
identity to distinguish books, runs, and layout changes. Keep instrumentation
lightweight and avoid including private book text in timing logs.

Compare before and after under the same book, initial location, settings,
viewport, build, browser, cache state, and network conditions. State whether
CPU throttling affects the main thread, worker, or both. Use repeated runs and
report variation. Do not clear site data in a warm-cache test. Confirm the
bottleneck before changing architecture, and separate measured results from
hypotheses.

## Further detail

- [Reader pipeline and diagnostic tools](../src/features/reader/README.md)
- [Performance metrics and benchmark evidence](../src/features/reader/PERFORMANCE.md)
- [New-device restore: critical path, lab and results](NEW_DEVICE_RESTORE.md)
- [Agent workflow and current storage contracts](../AGENTS.md)
- [Product and platform roadmap](../ROADMAP.md)

### Reconstructed finishes

A Goodreads record can carry exact days and months in `datesRead`, plus bare years
in `yearsRead`. A bare year counts toward the year and all time. It has no month
or day in the activity calendar. `recalledReads` supplies a minimum for combined
totals without changing the source shelf or assigning a date. `recalledPartial`
records an unfinished attempt. Later native reading states remain independent.
