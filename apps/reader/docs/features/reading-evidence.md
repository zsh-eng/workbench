# Reconstructing reading history from Kindle, Libby and Google Play Books

Use this guide when building or auditing a private import. These are observations
about particular export formats. Device firmware, app version, locale and account
settings can change them. Start with an inventory and test the assumptions again.

## What the evidence means

| Question                                | Strongest evidence available                                            | Important limit                                                                       |
| --------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------- |
| When did a person interact with a book? | A dated selection, bookmark, dictionary lookup or recorded position     | An interaction does not establish active time before or after it.                     |
| How far through it were they?           | Same-edition position at an event, including a Libby mark fraction      | A jump, lookup, reread or end matter can move the cursor in either direction.         |
| How long did they read?                 | Session duration where supplied, otherwise a cumulative timer per copy  | A timer has no daily allocation. Never sum a timer with sessions covering it.         |
| Did they finish?                        | Explicit user decision or dated completion record with known provenance | A final position, high word count, due date or automatic flag alone is weak evidence. |

Keep raw files, derived data, titles, quotes, account identifiers, local paths,
screenshots and matching decisions **outside the repository**. Process a read-only
copy locally. No external parser, upload or account token is needed for these steps.
Retain a private source manifest. Give each event its source, edition, event type,
original clock and precision, raw position and units, and any inferred bounds and
method. Store work matches separately. Leave ambiguous editions unlinked.

## Google Play Books

