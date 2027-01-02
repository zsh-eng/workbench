# Shared sync service

Reader, Spaced and Arctic use one production Better Auth server, D1 database,
and R2 bucket at `https://api.zsheng.app`. The production cutover completed on
4 October 2026; see [migration evidence](MIGRATION.md). Arctic's library syncs
in `arctic` (records only). Its article text copies, written by Arctic for the
web, use `arctic-content`: HTML files without scripts, at most 2 MiB each.
Highlights and notes (`arctic-annotations`) and reading sessions
(`arctic-reading`) sync records only, in the phone's own formats; the owner
approved them on 21 October 2026, the web app first.

[Hosted Damai Notes](DAMAI.md) uses Workbench login with an opt-in,
per-vault encrypted stream outside the shared record protocol.

## Local development

From the workspace root:

```sh
bun install --frozen-lockfile
bun run dev:shared
```

This builds shared packages, applies local migrations, and starts:

| Service               | URL                   |
| --------------------- | --------------------- |
| Reader                | http://localhost:5175 |
| Spaced                | http://localhost:5180 |
| Arctic Browser        | http://localhost:5186 |
| Papers                | http://localhost:5291 |
| Auth, sync, and files | http://localhost:8792 |

Use `localhost` for all services. Create a local account in Spaced or at
`http://localhost:8792/login?returnTo=http://localhost:5175`, then open the other
app in the same browser. In production, each app's Google button goes straight to
Google and returns through the shared callback without an intermediate login page.
Local registration does not send an email code. The frontends
send authenticated requests to the shared API host using its session cookie.

D1 and R2 persist under this app's `.wrangler/`. Each frontend uses separate
shared-profile browser storage whose name includes the API origin. Existing
browser libraries and production data are not imported or deleted. Import an
EPUB or create cards to try this profile.

## Data contract

[Papers](../papers/README.md) has a local integration on the same stack.
`bun run dev:papers:shared` starts just Papers on 5291 and the API on 8896.
Papers has no production origin configured. It uses the browser session.
The existing `wb` CLI scopes and namespace discovery exclude Papers.

Requests use `/api/apps/<namespace>` for `reader`, `papers`, `spaced`, `arctic`,
`arctic-content`, `arctic-annotations` or `arctic-reading`. The server authenticates
the user and validates the namespace. Record uniqueness, pull cursors, winner
lookups, files, and device records all use the user and namespace. Both apps can
use the same record key or file ID without changing each other's data.

Sync v3 binds local state to the server origin, user ID, namespace, and stream
epoch. Each request sends its expected scope. A changed account or epoch stops
sync and preserves local data. After a server reset, use a fresh browser profile
or an explicit export/import migration. Do not reuse an old cursor.

