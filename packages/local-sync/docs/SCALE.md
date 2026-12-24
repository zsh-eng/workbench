# How fast can a local library open?

The first screen needs a small, predictable subset of the library. A second
device needs a durable replica of every winning record. Use different budgets
for those two jobs. The experiment changes only the opt-in OPFS adapter.

## What the apps actually ask for

| Code                                                                                                                                | Access pattern                                                                                                                | Storage consequence                                                                                 |
| ----------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| [Reader tables](../../../apps/reader/src/lib/sync-v2/tables.ts)                                                                     | Books, reading state and checkpoints first. Notes, sessions and highlights follow.                                            | Seek directly to a table prefix. Keep high-frequency position changes in the log.                   |
| [Spaced records](../../../apps/spaced2/src/lib/sync/records.ts)                                                                     | One current operation per entity and family. Review history is separate.                                                      | Put current state within reach before reading historical records. Fetch the working set by key.     |
| [Arctic channels](../../../apps/arctic/Browser/src/sync/session.ts) and [storage](../../../apps/arctic/Browser/src/sync/storage.ts) | Library, annotations, reading and content have separate streams. The web client currently loads whole namespaces into memory. | Keep files independent. An indexed backend alone cannot make an eager full-library projection lazy. |
| [Protocol](../src/protocol.ts) and [client](../src/client.ts)                                                                       | Pull up to 500 records per page. Push at most 500 changes or 1 MiB per batch. Versioned edits, retries and tombstones.        | Avoid per-row flushes on restore. Keep the pending index and clock atomic with the rows.            |

## Research applied

