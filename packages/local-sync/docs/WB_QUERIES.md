# Query indexes on the wb mirror · 25 December 2026

**Keep IndexedDB in all three apps.** The matched workers answer warm
queries from the same index in memory. Switching the file store helps
some commits, but slows the first read. On the notebook, article library
and due queue, IndexedDB won all 48 paired worker reopens. OPFS won 42
of the same 48 edit batches. Each batch changed 25 projected rows.
On WebKit the queue edit took 1.5 ms with OPFS and 5.5 ms with IndexedDB.
Reopening the queue took 132.5 ms and 35.5 ms respectively.

The largest useful change was **Spaced review duration by study day**.
A one-year chart from native IndexedDB took 19.5 ms on WebKit and
16.95 ms on Chromium. Storing daily totals reduced those times to
1.16 ms and 1.00 ms. Both versions used a day range and batched reads.
In the page index, the WebKit query fell from 11.83 ms to 0.052 ms.
The result was identical through a review undo and restore. These are
query costs on derived data. They exclude creating those totals from
the original operations. Keep the raw reviews. Any production cache
must rebuild on a time zone change and reconcile edits and deletions.

For the other screens, a simple filter on already loaded objects took
under 1 ms at the median. The Arctic index saves about 0.12 ms sorting
Saved on WebKit. It loses to filtering an already sorted shelf by topic.
Reader's in-book filter takes a few microseconds. Spaced still sorts
eligible cards by ID hash. An extra due-date index did not beat a simple
scan of the loaded schedules.

## WebKit 26.4

| Warm query (ms)             | Native IDB | IDB, page | IDB, worker | OPFS, worker | Page scan |
| --------------------------- | ---------: | --------: | ----------: | -----------: | --------: |
| Reader notebook · notebook  |       1.22 |     0.001 |       0.315 |        0.331 |     0.005 |
| Reader notebook · ink       |      0.842 |     0.002 |       0.203 |        0.217 |     0.003 |
| Arctic library · saved      |       6.75 |     0.015 |       2.833 |        2.778 |     0.138 |
| Arctic library · topic      |        2.6 |     0.014 |       1.021 |            1 |     0.008 |
| Arctic library · archive    |      2.042 |     0.004 |       0.842 |        0.828 |     0.026 |
| Spaced queue · due          |      8.167 |     0.828 |       3.188 |        2.889 |     0.593 |
| Spaced events · month       |      1.232 |     0.121 |        0.26 |        0.249 |         — |
| Spaced events · year        |       19.5 |    11.833 |         9.5 |        8.667 |         — |
| Spaced daily totals · month |      0.408 |     0.006 |       0.102 |        0.111 |         — |
| Spaced daily totals · year  |      1.162 |     0.052 |       0.136 |        0.135 |         — |

Median **build / reopen through first query / edit** in ms.

| Workload            |        Native IDB |     IDB, page |       IDB, worker |        OPFS, worker |
| ------------------- | ----------------: | ------------: | ----------------: | ------------------: |
| Reader notebook     |    43.5 / 3 / 6.5 |  13 / 4.5 / 5 |      21 / 9 / 3.5 |       22.5 / 21 / 1 |
| Arctic library      |        61 / 9 / 8 |    17 / 5 / 5 |   28.5 / 15.5 / 5 |       31.5 / 31 / 2 |
| Spaced queue        |  392 / 11.5 / 6.5 | 90 / 25 / 5.5 |  127 / 35.5 / 5.5 | 156.5 / 132.5 / 1.5 |
| Spaced events       | 161.5 / 3.5 / 4.5 | 165 / 84 / 14 | 395 / 101.5 / 4.5 |     273 / 139.5 / 2 |
| Spaced daily totals |    31.5 / 2 / 3.5 |   8.5 / 3 / 3 |    17.5 / 8.5 / 3 |       12.5 / 10 / 2 |

## Chromium 147

| Warm query (ms)             | Native IDB | IDB, page | IDB, worker | OPFS, worker | Page scan |
| --------------------------- | ---------: | --------: | ----------: | -----------: | --------: |
| Reader notebook · notebook  |      0.795 |     0.002 |       0.142 |        0.166 |     0.008 |
| Reader notebook · ink       |      0.467 |     0.001 |       0.104 |        0.104 |     0.004 |
| Arctic library · saved      |      4.408 |     0.008 |       1.215 |        1.247 |     0.147 |
| Arctic library · topic      |      1.578 |     0.004 |       0.463 |         0.44 |     0.011 |
| Arctic library · archive    |      1.303 |     0.002 |        0.37 |        0.409 |     0.031 |
| Spaced queue · due          |      6.362 |     0.754 |       1.877 |         1.82 |     0.704 |
| Spaced events · month       |      0.853 |     0.045 |       0.105 |        0.162 |         — |
| Spaced events · year        |      16.95 |     6.062 |        5.48 |        4.075 |         — |
| Spaced daily totals · month |      0.171 |     0.003 |       0.036 |        0.038 |         — |
| Spaced daily totals · year  |      1.002 |     0.022 |       0.056 |        0.058 |         — |

Median **build / reopen through first query / edit** in ms.