Browser clients can open `/api/apps/<namespace>/events?epoch=…&device=…`
with a trusted origin and a session cookie. The epoch must match the
authenticated stream. A `sync` message requests a normal HTTP pass.
The CLI uses `/api/events` with a bearer credential.
See [connection management](../../packages/local-sync/docs/ENGINE.md#connection-plan).

Files use scoped R2 paths and verified `xxh64:` IDs. Upload limits are 100 MiB for
Reader and Papers and 2 MiB for Spaced and Arctic article text. Delete hides the file
immediately. [Scheduled cleanup](#scheduled-file-cleanup) can reclaim its
bytes and catalogue row later. Native Arctic media stays on the device.

`POST /api/apps/<namespace>/files/batch` sends up to 32 of a namespace's files
in one streamed answer for `papers`, `spaced` and `arctic-content`
([format](../../packages/file-batch/README.md),
[measurements](../../docs/FILE_BATCH.md)). It authenticates once, reads the
rows with one D1 query and at most six R2 objects at a time, and stops at
1 MiB of file bytes; the client asks again for the rest. `GET
/files/<id>` stays for older clients.

Spaced's existing explicit sign-out action clears that browser's Spaced data.
Other tabs lose server access after the shared session is revoked. An account
change during sync fails the scope check instead of adopting the old library.

## Sync usage

`GET /api/usage?days=30` returns the signed-in account's current `storage`,
per-namespace storage and `daily` activity, and `measuredAt` in Unix milliseconds.
Use a browser session. The window includes today and accepts 1 through 90 UTC
days. Inactive days and unused namespaces are omitted. A shorter window never
changes current storage. The endpoint reads only this user's aggregate rows.

| Field | What counts |
| --- | --- |
| `liveRows`, `recordBytes` | One current live record per scoped key and the UTF-8 bytes of its key and value |
| `liveFiles`, `fileBytes` | Active catalogue entries and their bytes, once per scoped file ID |
| `tombstones`, `retainedBytes` | Deleted record count and estimated bytes of deleted files in the catalogue |
| `rowsWritten`, `bytesWritten` | Accepted record versions including deletes, with their key and value bytes |
| `uploads`, `uploadedBytes`, `fileDeletes` | Committed file uploads including repeated PUTs, their input bytes and successful deletes |

The live totals exclude some retained data that counts toward an account
limit. Daily activity measures writes. An edit can write 1 KiB and shrink
storage by 2 KiB. A lost push response followed by a retry counts once.
R2 writes precede the catalogue transaction. Missing objects and orphaned
uploads require a separate bucket audit. These counters exclude protocol
overhead, download traffic, indexes and internal writes.

[Record accounting](src/usage.ts) joins the batch's unique keys to the old
winners by index. It uses the same version comparison as the upsert. A
[D1 batch](https://developers.cloudflare.com/d1/worker-api/d1-database/#batch)
commits the signed storage deltas and activity with the data. There is at
most one aggregate write per push, in the existing round trip. Uploads
reserve space before the R2 write and commit the catalogue and usage together. Keep every daily delta when calculating current storage.
Do not expire old buckets without first folding them into the opening balance.

The [local D1 fixture](test/usage.test.ts) traces just the push batch. For
500 new 1 KiB values with limits enabled on an empty account, the meter
read 503 rows and wrote one. On replay it read 1,001 and wrote none. The upsert returned 8,891 JSON bytes of keys.
The lookup returned 615,391 bytes of full rows. Previously both returned
full rows for a complete win. Check physical costs separately with
[D1 metadata](https://developers.cloudflare.com/d1/worker-api/return-object/).
The trace excludes authentication and device updates.

### Production usage report

Run `bun run --cwd apps/sync-server usage` from the workspace root with
Wrangler signed in. This [read-only report](scripts/usage.ts) queries the
production rollup and Cloudflare Analytics. It needs no Worker credentials
or extra writes. Only aggregate counts and sizes leave the service.

- `namespaces` gives current logical storage and today's activity in UTC
  across users. The first partial day started 2026-12-25 at 11:06 UTC.
- `d1DatabaseBytes` is the physical database size. The seven UTC days in
  `cloudflare.d1` include the current partial day. They cover the entire
  database, including auth, indexes, migrations and administrative queries.
  Query response bytes measure D1 output to callers, not traffic to devices.
- `cloudflare.r2` gives the latest bucket sample. Compare payload bytes to
  live plus retained catalogue bytes. Metadata is separate. Check the sample
  time before investigating differences. The
  [R2 bandwidth dataset](https://developers.cloudflare.com/r2/platform/metrics-analytics/)
  excludes transfers below 100 KiB. Empty days do not prove zero traffic.

Keep physical measurements out of per-user limits. They include shared
operations and can arrive later than the per-namespace counters.

### Account limits

[Migration 0006](migrations/0006_account_limits.sql) starts with enforcement
off. One policy covers all apps together. It exempts one authenticated user
ID from these limits and still measures that account. Existing per-file and
protocol limits apply to everyone.

| Initial limit per account | What counts |
| --- | --- |
| 50,000 stored rows | Record keys including tombstones, file catalogue entries including deletions, and pending uploads |
| 64 MiB D1 payload | UTF-8 keys and values including tombstones. This excludes metadata, indexes and database overhead |
| 256 MiB R2 payload | Live, retained and reserved file bytes |

D1 checks growth in the same transaction as the push or upload reservation.
It sums the account's daily deltas and pending uploads. A rejected batch
returns HTTP 402 with `quota_exceeded` and a dimension. No part commits.
Reads and writes that do not increase an over-limit dimension can continue.
Deleting a record leaves a tombstone and deleting a file retains the object.
A delete that needs a new key or more bytes can still exceed a limit.

An interrupted upload holds its row and bytes until retry or cleanup.
Retry the same ID. HTTP 503 with `Retry-After` means collection won the
race. Retry after that interval to get a new reservation.

With enforcement on, the service also bounds device records at 128 per
account and applies a [write rate limit](https://developers.cloudflare.com/workers/runtime-apis/bindings/rate-limit/)
of 120 requests per minute per account per Cloudflare location. HTTP 429
includes `Retry-After`. The rate limit is approximate. Multiple accounts
have independent budgets.

### Scheduled file cleanup

The [Cloudflare Cron Trigger](cloudflare.config.ts) runs
[cleanup](src/cleanup.ts) daily at 03:17 UTC. There is no HTTP cleanup route.
[Migration 0007](migrations/0007_file_cleanup.sql) starts in `audit` mode.
Read the aggregate counts in the Worker log under `sync file cleanup`.
Audit advances only the bucket cursor. It never marks or deletes files.
Use `off` to pause new runs. Closed migration mode skips the job.

| Candidates | Default grace period | Maximum per run |
| --- | --- | --- |
| Deleted catalogue entries | 30 days from server deletion | 200 |
| Unfinished uploads, including missing objects | 7 days from reservation | 200 |
| Untracked objects | 7 days after first observing that version without a reference in delete mode | 32 deletions |

The sweep visits up to four pages of 500 keys in `users/` per run, then
resumes at the saved cursor. Only known file paths qualify. It checks D1
again and verifies the R2 version before deleting a suspected orphan.
A new version restarts grace. Relinking a file clears the orphan mark.

For tracked files, D1 marks the exact generation first. Quota stays charged
until R2 deletion succeeds and the D1 row is removed. Failures retry at the
next run. A new reservation gets a fresh physical key, so a delayed delete
cannot affect it. File IDs stay stable. Investigate rows with `purging=-1`
before repairing inconsistent paths. Sync record tombstones remain in D1
so offline clients still receive deletions and stale pushes cannot revive them.

1. Apply 0007 after 0006 and deploy the generation-aware Worker in audit
   mode. Check existing balances, the cron schedule and any unexpected
   candidates. Wait for older writers to drain.
2. After retention approval, set `deleted_days`, `abandoned_days` and
   `mode='delete'` on the singleton `sync_cleanup` row. This permanently
   deletes eligible files for all accounts, including the quota-exempt owner.
3. Before importing, restoring or rolling back, finish any `purging=1`
   rows, set `mode='off'` and drain in-flight jobs. Verify no marks remain
   in progress. Keep generation-aware writers. Pre-0007 writers can upload
   to a different key from the catalogue. Reconcile balances and restart
   in audit mode after a restore.

### Rollout and reconciliation

1. Apply [0005](migrations/0005_usage.sql) then 0006 and 0007 before the new
   Worker. Rebuild pending import plans with the latest schema.
   The second migration preserves daily history. The first day is partial.
2. Deploy the Worker with the rate binding. Let older writers drain. Check
   `SELECT count(*) FROM sync_usage_drift` after deployment, imports and
   restores. Investigate differences. On 0006 the
   [repair statement](scripts/reconcile-usage.sql) replaces only incorrect
   opening balances. Repeat the check until it returns zero.
3. Confirm clients handle 402. Set `sync_policy.owner_id` to the single
   verified owner's immutable user ID. Check the three limits. Enable only
   after confirmation. Verify one row changed and the owner is absent from
   `sync_capacity`.

```sql
UPDATE sync_policy SET enabled=1
WHERE singleton=1 AND EXISTS (
  SELECT 1 FROM user WHERE id=sync_policy.owner_id AND email_verified=1
) AND NOT EXISTS (SELECT 1 FROM sync_usage_drift);
```

Before rolling back to an older Worker, run
`UPDATE sync_policy SET enabled=0 WHERE singleton=1`. Keep the tables and
reconcile before enabling limits again.

## Checks and deployment

```sh
bun run test:sync-server
bun run test:shared:e2e
bun run build:sync-server
```

Service tests exercise real Better Auth, D1, and R2 with namespace, user, file,
epoch, CORS, and logout checks. One test signs up; the others sign in an
account with a migrated PBKDF2 password (`test/accounts.ts`), because a
sign-up's scrypt hash takes seconds in workerd. The browser test uses both real app adapters and a fresh browser context to
check shared sign-in, separate restore, EPUB/image downloads, an offline Spaced
edit followed by sync, and repeated file deletion.

`wrangler.jsonc` contains local resource IDs and a development secret. Production
uses `cloudflare.config.ts` and secrets stored on the Worker. The build selects the
explicit `release` mode, packages the Worker and runs a dry run with resource
provisioning disabled. D1 migrations remain separate. Deploy with
`bun run deploy:sync` from the workspace root. Deploy the Reader and Spaced
frontends separately with their owning app commands.

The production defaults in both clients select the shared API. An explicit empty
Legacy app Worker sync, file, auth, and Arctic routes have been retired;
Reader and Spaced Workers serve static assets only. The
[migration guide](MIGRATION.md) records the 4 October 2026 cutover backups and
verification.

### Download timing lab

`wrangler.lab.jsonc` runs this Worker with production's storage delays
(`scripts/file-batch-lab/worker.ts`), for timing bulk downloads in the real
apps. `scripts/file-batch-lab/bench.ts` seeds local accounts and times
Arctic's and Spaced's "download everything" in Chromium with a colo's round
trip and bandwidth. [Bulk file downloads](../../docs/FILE_BATCH.md) has the
commands and results. It never runs against a remote API.

## Arctic native sign-in (local implementation)

`/api/arctic/auth/start`, `/finish`, and `/exchange` implement the native PKCE
handoff in `src/native-auth-routes.ts` using the shared
`__Secure-workbench.session_token` cookie. Google returns to `/api/auth/callback/google`, then the native
flow returns a 60-second, one-use code to `articles://auth/callback`.

Migration `0003_native_auth.sql` adds only flow/code tables and expiry indexes.
It does not change accounts, existing streams, or existing records. Apply it
before deploying these routes. No remote migration or deployment was performed
for this implementation. The device trial is documented in
[Arctic sync design](../arctic/SYNC_DESIGN.md#device-checklist).

`test/native-auth.test.ts` runs real Better Auth and D1 locally. It checks the
Google authorization URL, browser-bound finish, wrong verifier, one-use exchange,
expiry, revocation, session renewal, scoped push/pull, and disabled media routes.
Google's external login UI and native device handoff still require a device test.

## Link previews for Arctic for the web

`POST /api/arctic/preview` with `{"url": "<link>"}` answers a page's title,
description (`subtitle`), `imageURL` and `faviconURL`, any of which may be
missing (`src/preview.ts`, with `readPreview` from `packages/arctic-links`). It
fetches the page as `ARCTIC_USER_AGENT`, and a bot check or X's sign-in page
gives no fields.
Arctic for the web cannot fetch another site, so it asks here after it saves a
link, and writes the fields into its own `article/<id>` record. Nothing is
stored here.

- A signed-in browser session only. A wb credential gets 403; no session, 401.
  The body is at most 4 KiB, and the link must be a canonical web address.
- 60 previews a minute for each account, counted in `cli_rate_limits` (rows
  keyed by a hash of `preview:<user>:<minute>`, which expire after two
  minutes). The 61st answers 429.
- Only public pages. The link and every redirect must be http or https
  without credentials, and every IPv4 and IPv6 address of the host, from
  Cloudflare's DNS over HTTPS (`cloudflare-dns.com`), must be public: no
  private, shared, loopback, link-local, multicast or reserved IPv4, and only
  global unicast IPv6. Each hop is checked again. A Worker cannot pin its
  connection to the checked address; Cloudflare does not route a Worker's
  requests to private networks, which covers a name that changes between the
  check and the fetch.
- At most 5 redirects, 8 seconds in all, and 1 MiB of a page whose type is
  HTML (or none), read up to `</head>`. A page that is not HTML, or answers
  other than 2xx, gets 422; one that takes too long, 504.
- Local development (`LOCAL_DEVELOPMENT=true`) fetches only `localhost` and
  `*.localhost` pages and refuses the rest (403), so a local stack and its
  tests never reach the internet. `test/preview.test.ts` replaces the network
  with fixtures for the production checks.

`POST /api/arctic/page` with the same body answers the whole page,
`{"url": "<address after redirects>", "html": "<page>"}`, so Arctic for the
web can extract and save an article's text (`src/fetch-text.ts` there). It
follows the rules above but reads the whole body: a page over 4 MiB (by its
`Content-Length` or as it streams) gets 422 rather than a cut page. It has its
own limit, 30 pages a minute for each account (`page:<user>:<minute>`).

## Backup CLI

[Workbench Backup](../sync-backup/README.md) signs in through `/device` and
`/api/cli/{device,approve,token,revoke}`. Migration `0004_cli_auth.sql` adds
short-lived device grants, hashed 90-day credentials, and rate limits.
CLI credentials resolve the authenticated user and are restricted to Reader and
Spaced state/pull/file reads, state/pull reads of the four Arctic namespaces, `arctic-content` file
reads (the `arctic` namespace has no file API), batch file reads in `spaced`
and `arctic-content` (`POST …/files/batch`, a read),
plus `/api/me` and `/api/namespaces`. Their write permissions follow `cliWritePath`.

- **Reader history** uses `PUT /api/apps/reader/files/history` with the current
  scope, a fixed Reader history media type and a 32 MiB limit. The file usage
  and catalogue writes share an atomic create-only guard. Existing credentials
  may seed an empty account, but cannot replace or delete the file. Clients
  validate the domain schema. `GET /api/apps/reader/files?history=1` returns
  only the active history entry. The normal catalogue still includes it for
  backup.
- **Spaced card changes and images** are limited by `src/cli-spaced.ts`.

- **Arctic article text**: `arctic-content` pushes and file uploads, which the
  server checks as it checks the web app's copies. The owner approved this on
  20 October 2026 for `apps/arctic/Browser/scripts/upload.ts`.
- **Arctic links**: pushes to `arctic` for `wb arctic save`. Before the sync
  route, `src/cli-links.ts` reads the push (at most 1 MiB) and the stored
  records of the same articles, and refuses it unless every change is one of
  two shapes (`linkChangesProblem` in `packages/arctic-links`). A new link is
  the three records that Arctic for the web writes, byte for byte, for a
  canonical URL whose SHA-256 is the key's id, when the article is not in
  the library. A restore is only the `library/` record of an unsaved article,
  equal to the stored value with `saved`, `archived` and `savedAt` changed.
  A preview (for `wb arctic save` and `wb arctic backfill-previews`) is only
  the `article/` record of an article in the library, equal to the stored
  value with `imageURL`, `faviconURL` or `subtitle` set where it has none
  (absent, null or blank): an image or icon as a canonical http or https URL
  of at most 2,048 characters, a description as one line of at most 500
  characters. Every other field, and every field the phone set, keeps its
  stored value. The version counter stays under 1,000,000. A refusal is 403,
  and nothing is stored.

CLI credentials cannot directly write Reader records or Spaced review logs, delete files, or inspect browser sessions. In `arctic` they
change an existing record only to save a link (a restore, or a new link over
the records of an article that is not in the library: its `article/` or
`library/` record is missing or removed, as the web and the phone do) or to
fill an empty preview field. Permissions follow the route, not the
credential: existing credentials gain link saves and previews when this
server is deployed, without a migration or a new sign-in. The browser approval requires
an authenticated session, same-origin POST, and an explicit code confirmation.
No Google credentials or browser cookies are transferred to the CLI.

The CLI addition was deployed on 4 October 2026 without the pending Arctic native
migration/runtime changes. See [validation and timings](../sync-backup/BENCHMARKS.md).
