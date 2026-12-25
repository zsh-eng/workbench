# Account ownership, local copies and usage

Product proposal. The audit below describes the baseline at `21022df1`.
Release `439a9b24` fixed the Arctic first-scope check and stale acknowledgement.
The remaining sections define acceptance criteria. They do not enable a migration,
change the wire protocol or impose limits on existing libraries.

A reader can start a book offline, create highlights, sign in on a shared tablet
and later switch accounts. At every step they can tell which library is open,
where their edits are saved and what will leave the device. A guest edit reaches
an account only through a confirmed copy. An edit in account A never enters B.
Guest data belongs to this browser profile. Other people who use the same
profile can see it. Explain this before offering a guest copy on a shared device.

## Implementation status

Reader and Spaced now use [browser profiles](../README.md#browser-account-isolation)
for shared sync. The [browser test](../../../apps/sync-server/e2e/account-profiles.spec.ts)
uses the same record key in three libraries and checks recovery after a lost
session, an account switch and IndexedDB eviction. Guest copy, explicit local
removal and export remain proposals.

The [service usage endpoint](../../../apps/sync-server/README.md#sync-usage)
measures account storage and daily writes. Enforcement is opt-in. Clients
that use the [journal](../src/journal.ts) also record logical rows and bytes
for committed pulls, reconciled pushes and acknowledged wins. Reader uses
this journal. Its local-day totals can miss a lost reply and omit repeated
priority records filtered before commit. Older entries lack byte counts.
Use server totals for limits. Device storage estimates, physical transfer
bytes and plan enforcement remain separate work.

## Baseline evidence

- **Reader** keys the [library](../../../apps/reader/src/lib/sync-v2/db.ts#L39)
  and [client state](../../../apps/reader/src/lib/sync-v2/client-state.ts#L17)
  by API origin. [Sign-out](../../../apps/reader/src/components/AccountMenu.tsx#L202)
  leaves the library in place. The [app](../../../apps/reader/src/App.tsx#L162)
  can display it signed out. [Sync](../../../apps/reader/src/hooks/use-sync.ts#L42)
  starts again on authentication. A signed-out edit can enter the old outbox.
- **Spaced** uses [one store per origin](../../../apps/spaced2/src/lib/db/persistence.ts#L14).
  Its [shared sync engine](../../../apps/spaced2/src/lib/sync/engine.ts#L112)
  binds an unowned store on first sign-in and stops sync on an owner mismatch.
  The old local data can remain visible. [Confirmed logout](../../../apps/spaced2/src/lib/auth/privacy.ts#L10)
  clears local data, images and the draft without checking the pending queue.
- **Arctic web** [partitions by user ID](../../../apps/arctic/Browser/src/sync/idb.ts#L1).
  [Startup](../../../apps/arctic/Browser/src/App.tsx#L43) can open a remembered
  profile before it verifies the cookie. Require the expected account even for
  a first scope lookup. [Logout](../../../apps/arctic/Browser/src/ui.tsx#L812)
  already offers a discard decision when uploads remain.
- **Arctic native** provides a useful precedent. It [pulls before offering a copy](../../../apps/arctic/Sources/LibrarySync.swift#L99),
  [retains separate profiles on logout](../../../apps/arctic/Sources/LibrarySync.swift#L297)
  and [checks the persisted scope](../../../apps/arctic/Sync/Sources/ArcticSync/SyncStore.swift#L146).
- The [host](../../../apps/sync-server/src/index.ts#L133) already rejects
  mismatched scoped requests. This protects a bound stream. It cannot tell who
  authored an unowned local row or prevent an old account's shelf from rendering.
  The account risks above come from source inspection. No live transfer between
  two users was established.

**Arctic regression before the fix.** Open two
[RecordStorage](../../../apps/arctic/Browser/src/sync/storage.ts#L277)
instances on the same IndexedDB database before either writes. A writes
`first` and reads its pending batch. B writes `second` to the same key. A
fresh connection reads `second` with one pending edit. A accepts its original
batch using `reconcilePushResults`. B still displays `second`. After reopening,
the database contains `first` with zero pending edits. This ran in Bun with
`fake-indexeddb` and a synthetic accepted reply. The [two-tab regression](../../../apps/arctic/Browser/tests/sync-tabs.spec.ts)
now tests replay, clock rollback and a retry. The [seeded integration tests](../test/simulation.test.ts)
exercise lost replies, retries and restarts with IndexedDB.

## Choose a library before opening storage

Key each local profile by canonical API origin, app, and either a random
persistent guest ID or the authenticated [user ID](../../../apps/sync-server/migrations/0001_auth.sql).
Email, display name and provider links can change. Group Arctic's streams in
one profile. Give each stream its own namespace, server epoch, cursor, clock
and outbox. Include the profile in every file path, draft, search index,
thumbnail, query cache, background job and diagnostic history. Bind each view
and task to the current durable profile generation.

| Event                                      | Required behavior                                                                                                                                                                                |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| First launch                               | Open a local guest library. Show “On this device” and offer export. No sync requests. Explain the risk of clearing browser data.                                                                 |
| Sign in                                    | Verify the session principal, open its separate profile and pull. A nonempty guest library gets a copy offer. Default to “Open account only”.                                                    |
| Network unavailable                        | Keep the active profile editable. Show “Saved here · Offline”. Verify the principal and stream before resuming transfers.                                                                        |
| Session expired or revoked                 | Stop transfers and lock the account view. Show “Saved here · Sign in to sync”. Retain pending work. Reopen only for the same verified principal.                                                 |
| Switch from A to B                         | Invalidate A, clear the visible shelf and navigation state, then open B. Never offer A's data to B. Keep A's pending work scoped to A.                                                           |
| Sign out                                   | Detach the account from all local views and restore the guest profile. Keep the account copy closed until the same user signs in. Offer “Remove from this device” separately.                    |
| Remove local copy                          | Check drafts, record edits, uploads and imports. Offer sync first, export or cancel if anything is unsaved remotely. Require explicit discard with counts to proceed. Never send remote deletes. |
| Changed server epoch or inconsistent owner | Stop transfers. Preserve the old profile for recovery or export. Restore into a new store. Never reset the cursor and replay old edits automatically.                                            |

If revocation fails offline, record sign-out intent durably and suppress silent
login from the old cookie. Retry revocation only for that session. Profile
separation protects normal app use. It gives no confidentiality against someone
with access to the browser's storage. Recommend removing local copies on
shared devices.

### Copy guest work deliberately

1. Show the destination account and a preview by logical item, dependencies,
   pending conflicts and bytes. Include EPUBs with annotations, cards with review
   events and articles with saved text. Permit selection. Wait for the relevant
   remote data before classifying duplicates.
2. Copy a fixed source snapshot after confirmation. Skip identical items. Keep
   both on conflicting content with new IDs and remapped references, or let the
   user skip. Never forward guest tombstones, pending batches, credentials or
   sync metadata. Flag previously copied items deleted at the destination.
3. Persist the source version, destination, ID map and completion status with
   the corresponding writes. Restart interrupted work idempotently. Stop on
   account change. Report copied, skipped and blocked items. Keep the guest
   original until the user explicitly removes it. Later changes stay independent.

### Upgrade existing devices

Fence old writers before migration. Require matching durable owner and stream
evidence to attach a legacy account store. Preserve ambiguous or unscoped data
in a separate recovery library. Never assign it to the next login. Require an
explicit ownership recovery decision before exposing or importing it. Copy
into a new profile, verify rows, pending versions and file references, then
switch the active pointer atomically. Retain the source through verification.
A crash, missing file or insufficient space must leave a resumable source.

## One durable edit order across tabs

- Serialize local mutations per profile. IndexedDB can serialize in
  read-write transactions. If coordination is unavailable, block a second
  writer and explain how to resume. Never wait for the network inside a write.
- Reserve the next clock value and unique mutation version from durable state.
  Commit the edit and outbox together. In the same transaction as a reply,
  compare the current durable pending version with the version sent. Preserve
  newer edits and rebase them for retry. A network lock alone leaves this race.
- Serialize account changes per app and origin. Increment the durable generation
  before detaching. Cancel old jobs and invalidate subscriptions. Verify the
  generation and owner on writes, network dispatch, reply application and
  view updates. A request already sent can still commit in its original scope.
- Use broadcasts only to wake peers. On resume, takeover or missed messages,
  check the active generation and reload committed changes before displaying
  cached content. Recheck shared auth on reconnect and focus across apps.
  Disconnected devices cannot observe remote revocation immediately.
- For removal, close all handles. If a frozen tab blocks deletion, show
  “Waiting for another tab to close” until deletion succeeds. Fence stale
  writers so they cannot recreate the removed profile.

## Storage and limits

The [account policy](../../../apps/sync-server/README.md#account-limits)
limits stored rows, D1 payload bytes and R2 bytes across all namespaces.
The server uses the authenticated account and committed storage deltas.
Pending file uploads reserve space. Retained data still counts. The owner
exemption is server-side. Guest data stays on the device.

Keep pending edits on HTTP 402. Pause automatic sync and allow a manual retry.
HTTP 429 is temporary. Respect the retry delay. Keep existing
[per-file caps](../../../apps/sync-server/src/files.ts) and
[record limits](../src/protocol.ts).

## Observability and release checks

Build on [sync states](SYNC_STATES.md) and [local history](SYNC_HISTORY.md).
Show local durability, account status and file progress separately. Offer a
previewable diagnostic export with app version, storage backend, queue sizes,
latency buckets, retries, lock waits, scope failures, quota results and
recovery counts. Omit record keys, content, URLs, filenames, cookies, tokens
and personal identifiers. Limit self-service usage to the authenticated
principal. Audit admin actions. Alert on counter drift and stalled queues.
For local storage exhaustion, keep the unsaved draft visible, offer export
and space recovery, then retry. Never confirm an edit before local commit.

1. **Before migration**, replay delayed replies, cookie changes during discovery,
   missed broadcasts, simultaneous writes, tab suspension, leader death and
   blocked deletion. Assert no stale view, wrong-account request or lost edit.
2. **Before enabling copy**, crash after each import step. Repeat the same
   import, change users midway and verify all references and pending versions
   after restart. Verify that skipping the offer leaves both libraries intact.
3. **Before enforcement**, race two namespaces for the last byte, lose an
   upload response, retry a duplicate batch, downgrade while offline and
   reconcile after deletion. Check counters against an independent full scan.
   Confirm that a blocked upload cannot prevent a remote restore or export.
