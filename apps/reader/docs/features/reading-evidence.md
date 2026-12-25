# Reconstructing reading history from Kindle and Libby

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
layout. The normal visit rules still apply. Isolated opens under 20 seconds
drop out. Nearby short returns can increase daily time but never contribute
to pace. Stationary, reverse and very fast qualifying visits remain in
history but do not set the pace. The two-second page threshold is a heuristic. Session endpoints
cannot reveal every jump within a visit. Wait for ten usable pages before
showing an estimate. Never borrow a faster book's pace for a new title.
