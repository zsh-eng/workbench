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
Data is stored locally in plaintext. The listener does not publish a service or
bind to a LAN address. Open Folder and hosted sync are independent of this hub.
The commands below operate on this one managed Notes hub. Finish syncing each
device first to include its pending edits. Journal has a separate backup.

## Portable backups

Choose an existing private parent directory outside the project. The archive
contains readable private data, including Trash and earlier versions. Use a
trusted location, and keep an independent protected copy.

```sh
bun run damai backup "$HOME/Notes-1.damai"
bun run damai verify-backup "$HOME/Notes-1.damai"
bun run damai restore-backup "$HOME/Notes-1.damai" --home "$HOME/Restored-Notes-1"
```

`backup` streams one SQLite snapshot while the hub can keep serving edits.
It writes a private temporary file, flushes and reads it back with the same
verifier used for restore, then publishes it under a new name. It refuses
to replace an existing file. The archive preserves stable entry IDs, stamps,
Markdown, Loro snapshots, paths, encoding, Trash, configuration and all hub
blobs, including unreferenced uploads. It excludes credentials, live cursors,
device-specific UI state and unsent drafts. The browser uses the same format
for archives up to 256 MiB, with its own settings and referenced attachments.

`restore-backup` requires a new directory. It validates the archive in
private staging, checks a reopened database, and publishes a checkpointed
database with fresh hub and actor IDs. A failed validation leaves the target
unpublished. Start this hub on another port and inspect it from a fresh vault.
Existing pairings and cursors cannot silently follow a restored hub.

The v1 format starts with the eight bytes `DAMAI\x00\x01\n`. Frames use a
four-byte big-endian length and exactly that many bytes. A UTF-8 JSON
header carries source UUID, settings revision and settings. A tag byte of
1 precedes a 32-byte SHA-256 and a raw asset frame (up to 128 MiB). A tag
of 2 precedes a UTF-8 JSON entry frame (up to 256 MiB). Assets come first.
A tag of 3 carries a browser recovery checkpoint after the entries. A hub
restored from a browser archive preserves these for subsequent backups.
They stay outside the live sync stream. The final 32 bytes contain the SHA-256 of all preceding bytes. This detects
accidental damage. Only restore from a trusted source.

## Markdown and Git mirrors

Use a new directory with a private parent. Keep it separate from your writable
vaults and the hub home. Each directory has one source hub and one fixed Git
choice. These examples create two separate mirrors.

```sh
bun run damai mirror "$HOME/Notes-Export"
bun run damai mirror "$HOME/Notes-History" --git --watch
```

The first pass writes live files and attachments. Later passes read only
changed hub entries, skip unchanged bytes and remove files that moved or went
to Trash. Empty folders may remain. A private `.damai/` receipt records the
source hub, cursor, IDs, paths, file identities and hashes. `--watch` polls
the SQLite head every 1.5 seconds, prints one JSON result per pass and stops
on an error. Stop it with Control-C. Neither command imports changes from
the destination. Use Open Folder for shared editing with other programs.

Each pass checks the paths it would change and stages new bytes before
replacing owned files. An unowned destination, a modified or missing file,
a duplicate path, a symlink or a hard link at an affected path stops the
pass. Other files are left alone. This is a dedicated output directory, not
a transaction across the entire filesystem. Never edit it while the exporter
runs. A crash may leave partial updates and a `.damai/busy` marker. Preserve
any external files and generate a fresh mirror in another directory if ownership
is uncertain. The hub and portable backup remain independent.

`--git` initializes a new local repository and commits only the verified
mirror tree on `main`. There are no pushes, remote setup or inherited
author details. Keep this dedicated repository free of hooks, filters and
other writers. An unexpected HEAD or staged changes stop the exporter.
Git history retains private content even after a later deletion. Markdown
and Git preserve visible files only. Use the portable archive for a
recoverable replica with editing history.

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

The static app needs no token. Create a random key once. The command prints
the hub ID and private filename, never the key. It refuses to overwrite a key.
Use `pair --token-file PATH` for a replacement, then restart with that path.

```sh
bun run damai pair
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

1. Use `bun run damai pair` once, then start a separate loopback listener.
   The default API-only client origin is `https://notes.damai.invalid` and
   the default token file is `$DAMAI_HOME/pair-token`. Supplying
   `--allow-origin` replaces the default list. Specify each trusted client.
   The ordinary local app can keep running on 4277.

   ```sh
   bun run damai serve --api-only --port 4279
   ```

2. A phone needs a trusted private HTTPS endpoint forwarding requests to
   that listener. Tailscale Serve on a private tailnet or Cloudflare Tunnel
   with Access can provide the route. Configure identity and network policy
   separately. Preserve the client Origin and Authorization headers. Use
   the loopback Host upstream, or add `--proxy-origin https://mac.example`
   to allow the exact public Host on this API-only listener. This option does
   not configure a proxy. The listener still binds only to 127.0.0.1 and
   requires the allowed origin and bearer key even for same-origin requests.
   It serves no static files or live selections. Never forward the regular
   browser listener. HTTP loopback is for local development and the simulator.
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

Portable restores always have a fresh identity. The following caveat applies
only when manually restoring a raw copy of the SQLite directory.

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
DAMAI_HUB_SEED=7 DAMAI_HUB_CASES=64 bun apps/damai/tests/hub-portable-fixture.ts
bun apps/damai/scripts/hub-bench.ts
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

The portable fixture exercises 32 steps per seed, including restarts,
rename, trash, restore, edit and replay. It also checks truncated and mutated
archives, Git staging conflicts, unowned files and browser interoperability.
The benchmark prints individual samples and medians for a synthetic
1,000-note vault with a 4 MiB attachment. Set `DAMAI_BENCH_NOTES` to change
the count. Neither command opens a real vault.

On macOS arm64 with Bun 1.3.5, alternating the old per-frame reads and
writes with a 128 KiB buffer on 1,000 synthetic 1.7 KB notes and a 4 MiB
attachment reduced median backup plus verification from 74.76 to 43.76 ms.
The measurements used 14 pairs after two warmups with concurrent machine
load. Both versions produced byte-identical archives. The buffer leaves
large asset payloads separate.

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
