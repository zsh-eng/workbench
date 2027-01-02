# Hosted Damai Notes

This opt-in pilot reuses the Workbench browser session and Google OAuth callback.
It has its own encrypted append protocol. Each browser merges the note histories
locally. The shared record API, CLI credentials, inventory of namespaces and
Arctic extension do not grant access to Damai.

## Try locally

Use disposable accounts and a fresh test vault. The browser smoke test starts
its own local Worker, storage and web server on ephemeral loopback ports, then
removes that test state. Run from the Workbench root with the pinned Node,
Bun, installed workspaces and Playwright Chromium or WebKit.

```sh
bun run heavy bun run build:packages
bun run heavy bun apps/damai/scripts/hosted-smoke.ts
bun run heavy bun apps/damai/scripts/hosted-smoke.ts --webkit
bun run heavy bun run test:sync-server
```

For manual testing, run `bun run db:sync:local`, then `bun run dev:sync`.
In a second shell, run `bun run --cwd apps/damai dev`. Visit
[Damai](http://localhost:5277) and create an empty personal vault. In
**Sync and agents → Workbench**, use `http://localhost:8792`. Sign in on
the Workbench page. Local development offers email and password with a
local account. Choose a short vault name and generate a new key. Save that
key privately, check the connection and verify the account before confirming.
Use the same account, vault name and key in a separate browser profile with
an empty vault. Initial sync can send the whole selected vault including Trash.

Damai needs its key again after a reload. Google sign-in grants access to
the stored ciphertext. It cannot restore a lost key. Local browser data
remains readable on that profile. Store the key separately from backups.

## Protocol

Use a credentialed browser request from a configured Damai origin. The
Worker selects one SQLite-backed Durable Object for the authenticated
Workbench user ID and the vault name in `/api/damai/<vault>/`. The name
accepts 1–100 ASCII letters, digits, underscores or hyphens. It appears
in request URLs and is visible to the server. Avoid sensitive names.

- `GET hub` returns the authenticated user ID, a random vault epoch as
  `id`, the highest sequence as `head` and an optional encrypted key check.
  Pin the epoch in `X-Damai-Hub` on every subsequent HTTP request.
  A different account or epoch returns 409. Stop instead of reusing a cursor.
- `PUT key` accepts `{data}` once. Concurrent connections all receive
  the winning encrypted check. Verify it locally before publishing.
- `POST changes` accepts `{items:[{id,data}]}` and appends atomically.
  Persist a random envelope ID with its ciphertext before sending. Retries
  with identical bytes and ID are idempotent. Reusing an ID for other bytes
  rejects the entire batch. The acknowledgement includes the new head.
- `GET changes?after=N` returns `{items,cursor,more}` in sequence order.
  Fetch referenced blobs and merge a contiguous prefix before committing
  its cursor. The POST head and hints are never safe replacements for a pull.
- `PUT blob/<sha256>` and `GET blob/<sha256>` use the lowercase SHA-256 of
  encrypted bytes. Each R2 key lives under `damai/<object-id>/<epoch>/`.
  Upload chunks before appending their encrypted manifest.
- `GET events?epoch=<epoch>` upgrades to a read-only WebSocket using the
  same cookie and origin. A hibernating object sends only `{head}` on open
  and on new commits. The browser reconnects after 270 seconds. Delivery
  stops after five minutes or at session expiry, whichever is sooner.
  Revocation can leave an existing socket receiving sequence hints until
  then. Every HTTP request checks authentication separately. A foreground
  browser also reconciles every minute in case it missed a hint.

The key check accepts 4 KiB of JSON. A batch accepts 100 messages and 2 MiB
of JSON. Each base64 field is at most 256 KiB. Pulls are capped at 100 messages
or approximately 2 MiB. The client moves large payloads and attachments into
encrypted chunks. Each raw blob request accepts up to 32 MiB. Writes require
a known content length and no content encoding.

See the [browser implementation](../damai/src/vault/hosted.ts) and the
[Worker](src/damai.ts). The server can observe the account, vault name,
opaque IDs, encrypted sizes and timing. Encrypted records do not protect
against a compromised browser or untrusted application code. The service
can withhold or roll back history. Keep independent backups.

## Release boundary

The standard `release` build has no Damai binding. Local Wrangler configuration
binds a separate local object and accepts `http://localhost:5277`. For an
explicit hosted pilot, the optional `release-damai` mode adds the SQLite
object to the existing Worker and reuses its R2 bucket. A dry run from the
repository root can inspect the proposed resources without provisioning them.

```sh
bun run heavy sh -c 'cd apps/sync-server && ./node_modules/.bin/cf build --mode release-damai && ./node_modules/.bin/cf deploy --prebuilt --dry-run --no-provision --mode release-damai'
```

Before any approved release, configure the Workbench Google provider,
`DAMAI_ORIGINS` (comma-separated exact, trusted, same-site HTTPS origins)
and `DAMAI_USERS` (comma-separated authorized Workbench user IDs) privately.
Only the API origin handles login. Damai origins can access `/api/me`
and the Damai endpoints. Do not add them to the general app allowlist.
Without a matching user and origin the Worker refuses access.
If turning this on, preserve the object class and bindings on future releases.

This is a personal pilot. The append history and all R2 chunks, including
orphaned uploads, are retained indefinitely. They are outside the shared
record quotas, usage reports and garbage collector. New clients replay the
entire log. Plan retention, independent backup and restoration, usage limits
and account deletion before offering hosted storage more broadly.
