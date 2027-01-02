# How a Damai note gets saved

Choose **Open Folder** when other programs need to edit the same Markdown.
Choose a **managed vault** when you want offline history or replication.
Both use the same editor, split views, links and search. Journal has its
[own storage and backup](JOURNAL.md).

```mermaid
flowchart TD
  UI["Editor and panes"] <--> B["Shared document buffer"]
  B <--> V["NotesBackend"]
  C["VaultBackend · list, read, subscribe, close"] --> V
  C --> J["JournalVault · private mount"]
  J --> P["Documents · Daily · Attachments"]
  J <--> E["Journal revisions, drafts and objects"]
  E <--> T["Journal timeline and independent sync"]
  V --> I["Tree, links and search<br/>rebuilt from current entries"]
  V <--> F["FolderVault · Mac companion"]
  F <--> D["Markdown and attachments on disk"]
  D <--> Tools["Other editors, Git and scripts"]
  V <--> M["Managed vault · IndexedDB<br/>Loro snapshots, assets and pending writes"]
  M <--> A["Portable .damai backup<br/>restore into a new vault"]
  M <--> S["Sync · one active Remote per vault"]
  S <-->|local protocol| H["SQLite hub on a trusted computer"]
  H <--> A
  H --> X["Incremental Markdown mirror"]
  X --> G["Optional local Git commits"]
  S <-->|encrypted protocol| W["Workbench session · Cloudflare Worker"]
  W <--> O["Durable Object per account and vault<br/>ordered encrypted envelopes"]
  W <--> R["R2 · encrypted chunks"]
```

## Follow a save

1. Every pane editing a note shares its [buffer](src/editor/documents.ts).
   It journals unconfirmed typing locally and checkpoints after an idle
   period. Search follows committed changes and the open buffer. A failed
   checkpoint leaves a draft available for retry or recovery.
2. In a [folder](FOLDER.md), the file owns the text. The companion checks
   the observed revision, stages a same-filesystem replacement and verifies
   the displaced file. A watcher feeds changes back into the index. If one
   program edits the title and another edits a later paragraph, Damai can
   replay the disjoint line changes against their common base. Ambiguous
   edits create a separate file under `Recovered/` with a Compare action.
   This path has no Loro document, operation log or replication queue.
3. In a [managed vault](src/vault/store.ts), each edited note owns a Loro
   document. The entry stores its current text plus a base64-encoded binary
   snapshot. Unedited notes can start with plain text. File identity survives
   renames. Path, deletion and edit stamps merge separately. Attachments are
   immutable objects identified by SHA-256. One IndexedDB transaction publishes
   the entry, updates local recovery state and queues the write. Offline work
   can continue after this transaction completes.
4. The [scheduler](src/vault/sync.ts) serializes exchanges across tabs when
   Web Locks are available. A new connection pulls before sending pending
   writes and pulls again after sending. A warm hosted session can send first
   and reconcile both writers in one pull. Failed exchanges reset this shortcut.
   Acknowledging an older version cannot clear newer typing. A cursor advances
   in the transaction that commits a contiguous prefix of verified records.
   Switching destinations starts a new generation with a fresh cursor.

## Select a destination

| Need                          | Start here                              | What the destination can read                                                                                                |
| ----------------------------- | --------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| No account or server          | New managed vault                       | This browser profile holds plaintext. Keep independent backups.                                                              |
| Existing directory            | [Mac companion](FOLDER.md)              | Other local tools see the actual files. Keep the companion on loopback.                                                      |
| Local agents or a private hub | [Pair a SQLite hub](HUB.md)             | The hub has plaintext, history and attachments. Use the API-only listener behind a trusted private proxy for remote devices. |
| Encrypted browser replication | [Hosted pilot](../sync-server/DAMAI.md) | The service sees the account, vault name, sequence, sizes and timing. The browser holds the separate vault key in memory.    |

The hosted client sends a full snapshot first, then Loro updates from the
last acknowledged version vector when the new state descends from it.
Concurrent or unavailable bases can fall back to snapshots. Receipts persist
the vector alongside the pending-token check. Before POST, the browser
persists the encrypted packet so a lost reply can retry with identical bytes.
Chunks are encrypted individually and uploaded before their manifest. An
attachment rename reuses its verified chunk manifest within one generation.
A change hint wakes the receiver. Only a verified pull advances its cursor.

The hosted pilot needs a separate opt-in release. Google login provides
account access and cannot recover a lost vault key. Back up the key separately.
This pilot retains the entire encrypted history and uploaded chunks. A new
replica replays from the beginning. The default release and native Notes
pairing do not enable this service.

## Backups, projections and migration

