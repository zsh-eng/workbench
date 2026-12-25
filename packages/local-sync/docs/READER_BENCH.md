# Reader release decision · 25 December 2026

Keep Reader on IndexedDB. The new importer finishes sooner, but readers
can use the existing shelf earlier and reopen it faster. Reader shipped the two
highlight queries separately in `1ffb94c5`. The pilot has been retired.

Across all 24 paired rounds on each engine, bulk OPFS took longer than
IndexedDB to reopen, read all highlights and read a book after a peer
update. On WebKit, four extra reopens at the median cost 76 ms. That
exceeds the 70 ms saved on a single complete pull. The priority path
makes the first shelf available sooner than bulk but costs more to reopen.

## What a reader waits for

Median milliseconds on a local copy of 1,547 Reader records. The shelf
needs books, reading state and per-device checkpoints. Its first commit
marks when all three tables are available for a query. Reopen includes
a new connection, a new worker for OPFS and a read of all three tables.
Neither measure includes a screen render or EPUB files.

| WebKit (ms)                                  | IndexedDB | OPFS bulk | OPFS priority |
| -------------------------------------------- | --------: | --------: | ------------: |
| First shelf commit                           |     102.5 |     165.5 |         103.5 |
| Complete first pull                          |     235.5 |     165.5 |         164.5 |
| Complete first pull with responses in memory |     179.5 |     115.5 |           111 |
| Reopen through shelf read                    |         8 |        27 |            64 |
| ↳ Start worker and acquire lease             |         — |        10 |            10 |
| ↳ Mount and refresh replica                  |         — |         2 |          41.5 |
| ↳ Read shelf                                 |         4 |        15 |            13 |
| Repeat shelf read                            |         3 |         6 |             6 |
| All highlights                               |         3 |        14 |             7 |
| One book after reading all highlights        |         2 |       1.5 |             1 |
| One book after receiving 25 edits            |         2 |        12 |             5 |
| Sync with no changes                         |         3 |         5 |             5 |
| Receive 25 peer edits                        |       8.5 |        12 |            11 |
| Recolor one highlight locally                |         1 |         2 |             2 |
| Sync one pending highlight                   |         7 |         9 |            10 |

| Chromium (ms)                                | IndexedDB | OPFS bulk | OPFS priority |
| -------------------------------------------- | --------: | --------: | ------------: |
| First shelf commit                           |      71.5 |     143.8 |         80.95 |
| Complete first pull                          |    205.05 |     143.8 |         141.4 |
| Complete first pull with responses in memory |     164.1 |     104.6 |        100.05 |
| Reopen through shelf read                    |       6.5 |     19.75 |          31.2 |
| ↳ Start worker and acquire lease             |         — |       7.2 |           7.3 |
| ↳ Mount and refresh replica                  |         — |       2.1 |          16.5 |
| ↳ Read shelf                                 |       3.7 |      10.4 |           7.3 |
| Repeat shelf read                            |       2.7 |       3.7 |           3.7 |
| All highlights                               |       3.5 |       8.2 |           6.1 |
| One book after reading all highlights        |       1.2 |       1.5 |           1.6 |
| One book after receiving 25 edits            |       1.3 |      6.85 |           5.1 |
| Sync with no changes                         |       2.9 |      5.95 |          6.45 |
| Receive 25 peer edits                        |       6.8 |      12.1 |            12 |
| Recolor one highlight locally                |       0.6 |       2.7 |          2.55 |
| Sync one pending highlight                   |      6.05 |     12.05 |         12.15 |

The indented rows break down reopen. Medians need not add up. Dexie opens
lazily. Its first shelf query includes opening the database. The total is the
comparison that matters. IndexedDB and OPFS priority use Reader’s priority
prefixes. Bulk publishes a snapshot only after the entire download.
Priority restores the shelf earlier but replays a log on reopen. None of
these times includes a two-store migration audit.

## Highlight queries in production

Reader now [reads a table or book range in bulk](../../../apps/reader/src/data/highlights.ts)
and removes tombstones in memory. This avoids a Dexie cursor callback per
row. The range temporarily includes deleted rows. Each trial checks that both
paths return the same records in the same order. The library contained 701
highlights, including 24 tombstones. The largest book had 144 live highlights.
The measurements exclude timestamp normalization, sorting and rendering.

| Engine       | All, cursor | All, bulk | Book, cursor | Book, bulk |
| ------------ | ----------: | --------: | -----------: | ---------: |
| WebKit 26.4  |          30 |         3 |            8 |          2 |
| Chromium 147 |        6.35 |       3.5 |          2.2 |        1.2 |

## Historical measurements

The [samples](evidence/reader-wb-views.jsonl) record 24 trials per engine
and path. Twelve first pulls used local routes and twelve replayed buffered
responses. All subsequent syncs used local routes. The OPFS warm book query
filtered an already loaded view. Any write invalidated it, so the first
query after a pull decoded all highlights again. IndexedDB used its book
index. No production database was migrated.