- [The RUM conjecture](https://disc.bu.edu/papers/designing-access-methods-the-rum-conjecture) motivates measuring read cost, update cost and space together. Full replay leaves fast point reads but makes startup and resident state proportional to library size. The snapshot trades some random-read speed for a much smaller initial read.
- [WiscKey](https://www.usenix.org/conference/fast16/technical-sessions/presentation/lu) separates keys and values to reduce amplification. Our unit of separation is the block. Each block has a compact key array, end offsets and independent value checksums. A point lookup reads a block, parses the key index and decodes just one value. The snapshot still rewrites live values during compaction.
- [RocksDB partitioned indexes](https://github.com/facebook/rocksdb/wiki/Partitioned-Index-Filters) suggest keeping a small routing directory and reading lower levels on demand. We use the first key per block and a binary search. A Bloom filter would add little for a single immutable run of mostly present keys. Revisit if multiple runs or negative probes become common.
- [SQLite WAL](https://www.sqlite.org/wal.html) separates the latest checkpoint from subsequent edits. Here a durable slot pointer publishes an immutable prefix. The append log contains later versions. A scan merges the sorted delta with the relevant immutable blocks and preserves tombstones. The original compactor held the profile lock throughout the rebuild.
- [SILK](https://www.usenix.org/conference/atc19/presentation/balmau) studies interference between foreground operations and compaction. This motivated the foreground write and worst-case latency probe.
- The [Linux CRC implementation](https://github.com/torvalds/linux/blob/master/lib/crc/crc32-main.c) describes slicing by eight. [Our implementation](../src/opfs/io.ts) processes eight bytes per loop and checks parity against an independent byte-at-a-time implementation. The file still uses IEEE CRC32. A failed checksum aborts access. The directory and selected blocks are verified on demand. Compaction reads and checks all source values, including values shadowed by newer edits.

## Original experiment

The tables below describe the original exclusive rebuild. See the
[incremental rebuild results](ROLLOUT.md) for the follow-up.

Run on a disposable profile. The large test needs several GB of free space.
From the workbench root:

```sh
OPFS_SCALE=1 bun run heavy bun run test:shared:e2e --config playwright.opfs.config.ts --reporter=line > /tmp/opfs-scale.log 2>&1
bun packages/local-sync/lab/scale.ts /tmp/opfs-scale.log > /tmp/opfs-scale.json
```

The [workload](../../../apps/sync-server/e2e/opfs-scale.ts) uses synthetic,
zero-padded IDs, about one tombstone per 101 records and two table families.
Reader has 5,000 priority keys among 500,000 rows. Spaced has 100,000 among
one million. These proportions and sizes are stress assumptions. They are
not estimates of any user's library. Pages are 500 rows in ordered arrival.
The payload model excludes binary files, stream envelopes, compression,
TLS, authentication, priority duplicates, server processing and rendering.
Arctic was inspected in source only. No customer data was read.

A fresh dedicated worker joins the profile, reads stats and returns 500
priority rows to the page. Compare three log replays with five indexed opens
of the same data after one explicit compaction. The OS cache stays warm.
Rebuilding the compacted file is timed separately. In a real cold install the
first sync still writes the log. Further appends increase replay time until
the next compaction. Test the first useful page, not the time to compute all
domain objects. App prefixes are ASCII. Scan order and the exclusive `after`
cursor use JS string ordering. A page can include tombstones. Each call
takes a new snapshot, so a paginated UI must refresh if another tab writes.

The IndexedDB control uses a warm open connection. It issues one range
`getAll` for a contiguous page, or many `get` requests in one read transaction.
The OPFS path includes worker messages, locks, profile verification and
short-lived handles. We alternate read order and compare every returned
field. Six first-pass trials per size use disjoint scattered keys. A second
immediate OPFS read tests reuse. The cache retains selected encoded rows
under a 16 MiB charge per index, excluding JS overhead. The mutable suffix,
directory, pending index and live heap have separate costs. The benchmark
checks a 50-change outbox after reopening and 32 updates to one hot key.
It does not time an IndexedDB restore or prove a general engine speedup.

## Results

See [the final measurements](evidence/scale.json) for the timing samples,
page-apply percentiles and the [calculator](../lab/scale.ts) for the formulas.
Medians in milliseconds on an M1 Pro. Timing samples were taken on a shared
machine. WebKit here is desktop Playwright WebKit. Validate on a physical
phone with a production-shaped copy before migration.

| Browser and dataset | Log to first page | Indexed to first page | Ratio | Directory | Compaction |
| ------------------- | ----------------: | --------------------: | ----: | --------: | ---------: |
| Chromium Reader     |           1,897.9 |                  87.9 | 21.6× |   2.80 MB |      2,320 |
| Chromium Spaced     |           2,792.3 |                    60 | 46.5× |   4.17 MB |      2,315 |
| WebKit Reader       |             1,921 |                    60 | 32.0× |   2.80 MB |      1,595 |
| WebKit Spaced       |             3,253 |                    65 | 50.0× |   4.17 MB |      2,816 |

These ratios compare two ways to open an existing OPFS replica.
A first-ever restore still has to download and apply data. The test restores
into a log and then explicitly compacts it. The Reader log used 371.8 MB and
the compacted file used 324.0 MB. Spaced used 552.7 MB and 447.4 MB. Both
versions coexist during compaction. At these sizes an idle rebuild costs
roughly one or two saved reopens. It cannot be allowed to block a live
edit for that long.

Each cell below shows **direct IndexedDB / indexed OPFS / immediate OPFS repeat**.
The first column uses a contiguous range. The others use scattered point
lookups. A timer result of zero is below the observed clock resolution.

| Dataset         | First 500 by prefix |            1 key |         500 keys |         4,096 keys |
| --------------- | ------------------: | ---------------: | ---------------: | -----------------: |
| Chromium Reader |     2.3 / 3.6 / 3.5 |   0.15 / 1.1 / 1 | 8.5 / 6.4 / 2.35 |  68.6 / 38.9 / 9.1 |
| Chromium Spaced |   2.15 / 3.4 / 3.05 | 0.2 / 1.05 / 0.9 | 8.8 / 6.65 / 2.3 | 68.15 / 43.9 / 8.6 |
| WebKit Reader   |         2.5 / 5 / 4 |      0.5 / 1 / 1 |   21.5 / 7.5 / 3 |      167 / 48 / 16 |
| WebKit Spaced   |           2 / 4 / 4 |     0.5 / <1 / 1 |       69 / 8 / 2 |  487 / 58.5 / 13.5 |

The fast contiguous IndexedDB reads are a reason to preserve batched range
queries in apps. Scattered access benefits from indexing and caching. Retaining
all rows from full replay was faster still for many scattered keys. It costs
startup time and unbounded memory. Neither cache strategy is a free win.

### What changed during the experiment

An early Chrome test decoded every row in a block even for one key. Its
4,096-key Reader result was 125.05 ms. The new layout validates only the
requested value and caches individual point hits in two generations. The
first harness reused some keys across sizes. The final harness removes that
overlap. Treat the early result as diagnostic. [Initial traces](evidence/scale-early.json)
also preserve the original one-byte CRC and warm-read calibration. Median
16 MiB CRC time moved from 43.75 to 16.7 ms in Chromium and 38.5 to 10 ms
in WebKit. This change affects both log and snapshot reads.

[The original deterministic run](evidence/scale-dst.json) covered 10,000
schedules in the append path. It does not include compaction in those
randomized schedules. Separate [recovery tests](../test/opfs.test.ts) exercise
torn publication, a failed flush, same-size retries, updates during HTTP
acknowledgement, six successive compactions, escaped 64 KiB values and
localized corruption. The extra durable row count changes frame lengths and
therefore which byte cuts produce a torn write.

## A budget to beat

A physical bandwidth ceiling and a local timing estimate answer different
questions. For N records occupying W uncompressed bytes on a link carrying
B payload bits per second, the transfer takes at least 8W/B seconds. Even
perfect overlap with local writes takes at least the slower stage for fixed
stage service times. Measured local page time includes validation, the worker
round trip and a flush. The network model assumes the same rate can continue
during overlap. Additional CPU work, stalls and server time can only increase
that estimate for the same bytes and stage rates.

At 100 Mbps the two workloads need at least 23.96 s and 31.35 s on the wire.
To keep up, storage has about 23.96 ms and 15.67 ms per page respectively.
At 1 Gbps these budgets fall to 2.40 ms and 1.57 ms. Reducing bytes and
starting useful work early can beat a faster storage loop on a slow link.

For the local estimates use the [dedicated worker calibration](../../../apps/sync-server/e2e/opfs-calibration.ts).
Measure 64 MiB of sequential reads, 500 random 8 KiB reads, 16 MiB of CRC,
32,000 record decodes, 32 flushes and worker copy versus ping. Six trials
per component. [OPFS reads](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemSyncAccessHandle/read)
are synchronous in a dedicated worker. [Flush](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemSyncAccessHandle/flush)
remains on the acknowledgement path.

- Full replay has to read and checksum every byte, then decode and index it.
  Use file bytes divided by each of the two measured rates and add those
  times. This accounts for only part of a serial replay.
- For an indexed first page, start with worker startup plus join, add the
  directory read and CRC at the same rates, then an empty command and a
  500-row response copy above ping. Remaining time includes directory
  parsing, stats, page reads and projection. Directory bytes exclude each
  block's local key table. The block target is 8,192 estimated characters.
- For 500 scattered keys, add one empty command, incremental copy, 500
  random block reads, one 500-row decode and CRC on the mean page payload.
  This omits key transport, directory lookup, per-block index parsing and
  small-buffer overhead. These calibrated budgets are optimistic estimates.
  Hardware caches, value sizes and browser scheduling can move them.

| Dataset         | Model open / measured ms | Model 500 / measured ms | Estimated ceiling / achieved (k rows/s) | Local apply (s) | Link crossover (Mbps) |
| --------------- | -----------------------: | ----------------------: | --------------------------------------: | --------------: | --------------------: |
| Chromium Reader |              56.0 / 87.9 |              2.40 / 6.4 |                                208 / 78 |            9.17 |                   261 |
| Chromium Spaced |                30.7 / 60 |             2.55 / 6.65 |                                196 / 75 |           20.51 |                   153 |
| WebKit Reader   |                35.2 / 60 |              2.85 / 7.5 |                                175 / 67 |            4.67 |                   513 |
| WebKit Spaced   |                35.1 / 65 |                2.79 / 8 |                              179 / 62.5 |            8.15 |                   385 |

For example, warm Chromium on the Spaced data read 64 MiB in 4.55 ms and
computed a CRC over 16 MiB in 16.7 ms. Replaying 552.7 MB at these rates
would spend about 37.5 ms reading and 550 ms checksumming, even before
JSON decoding. Reading only a 4.17 MB directory reduces these terms to
about 0.28 ms and 4.15 ms. Worker startup and join cost another 24.8 ms.
The discrepancy with the observed 60 ms includes directory parsing and
returning the first page. No physical disk bandwidth is inferred.

For 500 scattered Spaced keys in Chromium, an empty locked command took
1.10 ms. Add 0.415 ms for the response copy above ping, 0.55 ms for 500
random reads, 0.291 ms for decoding and roughly 0.195 ms for CRC. That gives
about 2.55 ms, or 196k rows/s, against a measured 6.65 ms. The next target
is to reduce per-key indexing and decoding overhead without weakening checks.
Immediate repeats skip IO and are outside this model.

At 100 Mbps all four uncompressed workloads are transfer-bound under ideal
overlap. Compression can move the bottleneck back to the database. Across
all trials the median committed hot edit took 1–2.15 ms per workload.
At 1 Gbps the local restore path would need roughly 1.95–6.54× more
throughput to keep up. Try transferring several verified pages in a worker
batch while preserving atomic visibility and the durable edit path. Re-test
with realistic payload entropy and real network traces before setting policy.

## Follow-up

[Incremental compaction](OPFS.md) now lets foreground edits proceed during
a rebuild. It remains explicit. Compare the [new scale run](evidence/scale-incremental.json)
with the original measurements above. The [rollout checks](ROLLOUT.md)
cover concurrent edits, fault injection, a simulator and real mirror data.
