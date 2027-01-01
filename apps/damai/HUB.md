# Damai on one computer

The optional hub lets a browser and local agents edit the same library. It stores
entries, editing histories, attachments and settings in a private SQLite database.
The browser keeps its own working copy in IndexedDB and can edit offline. Connecting
a browser can upload its existing library, including Trash. Choose the intended
library and hub before connecting.

## Start a private hub

Run from the Workbench root. Use a new, dedicated directory outside the app build
and outside any folder you plan to import. The hub creates it with mode `0700`.
It checks permissions on existing directories and files without changing them.

```sh
export DAMAI_HOME="$HOME/.local/share/damai/example"
bun run heavy bun run build:damai
bun run damai serve --port 4277
```

Open [the local app](http://127.0.0.1:4277/) and connect it to the hub.
Keep using the same browser profile, host and port. Switching from `127.0.0.1`
to `localhost` opens a different browser store. Stop the server with Control-C.
The CLI also works with the server stopped. Pass `--home DIR` to override
`DAMAI_HOME` for one command. There is no default directory.

The listener binds only to IPv4 loopback. It serves the app build and its API.
The browser request checks protect against unrelated web pages. Other processes
on this computer can imitate those headers. Use this on a trusted machine.
Data is stored locally in plaintext. The hub does not publish a service, expose
a LAN address, monitor a folder or mirror a remote account.

## Agent commands

Every command emits JSON. Errors go to stderr with a nonzero exit code.
Prefer `--stdin` for private text because command arguments can appear in logs.
The CLI uses vault-relative paths or stable file IDs. An ambiguous path requires
an ID. Use the exact `revision` returned by the preceding read or successful edit.

```sh
bun run damai list
bun run damai list --all
printf '%s\n' '# Sample' 'One line.' | bun run damai new Notes/Sample.md --stdin
bun run damai read Notes/Sample.md
bun run damai search 'path:Notes "one line" -tag:archive'
bun run damai search Sample --open --limit 10
bun run damai links Notes/Sample.md
```

Each edit below assumes the caller has read the current `id` and `revision`.
Update the revision after each write. A conflict returns status `409`. Read
again, inspect intervening edits and decide how to reconcile them.

```sh
bun run damai patch "$id" --if-revision "$revision" --find 'One line.' --replace 'First line.'
printf '%s\n' 'Another line.' | bun run damai append "$id" --if-revision "$revision" --stdin
bun run damai rename "$id" Notes/Renamed.md --if-revision "$revision"
bun run damai trash "$id" --if-revision "$revision"
bun run damai restore "$id" --if-revision "$revision"
```

A literal patch must match exactly once. `patch --stdin` replaces the full text.
`append` adds precisely the supplied text. Both also accept `--text`, and may use
`--expected-digest` to check the SHA-256 of the current UTF-8 note text instead.
The revision checks path, content and deletion together. Rename, trash and restore
require it. Trash retains the item. There is no permanent-delete command.

## Live selections

An agent can point to the passage it is reading. Run these commands with
the same `DAMAI_HOME` and port as the hub. This example selects the first
eight UTF-16 code units of the sample note. Positions start at zero, the
end is exclusive, and neither endpoint can split a surrogate pair. Omit
`--head` for a single caret.

```sh
bun run damai cursor "$id" --agent Rowan --port 4277 --if-revision "$revision" --anchor 0 --head 8
```

Reuse the returned `session` UUID for a moving cursor. Passing the name and
session to `patch` or `append` shows the edit in each open view of the note.
Names are display labels supplied by the caller. Choose one suitable for
everyone connected to this hub.

```sh
bun run damai patch "$id" --agent Rowan --session "$session" --port 4277 --if-revision "$revision" --find 'One line.' --replace 'First line.'
```

A pointer lasts up to 20 seconds. A reported edit lasts six. The hub holds
up to 32 sessions in memory. The CLI uses a socket inside the private home
directory. Inspect `presence` and, when present, `presenceHint` in the
`serve` output. If that socket is unavailable, `cursor` fails and a successful
edit still returns its revision with `presence: "unavailable"`. Always check
the revision before retrying an edit.

The browser waits for the indicated Loro version, resolves each end to its
character ID in a worker and maps it through any local typing. Pointer
reports carry the file and session IDs, label, sequence, expiry and Loro
positions. They stay out of the change journal, undo history and backups.
When the page goes into the background, it stops requesting positions.

## Settings

`bun run damai config read` returns `{version:1,revision,settings}`. Only publish
changes when requested. `config set` replaces the whole settings object. Preserve
the other keys that should survive. For example, with a new hub at revision zero,

```sh
printf '%s' '{"theme":"light","fontSize":16,"vim":false}' | bun run damai config set --if-revision 0 --stdin
```

The shared [settings validator](src/vault/settings.ts) accepts declarative
appearance, editing and keymap preferences. No shell commands, paths or
credentials belong in settings. A client chooses when to apply them.

## Pair a second local origin

The static app needs no token. To authorize a second browser origin on this
computer, create a private random token file outside the build. The following
command refuses to replace an existing file. Run it after the first startup
has created the private directory.

```sh
bun -e 'import {randomBytes} from "node:crypto"; import {writeFileSync} from "node:fs"; writeFileSync(process.env.DAMAI_HOME + "/pair-token", randomBytes(32).toString("hex"), {flag:"wx",mode:0o600})'
bun run damai serve --port 4277 --allow-origin http://127.0.0.1:5277 --token-file "$DAMAI_HOME/pair-token"
```

Restart the listener with the flags above. Give the paired client the token
privately. Never put it in a URL. Repeat `--allow-origin` for each trusted exact
origin. HTTPS and loopback HTTP are accepted. No wildcard, path or trailing
slash is allowed. Browser local-network restrictions still apply. Restart
without both flags to disable pairing. A paired client has full hub access.

## Pair native Notes

The iPhone and iPad client performs one sync per request. It never picks up
a previous web connection automatically. Fieldwork stays local. Journal has
[its own pairing and backup](JOURNAL.md). The Notes hub can read the whole
paired vault including Trash, previous versions and attachments.

1. Use the private token file described above and start the hub with
   `--allow-origin https://notes.damai.invalid --token-file "$DAMAI_HOME/pair-token"`.
   The allowlisted value identifies the native client. It is not the server address.
2. The hub only listens on loopback. On a phone you need a trusted private
   HTTPS endpoint forwarding `/api/` to that listener. Keep the upstream
   loopback Host header, require the native Origin and bearer token, and
   reject unauthenticated requests before forwarding. Do not expose the
   loopback server's same-origin browser route. HTTP loopback is for local
   development, including the simulator.
3. Open a personal vault, choose **Sync Notes…**, enter the HTTPS origin
   and key, then choose **Review connection…**. Verify the address and hub
   ID before confirming. To mirror an existing hub, start with an empty
   personal vault. Independently imported files have different identities.
   Matching paths alone never authorize an overwrite.
4. Subsequent passes use **Sync now**. The key stays in memory while the
   panel is open. The vault pins the origin and hub ID. A different hub
   requires a separate vault. A cancelled sync may have committed some
   changes. Repeating it safely replays any partial page.

Each file stores an acknowledgement for the current pairing generation
alongside its local text and Loro snapshot. An edit clears that receipt
atomically. A delayed upload response cannot clear a newer revision.
Incoming files are checked against their length and SHA-256 before
publishing the note. A pull cursor advances only after the page is durable.

After restoring an older hub backup, make an independent copy first. The
server rejects a cursor ahead of its highest sequence. A restored database
with the same identity can eventually pass the old sequence undetected.
Enter your key and choose **Sync options → Rescan vault…** to reconcile
from the beginning and offer all local revisions to that hub again.
This merges both histories and can reintroduce newer edits into a restored
hub.

## HTTP contract

Use `X-Damai: 1` with the browser's `Sec-Fetch-Site: same-origin` for local
requests. A paired origin instead sends `Authorization: Bearer TOKEN`. The
hub answers CORS preflight only for explicitly enabled origins. Read
`GET /api/hub` first and pin the returned `id` in `X-Damai-Hub` on every
subsequent request. Missing or mismatched pins return `409`. Do not transfer
a cursor or pending writes to a replacement hub automatically.

| Method and path                      | Behavior                                                                                                                                                                               |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET /api/changes?after=N`           | Returns `{items,cursor,more}` in sequence order. Start at zero. Commit items locally before advancing. A page contains up to 100 entries or about 2 MiB, with one larger item allowed. |
| `GET /api/presence?after=VERSION`    | Optional when changes advertise `X-Damai-Presence: 1`. Omit `after` for the current snapshot, then pass its version UUID to wait up to 15 seconds for a change.                        |
| `POST /api/changes`                  | Send `{items}` with up to 256 distinct IDs and 32 MiB of JSON. All entries commit together. After `{ok:true}`, pull again to learn the merged revisions.                               |
| `PUT /api/blob/DIGEST`               | Upload raw bytes first. The hub verifies lowercase SHA-256 and allows up to 128 MiB per object.                                                                                        |
| `GET /api/blob/DIGEST`               | Returns verified bytes. No path-based file access.                                                                                                                                     |
| `GET /api/config`, `PUT /api/config` | Read or replace a version-1 settings envelope using the current revision. Maximum request size is 64 KiB.                                                                              |

Changes contain the latest state per ID. A newer update moves to a later
sequence, and a repeated unchanged upload leaves the sequence alone. The hub
retains assets, including unreferenced uploads. Stop writers and copy the
entire private directory to preserve SQLite and its journal files. Protect
that copy like the original and keep independent exports of important notes.

## Replay a collaboration failure

Run from the repository root with the pinned Node version. A failing test
prints its seed. Specify that seed to run the same schedule again.

```sh
DAMAI_NATIVE_SEED=13 bun run heavy bun run test:damai tests/native-dst.test.ts
DAMAI_NATIVE_EDITS_SEED=72611 bun run heavy bun run test:damai tests/native-edits.test.ts
DAMAI_MODEL_SEED=45 bun run heavy bun run test:damai tests/reconcile-model.test.ts
DAMAI_RECONCILE_SEED=9101 bun run heavy bun run test:damai tests/reconcile-dst.test.ts
DAMAI_AGENT_SEED=7304 bun run heavy bun run test:damai tests/agent-convergence.test.ts
DAMAI_OVERLAP_SEED=1431 bun run heavy bun run test:damai tests/overlap-dst.test.ts
DAMAI_PRESENCE_SEED=5209 bun run heavy bun run test:damai tests/presence-dst.test.ts
DAMAI_TRANSPORT_SEED=263 bun run heavy bun run test:damai tests/transport-dst.test.ts
DAMAI_JOURNAL_SEED=1330 bun run heavy bun run test:damai tests/journal-dst.test.ts
```

After an [iOS build](native/README.md#build-locally), use the same
output directory to run the Swift tests, including the seeded Unicode
merge check and a temporary CLI hub with fault injection.

```sh
DAMAI_NOTE_SYNC_SEED=1471 DAMAI_NOTE_SYNC_CASES=100 bun run heavy sh apps/damai/native/tests/notes.sh "$out"
```

For a wider sweep, run the suites in sequence.

```sh
DAMAI_NATIVE_CASES=200 DAMAI_NATIVE_EDITS_CASES=64 \
DAMAI_AGENT_CASES=128 DAMAI_OVERLAP_CASES=128 DAMAI_PRESENCE_CASES=128 \
DAMAI_JOURNAL_CASES=1400 DAMAI_TRANSPORT_CASES=300 DAMAI_RECONCILE_CASES=64 \
bun run heavy bun run test:damai --maxWorkers=1 tests/transport-dst.test.ts \
  tests/agent-convergence.test.ts tests/overlap-dst.test.ts tests/reconcile-dst.test.ts \
  tests/presence-dst.test.ts tests/journal-dst.test.ts tests/journal-failure.test.ts \
  tests/native-dst.test.ts tests/native-edits.test.ts
```

- [iPhone edits](tests/native-edits.test.ts) compare Unicode text and
  caret boundaries with a separate character model. [Delivery tests](tests/native-dst.test.ts)
  replace or move identical lines while a phone is typing. The live
  editor and a disconnected Loro replica must agree after a skipped
  update, a checkpoint or a restart. [Browser tests](e2e/native-writing.spec.ts)
  drop and replay acknowledgements and fail the final database write.
- [Whole-note edits](tests/reconcile-dst.test.ts) add or remove a large
  passage around retained Unicode text. Both delivery orders must keep
  the original character IDs, an offline edit and a saved cursor. The
  [independent model](tests/reconcile-model.test.ts) checks the number of
  retained characters against a dense table. Use `DAMAI_MODEL_CASES=20000`
  for a longer run.
- [Disjoint changes](tests/agent-convergence.test.ts) check cursor identity
  and text against a separate model. One case also runs the CLI, socket,
  SQLite and HTTP merge.
- [Overlapping changes](tests/overlap-dst.test.ts) compare surviving Loro
  character IDs and cursor positions across delivery orders. Either order of
  concurrent inserts at one gap is acceptable if all replicas agree.
- [Presence](tests/presence-dst.test.ts) schedules expiry, worker replies,
  retries and reconnects with simulated time and transport.
- [Transport](tests/transport-dst.test.ts) interrupts each leg of sync against
  two temporary SQLite hubs, including a committed write with a lost reply.
  It reopens the local vault, syncs again and checks text, attachment bytes
  and queue state against a fresh client.
- [Journal recovery](tests/journal-dst.test.ts) interrupts real checkpoints
  using an in-memory IndexedDB and simulated locks. The
  [browser tests](e2e/departure.spec.ts) also inject lost transactions during
  navigation. Neither simulates power loss at the filesystem level.

## Verify locally

The browser smoke test starts two disposable loopback origins, exercises
same-origin and paired access, then merges offline edits from separate
IndexedDB replicas in Chromium and WebKit. It transfers a synthetic attachment
and checks both outboxes. It uses temporary persistent browser profiles and
warms the Loro module explicitly. The installed app's service-worker cache
needs its own offline test.

```sh
bun run heavy bun apps/damai/scripts/hub-smoke.ts
```

To check a folder round trip, use an isolated, stable copy containing only
the files intended for import. Set `DAMAI_VERIFY_FOLDER` to that copy.
Optionally set `DAMAI_VERIFY_MANIFEST` to an existing JSON array of
`[relativePath, byteLength, modifiedTime, lowercaseSha256]` rows. Without
it the checker computes reference hashes directly from the copy. Use the
pinned Node release.

```sh
bun run heavy node apps/damai/scripts/verify-vault.ts
```

The checker uses an offline Chromium context and an in-memory app build.
It imports through a browser directory picker, reloads IndexedDB, checks
links and search, and verifies the ZIP against every expected path, size
and SHA-256. It reports aggregate JSON and exits unsuccessfully on any
file mismatch. It never starts a file server or saves the archive. It can
still use substantial temporary browser storage while running.