- **Back up** in the browser and the [hub backup command](HUB.md#portable-backups)
  write the same plaintext format. It includes Loro history, file IDs, Trash,
  attachment bytes, preferences and any browser recovery checkpoints. Restore
  creates a fresh, disconnected copy. Inspect that copy before relying on it.
  Unconfirmed drafts, device layout, tokens and connection state stay local.
- **Export vault** creates a ZIP for moving live files into a folder. Extract
  it into a fresh directory. To go the other way, import into a new managed
  vault. The original and the copy can diverge immediately.
- A [mirror](HUB.md#markdown-and-git-mirrors) projects a managed SQLite hub
  into a dedicated directory and optionally commits local Git history.
  It stops on conflicting edits. It never pushes to a Git remote. A hosted
  vault can be backed up locally and restored into a separate SQLite hub
  for a point-in-time export. Continuous mirroring requires the local hub.

## Add an adapter

[VaultBackend](src/vault/backend.ts) describes one isolated collection of
files. List descriptors by folder and read a selected file on demand.
Subscribe to changes and release resources on close. Pass the mounted
backend to consumers explicitly. A path alone never selects a different
vault. A single-file download works across providers.

For an editable Notes workspace, implement `NotesBackend` and call
`Workspace.openBackend(backend, profile)`. Expose a stable entry map,
publish committed changes, preserve the draft protocol, and release watchers
on close. Supply `writeDraft` for file-backed editing and `watch` for external
changes. Managed features are gated by the optional `replica` capability.

The [Journal plugin](src/journal/vault.ts) owns its mount. It only loads
when Journal opens. Documents use message IDs for identity and snapshot
the revision a user opened. The editor packs the Markdown before the
final draft ownership check. Publication uses the existing atomic
`Journal.send` with exactly the observed parents. Data, pairing, drafts
and backups stay separate from Notes. [Folder views](JOURNAL.md#browse-journal-files)
scan indexed heads in bounded pages and never enumerate the draft store.

To add another managed transport, implement [Remote](src/vault/remote.ts).
Supply a reviewed identity and session through `Sync.attach`, and define how
that provider resumes or unlocks after a reload. Scope requests and replay
metadata to the binding generation. Use the store's conditional commits and
acknowledgements. Keep session secrets outside portable entries. A provider
can supply change hints or local agent presence. The editor never polls a
server directly.

## Verification and performance

Run from the root with the pinned Node and Bun. The folder checks require macOS.
The browser and service fixtures use disposable data.

```sh
bun run heavy bun run build:damai
DAMAI_HOSTED_CASES=100 bun run heavy bun run test:damai
DAMAI_TEST_PORT=47512 bun run heavy bun run test:damai:e2e
bun run heavy bun apps/damai/scripts/check-folder-browser.ts
bun run heavy bun apps/damai/scripts/hosted-smoke.ts --bench
bun run heavy bun apps/damai/scripts/hosted-smoke.ts --webkit
bun apps/damai/scripts/bench-vault-sync.ts
```

[Hosted replay](tests/hosted-replay.test.ts) generates offline edits across
three writers, splits pages, drops replies, restarts clients and compares
all writers with a fresh replica. Replay a failing schedule by setting
`DAMAI_HOSTED_SEED` and `DAMAI_HOSTED_CASES=1`. Schedules are seeded.
Device IDs, encryption randomness and OS scheduling remain live. See the
[filesystem schedules](FOLDER.md#verification), [hub fault tests](HUB.md#verify-locally)
and [local Worker setup](../sync-server/DAMAI.md#try-locally) for other layers.

On Apple silicon with Bun 1.3.5, replaying one 108,954-byte note and 64
single-character updates took a median 405.45 ms when each update rebuilt
the snapshot. [Grouping updates by note](src/vault/hosted.ts) took 5.75 ms.
The [benchmark](scripts/bench-vault-sync.ts) alternates both paths, discards
two warmups and checks text and version vectors for every run. The final
update was 439 bytes of JSON versus 154,450 for the complete entry. These
are [in-process measurements](benchmarks/vault-replay.json) before encryption,
IndexedDB and network time. The receiver flushes a prefix after about 4 MiB
of accumulated text, snapshots and deltas. An individual record can exceed
that threshold. See the folder and hub guides for disk benchmarks.

The [two-profile Chromium trace](benchmarks/hosted-local.json) measures
typing and explicit save in one profile through the receiving editor's DOM
update, using the real Worker in local development. The writers alternate.
After two warmup edits, 11 samples gave medians of 59 ms with a preliminary
pull on every exchange and 47 ms with the warm shortcut. These are two
local runs under varying load. The protocol test independently verifies
the saved request and the fallback after a lost acknowledgement. Internet
latency and throughput will depend on the deployment.