| Workload            |          Native IDB |          IDB, page |           IDB, worker |         OPFS, worker |
| ------------------- | ------------------: | -----------------: | --------------------: | -------------------: |
| Reader notebook     |   46.2 / 1.15 / 3.2 |   12.9 / 3.1 / 2.9 |    17.55 / 7.6 / 2.95 |  16.25 / 11.65 / 2.4 |
| Arctic library      |     52.55 / 5 / 2.9 | 14.65 / 3.95 / 2.6 |    18.35 / 9.9 / 2.85 |  18.05 / 14.25 / 2.1 |
| Spaced queue        |  478.45 / 8.3 / 4.1 | 51.3 / 22.2 / 3.35 |  70.15 / 34.35 / 3.05 |   69.25 / 48.9 / 2.6 |
| Spaced events       | 73.35 / 1.25 / 2.05 | 88.8 / 90.9 / 2.05 | 180.55 / 92.55 / 1.95 | 208.9 / 110.25 / 1.6 |
| Spaced daily totals |   36.85 / 0.4 / 1.3 |   4.2 / 1.05 / 1.3 |     8.9 / 4.95 / 1.45 |      9.7 / 7.6 / 1.8 |

## Control paths

- **Native IDB** uses one batched `getAll` per query. Reader and Arctic
  use a multi-entry index of ordered tuples for each facet combination,
  with the primary key breaking ties. The queue indexes the later of the
  due and suspension times. History uses a primary day range, with one
  encoded block per day containing either individual duration events or
  their totals. An undo rewrites only its day.
- **IDB, page** stores 256-row pages and subsequent edits
  and runs the ordered index in the
  page. Queries return existing objects. Postings are ordered arrays and
  membership sets. A query starts with the shortest list, seeks to its lower
  bound and tests the remaining predicates. Edits replace only affected
  postings. Sorted array insertion and removal can still shift many entries.
- **IDB, worker and OPFS, worker** use identical worker code,
  page encodings, edit batches, index and messages. Both hydrate the index
  on open. The OPFS path uses the checksummed log and
  an exclusive handle for the whole trial. It flushes each transaction.
  IndexedDB requests strict durability and waits for commit. The single
  owner omits cross-tab locks and lease checks. Warm reads include the
  worker round trip and result copy. They do no file IO. Compare these
  two columns to isolate persistence. A page query avoids the copy.
- **Page scan** runs the screen's filter and ordering on prepared arrays
  in memory. Reader starts with the current book. Arctic topic selection
  starts with the sorted saved shelf. The due queue starts with parsed
  dates. These are lower-cost alternatives when the page has the data.

## Workload and correctness

The adapter reads one local
SQLite snapshot into memory, checks each scope against the backup identity
and sends only the selected namespaces to isolated test origins. No files,
credentials or network service are required. The browser reads records
through intercepted requests. Only aggregate counts and timings appear
in the [trace](evidence/wb-queries.jsonl).

- **Reader** used 1,547 source records. The projection follows [notebook
  assembly](../../../apps/reader/src/features/reader/ReaderNotes.tsx) and
  [chronological and ink filters](../../../apps/reader/src/features/reader/MobileStreamNotebook.tsx).
  It normalizes mixed timestamp formats, resolves current ink on attached
  notes, and excludes deleted, invisible and already attached standalone
  marks. There were 679 entries across books. The largest book used a
  single ink. The largest with several inks had 100 entries, 54 matching
  its most common ink. Recolouring 25 standalone marks left 29 matches.
  No EPUB layout or anchor resolution runs here.
- **Arctic** used 3,709 records from `arctic` and `arctic-content` and
  the [web projector](../../../apps/arctic/Browser/src/articles.ts).
  The [library](../../../apps/arctic/Browser/src/Library.tsx) reads
  731 saved articles, 235 matching the most common topic and 183 archived.
  Sort by saved time with last visit as fallback, then URL. Archive
  25 matching articles. URL tie ranks are fixed for these edits. Reading
  sessions, annotations and article bodies do not enter these queries.
- **Spaced** used 103,734 operation records. The [review queue](../../../apps/spaced2/src/components/hooks/query.tsx)
  returned 696 of 7,859 live cards, then 671 after 25 suspensions.
  The chart uses the [study-day clock](../../../apps/spaced2/src/lib/study-day.ts)
  at 04:00 in Singapore and the [one-month and one-year duration ranges](../../../apps/spaced2/src/components/stats/time-bar-chart.tsx).
  68,398 live events cover 743 study days. Both representations produce
  28 daily and 13 monthly buckets for the selected intervals. The chart
  reference sums raw events independently. The undo changes one review.
  The replay clock is 09:00 Singapore time on 25 December 2026.

Each query checks the ordered values against a reference on first read,
after the timed warm loop, after edits, after restarting and after undo.
The experiment starts at the query projection. It excludes network,
raw operation ingestion, outbox, conflict resolution, live UI and rendering.
`projectMs` includes fixture and reference preparation. Build starts
with projected rows in memory. Reopen includes opening an existing store
and the first listed query for the workload. It uses a fresh worker when
applicable, a warm bundle and the OS file cache. The edit timing covers
persisting a prepared batch and updating indexes. The trace also records
the reads after the edit separately. Physical phones, memory pressure
and concurrent writers remain unmeasured.

## Historical measurements

The benchmark and OPFS backend were retired after these tests. The trace
contains 320 trials after warmup, rotating the four implementations over
eight rounds per dataset and desktop engine. Warm samples average at least
three reads until 24 ms or 4,000 reads. Other columns show the median of
individual trials. The Arctic scan control preserved projector input order.
WebKit reports whole milliseconds for individual operations. Other activity
on the same machine can affect small differences. No physical iPhone was tested.