The [Play Books app](https://play.google.com/store/apps/details?id=com.google.android.apps.books)
is the source of the local icon. Keep Google Books web previews, Play Store app
usage and Play Books annotations distinct.

1. **Inventory.** Retain the original Takeout ZIPs with hashes. Copy just
   `Google Play Books/` metadata, `My Activity/Google Play Books/` and snapshots
   of the associated Drive notes into a separate private archive. The complete
   ZIP can contain unrelated account activity. Inspect file signatures, since a
   file named PDF can contain an EPUB ZIP. Identify metadata by the HTML header,
   volume ID and title. Retain volumes with zero marks as holdings.
2. **Parse.** In each HTML report, distinguish My notes from My bookmarks.
   Read `.book-text`, `.annotation-text` and `.last-modified-date` within each
   `.annotation`. Decode HTML entities and parse the export locale and time zone.
   Keep the original civil day alongside the edit instant in epoch milliseconds.
   A bookmark's surrounding text is context, never a selected quotation.
3. **Restore passages.** If note syncing was enabled, export each Play Books
   notes document from Drive to text. Snapshot all copies before editing anything.
   Use the dated rows and page cells, excluding document headers, sync dates and
   chapter labels. Match within a volume by day, kind and normalized text. Allow
   a prefix for an ellipsized snippet. Separate attached notes before replacing
   truncated text. Consume matches once. Check repeated prefixes and multiple
   same-day bookmarks manually. Keep day precision where the time assignment
   is ambiguous, and include distinct Drive-only rows after checking stale copies.
   For finer positions also preserve the document as HTML. In a verified
   Play Books page link such as `GBS.PA123.w.0.0.0.3`, 123 is the source page
   and the leading digit of the final component gives an approximate fifth
   of the page (`pageBand`, 0–4) in the observed export. Verify the link
   against the same volume, page and annotation text. Leave the band absent
   for missing or unfamiliar links. Keep raw URLs out of the history file.
4. **Resolve works.** Verify author, title and edition before linking to an
   existing work ID. Inspect the OPF, title page and document section headings
   for mislabeled uploads and omnibus volumes. Preserve original titles as
   aliases and keep page scales separate with an edition label. Save a private
   match table. Use embedded cover thumbnails for new works. Keep raw account
   metadata and book binaries out of the seed.
5. **Project and verify.** The [v1 schema](../../../../packages/reader-history/index.ts)
   accepts `playBooks: { titles, marks }`. Each mark has `date`, `kind`, `text`
   and `note`, with optional `modifiedAt`, `page` and `edition`. Empty marks
   add a shelf entry only. Check that existing works and other sources are
   unchanged, all volumes are represented, no marks are lost or counted twice,
   and the canonical file round-trips through `prepareHistory`. Preview with
   `bun run wb command reader.history /path/to/history.json --json` from the root.
   The seed command refuses to replace a different account snapshot. Deploy
   compatible readers before using an expanded snapshot. Bump the cached
   projection in `src/data/journal.ts` when adding sources so clients reparse
   files previously stripped or rejected.

### Timing limits

Mark dates support days with activity. Page ranges describe only marked pages.
An edit may happen after reading, and a long interval can include pauses, sleep
or a return visit. Never turn those gaps into sessions, pace or finishes. For a
private sensitivity check, sort unambiguous edit instants across all works,
compare adjacent forward-moving marks within the same edition and day, and
vary the maximum gap. Keep those elapsed intervals out of recorded time.

The [Books API](https://www.googleapis.com/discovery/v1/apis/books/v1/rest)
describes a current position with an update time. Neither the observed Takeout
format nor that field supplies a page-turn history. Check My Activity separately.
[Play History](https://support.google.com/googleplay/answer/16693200?hl=en)
may record time in an app. Even when available this includes browsing and
does not identify a book. Calibre bookmarks inside an uploaded EPUB can predate
the upload. They do not establish activity in Play Books.

## Libby

1. Inventory books in the Timeline. Include returned loans, expand grouped
   activities, load through the end of each date filter and reconcile counts.
   A loan, return or hold is circulation. Keep repeat loans and distinguish
   ebook and audio editions even when titles match.
2. In the signed-in app, open a title from the Timeline, then **Reading Journey →
   Actions → Export**. See [Reading Journey](https://help.libbyapp.com/en-us/6228.htm)
   and [exporting marks](https://help.libbyapp.com/en-us/6151.htm). Use the
   formats offered by the current app. Check the export against visible marks
   for a known annotated title. A direct link can yield metadata without the
   marks. Treat that as incomplete until verified through the UI.
3. In a JSON export, inspect `readingJourney.title.titleId`, format, ISBN,
   `readingJourney.percent`, `circulation`, `highlights` and `bookmarks`.
   In the observed format, timestamps are epoch milliseconds and positions
   are fractions from 0 to 1. Verify against the UI before converting.
   Marks can have chapter, colour, excerpt and note. Preserve original
   colours without assigning today's meaning to old selections.
4. The on-screen summary can include a first-use date, pickup count, elapsed
   time and estimated time left missing from the JSON. Keep the statement with
   its capture time and locale. Resolve a missing year only with unique
   supporting evidence. Missing fields are unknown. A rounded time-left
   estimate can be consistent with elapsed time times the remaining fraction
   divided by the current fraction. It adds no dated progress point.
5. Compare circulation timestamps converted to the relevant calendar zone
   against the Timeline. Merge overlapping exports by edition, kind, timestamp
   and payload, retaining multiplicity within an export. Keep distinct marks
   at the same timestamp. Record edits as revisions. A last-position snapshot
   has no reliable reading timestamp unless one is supplied. Pickups do not
   give session starts or ends. Never count a cumulative timer once per loan.

## Kindle device

Copy only the relevant records visible over normal device file access. Work
from a snapshot, including SQLite side files if present. Inspect database
schemas before querying. Keep document identifiers for joins private.

- **My Clippings.txt** records additions, including selections, notes and
  bookmarks. Parse the device language, delimiters, printed pages if present,
  location ranges and local timestamps. Keep the literal clock and any assumed
  timezone separately. File modification times are unreliable. Resizing a
  selection can append another entry. Compare document, range, text and time,
  retain originals, and preserve later repetitions and unmatched records.
- **Vocabulary Builder** can include `system/vocabulary/vocab.db`. Inspect
  `LOOKUPS` joined on `LOOKUPS.book_key = BOOK_INFO.id`. The event time is
  `LOOKUPS.timestamp`, the position is `LOOKUPS.pos`. The word table is not an
  event log. Prefer an exact document identifier match with the corresponding
  sidecar directory. A title match alone cannot calibrate an offset.
- **Companion files** can be nested under `documents/**/*.sdr`. Inspect each
  copy, including older nested files. Observed pairs include `.mbs/.mbp1`,
  `.azw3f/.azw3r` and `.yjf/.yjr`. Some documents have only one member.
  Preserve the original file identity. Multiple saves are possible for a
  document. Do not add together repeated cumulative snapshots.
- **Reading stream database** can be a pending-message queue. An empty queue
  does not rule out previously synced activity. An email, document transfer,
  metadata cache or download is evidence of acquisition only.

### Checking companion records

Observed binary objects begin with byte `FE`, a two-byte big-endian name length
and the name. Validate field types, lengths, terminators and plausible units
on independent records. A string search alone can hit annotation text. Skip
unknown layouts. In the versions checked, tags `01`, `02`, `03`, `04` mark an
integer, long, nullable string and double. The numeric payloads use big-endian
encoding. Keep raw offsets opaque until formats have been verified.

| Object                                      | Useful fields                                                | What to verify                                                                                 |
| ------------------------------------------- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| `timer.model`                               | Version, cumulative milliseconds, measured words, word ratio | Ratio can exceed one. Treat words per active minute as descriptive for that copy.              |
| `timer.average.calculator.*`                | Distributions and outlier samples                            | These lack event times. The speed model does not yield a sequence of page turns.               |
| `lpr`, `fpr`                                | Last saved and furthest positions                            | Test timestamps separately. A negative sentinel is unknown. A save is not a confirmed finish.  |
| `page.history.store`, `page.history.record` | Sparse position strings with epoch timestamps                | Check declared counts. History can be empty or very short. A record need not be a first visit. |
| `annotation.personal.*`                     | Start, end, creation and modification times                  | The sidecar can retain fewer marks than clippings. Do not double-count the same annotation.    |

### Calibrating locations

1. Start with document and annotation kind. Compare distinct clipping times
   against sidecar creation times within that edition. Check timezone, clock
   differences and precision. A near-minute difference was observed in one
   format. Never hard-code that correction across devices. Require a unique
   match in both directions and validate ranges independently.
2. For numeric prefixes of one legacy `.mbp1` format, both ends of matched
   annotations agreed with `floor(offset / 150) + 1`. Re-test against each
   edition. Applying this to a compatible lookup or page-history record is
   **inferred**. Printed pages and Kindle locations are different units.
3. That rule failed for `.azw3r` and `.yjr`. A position string may contain an
   opaque prefix followed by a numeric suffix. Validate ordering before using
   numeric components. For the same copy, use matching endpoints or the
   nearest lower and upper known anchors. Reject ambiguous or inverted
   mappings. Keep out-of-range offsets raw. Do not turn the largest observed
   location into a book length or interpolate missing dates.
4. Check lookup words against overlapping selections where available. Compare
   per-source and per-edition counts, unmatched IDs, duplicate candidates,
   clock offsets and abrupt jumps. Treat long gaps as unknown. In charts use
   points or ranges. Separate saves, circulation and explicit completions.

## Amazon account exports

These are separate from a USB copy. With the account owner's consent use
[Amazon's personal data request](https://digprjsurvey.amazon.com/csad/help/node/GW8M2CA96DDRRD7F).
Check the delivered inventory, date span, content types and field definitions.
Public descriptions of individual exports are clues, not guarantees.

- Look for document metadata and personal document IDs for Send to Kindle.
  Preserve different editions, samples and full books. Do not assume a retail
  ASIN for a personal document.
- Look for device reading sessions, Reading Insights session adjustments and
  Whispersync reading positions. Preserve their separate meanings. Compare
  intervals, device and document IDs before counting overlapping time.
  A page-turn count is not a set of timestamps. A sync update may arrive long
  after the device event. Prefer a verified device modification time for a
  position and retain the server timestamp separately.
- [Amazon's Kindle guide](https://s3-us-west-2.amazonaws.com/customerdocumentation/EC/Kindle_User_Guide_EN-GB.pdf#page=29)
  describes a device-local pace estimate. That statement does not establish
  server retention of reading events. See the [account export overview](https://github.com/jamert/kindle-export-explorer)
  and [Whispersync observations](https://github.com/jamert/kindle-export-explorer/blob/main/docs/WHISPERSYNC_RESEARCH.md)
  for independent observations. No third-party code is required.

## Reader boundary

Keep imported activity separate from native sessions. Reader's
[book history query](../../src/features/reading-history/use-book-reading-history.ts)
loads sessions by book ID. The [estimate](../../src/features/reading-history/reading-history.ts)
uses only that book's active time and forward page movement in the current
layout. The normal visit rules still apply. Isolated opens under 30 seconds
drop out. Nearby short returns can increase daily time but never contribute
to pace. Stationary, reverse and very fast qualifying visits remain in
history but do not set the pace. The two-second page threshold is a heuristic. Session endpoints
cannot reveal every jump within a visit. Wait for ten usable pages before
showing an estimate. Never borrow a faster book's pace for a new title.

## Readest and print loans

Preserve an original Readest backup before reimporting an EPUB. A matching
file can restore older annotations. Compare creation dates and positions
against independent reading evidence. Exclude deleted marks, test data,
and activity caused by the recovery itself. Match attached notes to their
passage before projecting one mark with a note. Keep marks under
`readest.marks`, with the original local `date`, creation instant `placedAt`
in milliseconds, `chapter` (empty when unknown), optional `page`, `kind`,
`text` and `note`. A recovered position cannot establish a finish or elapsed
time. Only mark dates enter activity statistics.

Match physical loans to the work by title, author and edition. For NLB,
pair recorded dates with receipts and keep each borrowing separately in
`nlb` as `{ borrowed, returned? }`. Leave unknown returns absent even when a
due date is available. The NLB timeline shows both events. They contribute
no reading days, durations or finishes. A short optional `context` identifies
independently confirmed formats or book clubs. Keep transcripts, account
identifiers, source filenames and receipts outside the projection.
