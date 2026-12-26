# Workbench Backup CLI

A local mirror of Reader, Spaced and Arctic, with commands that write Spaced
cards and decks, save links to Arctic (`wb arctic save`) and fill their previews
(`wb arctic backfill-previews`). Uses Bun's native SQLite, HTTP,
crypto and xxHash. Its runtime packages are the workspace `@zsh-eng/local-sync`
(including its protocol validator) and `@workbench/arctic-links` (Arctic's link
records). `wb arctic` loads Arctic's extractor from `apps/arctic/Browser` only
when it reads a page. No ORM or new UI.

From the workspace root:

```sh
bun run wb auth login
bun run wb sync
bun run wb tree
bun run wb status
bun run wb db path
bun run wb db schema --table records
bun run wb snapshot create
bun run wb snapshot list
bun run wb snapshot verify <id>
bun run wb arctic save https://example.com/article
```

Use `bun run wb --help` for all commands. Every command accepts `--json`.
Progress and errors use stderr; results use stdout. Failures return nonzero.
Each sync is one-shot. On macOS, launchd can run it periodically.

## Login and permissions

`auth login` prints a code and opens `https://api.zsheng.app/device`. Sign in
with Google, enter the code and approve access. `--no-browser` leaves
browser opening to you. Credentials expire after 90 days; sign in again when
needed. `auth logout` revokes the current CLI credential and keeps local data.
Browser sign-out does not revoke this independent CLI credential.

`wb sync` only downloads. The credential may write four things, and the
server checks each: a missing Reader history file, Arctic article text (`arctic-content`), which `wb arctic`
and `apps/arctic/Browser/scripts/upload.ts` upload; Arctic links: a new link in
the phone's three records, a link from History saved again, or a link's
preview where it has none (its `imageURL`, `faviconURL` or `subtitle`); and
Spaced cards (`wb spaced apply`, `wb command spaced.add`, `wb command spaced.deck`): card content, suspension, deletion, decks,
deck membership and new cards, and images for them: PNG, JPEG, WebP, GIF or
AVIF files of up to 2 MiB (`apps/sync-server/src/cli-spaced.ts`). It
cannot write a Spaced review log, change an existing card's schedule, or
change or remove any other record or field.

This is a first-party device-code flow, not a general OAuth authorization
server. Device grants expire after ten minutes, can be approved/exchanged once,
and are polled at five-second intervals. The server hashes credentials, rate
limits grant/approval requests, requires same-origin browser approval, and
checks token expiry on every API request. Tokens can write only through the
scoped paths above. They cannot list browser sessions or access another account. Authentication resolves
the user ID. There are no production database credentials in the client.

On macOS, credentials live in Keychain, keyed by API origin. On other platforms
they use a mode-0600 credential file in the private data directory. No silent
Keychain-to-file fallback occurs. Login codes are shown, credentials are not.

## Reader history

Run these from the workspace root with a private Reader v1 JSON file outside
the checkout. Raw third-party exports need conversion first. The shared
[history schema](../../packages/reader-history/index.ts) defines the fields.

```sh
bun run wb command reader.history /path/to/history.json
bun run wb sync --namespace reader --records-only
bun run wb command reader.history /path/to/history.json --apply
```

Preview validates locally and reports counts and the canonical file ID.
Apply requires the same user, API and Reader epoch as the mirror. It creates
one file of up to 32 MiB and compares the downloaded bytes. Repeating it with
the same file verifies the existing copy. A different import is refused.
To remove one, use Journal → Sources → Manage history in the signed-in app.
Keep the source file as a backup. Ordinary `wb sync` never publishes data.

## Study queries and commands

Run `wb query` or `wb command` for the catalog. From the workspace root, use
`bun run --silent wb` in place of `wb`. Use `--json` for scripts.

```sh
wb query reading.progress --source reader
wb query reading.highlights --search "quorum" --limit 5
wb query spaced.decks --search "AI /"
wb query spaced.cards --deck "AI / Storage"
```

Queries read one local snapshot. The result contains `rows` (newest first,
default 10, maximum 500) and `asOf` (last full sync per source). A null
timestamp means coverage is incomplete. Run `wb sync --records-only` to refresh.
Reading queries combine Reader books and Arctic articles. Progress uses the
latest checkpoint per item. An estimated percentage uses chapter and scroll
position. Highlights include the passage and notes.

Create a dedicated `AI / <topic>` deck for each new topic. Add follow-ups
only to the matching topic deck with `aiGenerated: true`. Both CLI paths
check the marker after pulling fresh data. A name alone cannot opt in a
personal deck. Existing unmarked decks stay protected.

Start with a
local draft. Discuss the questions, answers, diagrams and target deck with
the user. Revise and preview until approved. The preview works even for a
proposed deck. After approval, create it if needed and apply the final cards.
Only `--apply` syncs account changes.

```sh
wb command spaced.image pages.svg
wb command spaced.add cards.json --deck "AI / Storage"
wb command spaced.deck create --deck "AI / Storage"
wb command spaced.deck pause --deck "AI / Storage"
wb command spaced.deck resume --deck "AI / Storage"
```

`spaced.image` renders a local SVG to a sibling PNG with `rsvg-convert`
(librsvg), or checks an existing raster image. It prints a Markdown link
for use beside the image. Put this JSON array in `cards.json`.

```json
[{ "front": "Which page holds the key?\n\n![Index](./pages.png)", "back": "The leaf page." }]
```

`spaced.add --apply` requires one existing deck with that exact name. It accepts
optional `note` and `variant` for siblings and skips exact front/back pairs
already in the deck or batch. Applying pulls fresh data, checks again, uploads
the required images and saves undo beside the input. Use `--model` and
`--effort` for attribution. For edits and undo see [Changing Spaced cards](#changing-spaced-cards).

Pausing changes only the deck. Cards in another active deck remain eligible.
Spaced keeps the current review visible, then omits paused cards from future
draws. Resume keeps due dates, grades and individual suspensions.

To add a query, register a row function and its namespaces in [queries.ts](src/queries.ts).
The CLI handles search, ordering, limits and coverage. Register each command
with its allowed flags and handler in [commands.ts](src/commands.ts).

## Saving links to Arctic

```sh
bun run wb arctic save https://example.com/article https://news.example/story
pbpaste | bun run wb arctic save            # links on stdin, any whitespace
bun run wb arctic save --no-text <url>      # save only
bun run wb arctic save --unwall <url>       # paywalled sites through Unwall
bun run wb arctic text <url>                # text for a link already saved
bun run wb arctic text --missing --dry-run  # saved links with no text
bun run wb arctic text --missing --unwall   # fetch them
```

`arctic save` reads the account's `arctic` and `arctic-content` records, then
handles each link in turn, as Arctic for the web and the phone do:

- A new link gets the phone's three records (`article/<id>`, `library/<id>`,
  `tags/<id>`) for its canonical URL, from `@workbench/arctic-links`: the same
  bytes as the web's, but for the title and the time. The title is the page's
  own; with `--no-text`, or when there is no page to read (a PDF), it is
  empty. The phone then fetches the title, image and topics when it next
  opens, as for a link the web saves; until it does, or if it cannot (a
  PDF), the phone shows no title and the web shows the host.
- A link in History is saved again: its library record alone changes (saved,
  not archived, saved now), as a field edit. Nothing else about it changes.
- A link already saved (or archived) is reported and left alone.

When it reads the page, it also fills the link's preview from that HTML, as
the phone does (`readPreview` in `@workbench/arctic-links`): the image
(`og:image`, then `twitter:image`), the description (`og:description`, then
`description`) and the icon (`apple-touch-icon` or `icon`, then
`/favicon.ico`), relative to the page's final URL. It writes only the fields
the link lacks, in a second push of the `article/<id>` record, so a field the
phone set stays. With `--no-text` it reads no page, so it fills no preview;
`backfill-previews` can fill it later.

Then it fetches the text with Arctic's extractor (`server/extractor.ts`, the
same Defuddle extraction as `scripts/copies.ts`) and uploads the copy by the
Article text page's rules: at least 120 words, at most 2 MiB, no scripts, and
it replaces a copy only when it is 30% longer. A link that already has text is
not read again; `arctic text` reads it again and applies the 30% rule. A site
on the phone's Unwall list, or a page that marks itself not free
(`isAccessibleForFree`), needs 400 words: less is its paywall preview.
`--unwall` reads such sites through unwall.app, as the phone opens them. A
browser check or X's sign-in page gives no text; the link says why and stays
on the list.
Reading a page that needs a browser uses Playwright's Chromium:
`bun run --cwd apps/arctic/Browser browser:install`.

`arctic text --missing` finds saved links with no text itself: newest first, a
second apart, 25 a run unless `--limit` says otherwise. A link that gives no
text waits a day, then 2, 4… up to 30 days (`arctic-text.json` in the data
folder), so a paywall or a PDF isn't read every hour. A page that takes over
2 minutes fails. After 12 minutes, or on SIGTERM or SIGINT, the run stops: it
closes its browser, and the links it didn't finish are `not tried` and keep
their place. A signal makes `wb arctic` exit with 143 or 130. `wb schedule
install`'s hourly job runs `wb hourly`: `sync`, then this with `--unwall`. A
step gets 20 minutes, then SIGTERM, and 30 seconds later SIGKILL for it and
every process it started. To move an existing schedule to it, run `wb schedule
uninstall`, then `wb schedule install`.

Each link prints one line as it finishes; `--json` prints an array of results
(`input`, `status`, `url`, `id`, `title`, `text`, `words`, `reason`,
`preview`, `previewError`, `error`).

```text
saved          https://example.com/article · text: 2,140 words · preview: image, icon, description
restored       https://example.com/polar-night · text: has text (1,312 words)
already saved  https://example.com/older · text: has text (980 words)
saved          https://www.nytimes.com/… · no text: paywall preview (210 words)
saved          https://arxiv.org/pdf/1706.03762 · no text: PDF
invalid        "not a link" · not a web address
```

A link that is not a web address, `arctic text` for a link that is not in the
library, a refused write or a network error makes the command exit with 1; a
page without text does not. A link push is not retried: if its answer is
lost, run the command again, and the link shows as already saved. The command uses a
transport that allows only the requests it needs (`src/arctic.ts`). An older
server that does not allow link saves answers "this server does not let wb
save links yet", and one that does not allow previews, "no preview: this
server does not let wb fill previews yet" (the link is still saved). On a
loopback `--origin`, `WORKBENCH_TOKEN` replaces the Keychain credential, for
tests against a local API.

### Filling missing previews

```sh
bun run wb arctic backfill-previews              # dry run: what it would fill
bun run wb arctic backfill-previews --limit 20   # the 20 newest only
bun run wb arctic backfill-previews --apply      # fill them
```

It reads the saved links (Saved, Favourites and Archive) that have no
`imageURL`, newest first, and reads each page's preview, one page a second,
from its HTML alone (`Extractor.preview`: no extraction and no browser, the
same public-address checks as the extractor). A dry run, the default, prints
what it would fill and writes nothing:

```text
would fill      https://example.com/article · image: https://example.com/og.jpg · icon: https://example.com/favicon.ico
nothing to fill https://example.com/plain
unreadable      https://example.com/gone · The publisher returned HTTP 404.
```

`--apply` pushes each link's preview as it reads it: only the empty fields,
which the server checks. It notes each link that it filled, or whose page had
nothing to give, in `arctic-previews.json` in the data directory (per API
origin), so a later run resumes after it; an unreadable page is read again. A
link the phone describes in the meantime keeps the phone's fields: the server
refuses a write made from the record before the phone's ("refused"), and the
next run no longer lists the link. Only a refused write makes the command exit
with 1; a page without a preview does not.

## Local state and selections

Default macOS data directory:
`~/Library/Application Support/Workbench Backup/` (outside Git). Use
`--data-dir` for an independent mirror, and `--origin` for a local test service.

- `mirror.sqlite`: opaque records, scopes, selection cursors, files and run times.
- `objects/<sha256>`: verified file bytes, retained after remote deletion.
- `snapshots/<timestamp-id>`: standalone SQLite database, objects and manifest.

Directories are private. Keep the directory on an encrypted disk and back it up
to another device if machine-loss recovery matters. No automatic pruning occurs.

```sh
bun run wb sync --namespace reader
bun run wb sync --namespace spaced --table operations --records-only
bun run wb sync --namespace reader --table books --table notes
bun run wb table list --namespace reader
bun run wb export --output /private/new-export-directory
```

Native Arctic backs up records only: its Reader copies and images stay on each
device, and the server has no file API for them. The article text that Arctic's
web app reads is the `arctic-content` namespace, records and files; highlights
and notes are `arctic-annotations`, and reading sessions `arctic-reading`
(records only). Its keys are `article/<id>`, `library/<id>`
and `tags/<id>`, so its tables are `article`, `library` and `tags`. Arctic is
synced once the server lists it; after that, coverage requires it.

Each table selection has its own cursor. The API only filters namespaces, so
table sync still scans that namespace's records, retaining selected tables.
A later full sync cannot skip excluded tables. Older overlapping selections
cannot overwrite newer rows. Files are all active catalog entries in the selected
namespace unless `--records-only` is passed; table selection does not restrict
file downloads. Unknown domain tables/versions remain valid opaque backups.

Scope includes API origin, authenticated user, namespace and stream epoch.
Changes refuse reuse of an existing mirror; choose a new data directory.
Records and cursors commit together, in batches of up to approximately 5,000
records or 8 MiB, also flushing at bounded HTTP stream boundaries. SQLite uses
WAL, synchronous FULL, prepared UPSERTs and indexes. A separate SQLite lease prevents
concurrent CLI mutation; the operating system releases it when a process exits
or crashes. Interrupted runs resume from the last committed cursor.

`tree`, `namespace list` and `table list` use **local** counts, including
tombstones, and do not contact the server. Domain table names (`books`) are
encoded in record keys; physical SQLite tables (`records`) are separate.
`status` shows coverage, cursors and last successful pulls/catalog scans.

## Hourly sync on macOS

```sh
bun run wb schedule install
bun run wb schedule status
bun run wb schedule uninstall
```

Install runs a full sync immediately, then every hour while logged in and awake,
and at subsequent logins. The user LaunchAgent uses absolute Bun and CLI paths,
the chosen `--origin` and `--data-dir`, and the existing Keychain credential.
Reinstall after moving the checkout or Bun. One schedule is supported per macOS
user; install refuses to replace an existing schedule. No credentials enter the
plist. Uninstall stops the job and preserves data and logs.

`status` reports launchd's last exit code and actual log paths. Logs are under
`<data-dir>/logs/`. A locked Keychain, expired login or network failure makes that
run fail; the next hourly run retries. After credential expiry, run `auth login`
again. Manual and scheduled sync share the same writer lock. If another writer
is active, the new run fails safely and can be retried later. Scheduling only
updates the mirror; use `snapshot create` to retain dated recovery points.

## Realtime watch and derived reactions

```sh
bun run wb watch --unwall
bun run wb watch --once --backfill
bun run wb watch --only none --namespace arctic-annotations --on-change "jq ."
bun run wb watch install --unwall
bun run wb watch status
bun run wb watch uninstall
```

`wb watch` keeps one outbound hibernatable WebSocket open to `GET /api/events`
(with automatic incremental cursor-poll fallback when disconnected or with
`--no-ws`). Whenever any client pushes accepted sync changes, `sync-server`'s
per-user `SyncNotifier` Durable Object sends a wake-up poke; `wb watch` pulls
only the delta into `mirror.sqlite` and dispatches newly synced records to
registered reactions, each tracking its own cursor in `reaction_cursors` and
retry backoff in `reaction_backoff`.

- **Built-in reactions:**
  - `arctic-text` (watches `arctic`): fetches and uploads missing text for newly
    saved links using Defuddle, Playwright Chromium, and `--unwall`.
  - `spaced-build` (watches `spaced`): rebuilds `spaced.sqlite` on new Spaced
    records.
- **Custom reactions (`--on-change CMD`):** runs `/bin/sh -c CMD` for each batch
  of new records with `{ namespace, changes }` JSON on stdin and `WB_NAMESPACE`,
  `WB_DATA_DIR`, `WB_MIRROR_DB`, and `WB_ORIGIN` in the environment.
- **Coexistence:** `wb watch` holds `watcher.sqlite` and acquires `writer.sqlite`
  only for brief SQLite pull/checkpoint windows, never while Chromium or custom
  commands run, so manual `wb sync` and the hourly `launchd` job coexist safely.
- **Always-on macOS agent:** `wb watch install` installs a `KeepAlive`
  LaunchAgent (`app.zsheng.workbench-watch`) logging to `<data-dir>/logs/watch.*.log`.

## Browsing and recovery

Open `mirror.sqlite` in a SQLite viewer with a read-only connection to browse
the current mirror while sync runs. Refresh the viewer after a sync. For a fixed
recovery point, open a snapshot's `records.sqlite` read-only instead. Basic views
include `live_records`, `table_counts`, `reader_books`, `spaced_operations` and
`arctic_articles` (URL, title, library state, saved date and tag names).
Spaced operations are not a reconstructed card/deck model; `wb spaced build`
(below) makes one. Values and record versions remain unmodified. There is no
outbox or outbound change processing.

### Spaced cards for analysis

`wb spaced build` reads the mirror (offline) and writes `spaced.sqlite` next to
it with plain, indexed tables: `cards` (content, decks, FSRS state, deleted,
suspension, bookmark, sibling metadata and current retrievability from the
FSRS-6 decay in Spaced's personal parameters), `decks`, `card_decks` and
`reviews` (without the reviews that Undo removed). Views: `active_cards` (not
deleted and not suspended forever), `card_stats` and `deck_summary`. The file
is rebuilt from scratch on each run, takes under a second for ~100k records,
and is safe to delete. `wb spaced path` prints its path. DuckDB can read it
with `ATTACH '<path>' (TYPE sqlite)`. `cards.created_at` comes from the card
record; cards migrated in September 2026 carry the migration time, so use the
first review in `reviews` as the creation date for older cards.

```sh
bun run wb sync && bun run wb spaced build
sqlite3 -readonly "$(bun run --silent wb spaced path)" "SELECT * FROM deck_summary"
```

### Changing Spaced cards

`wb spaced apply FILE` syncs Spaced, then previews a `spaced-changes-v1` change
set against the cards: what each change would do and why any is skipped.
`--apply` pushes it and writes `FILE.undo-<time>.json` beside it, then syncs
again and rebuilds `spaced.sqlite`. To undo, apply that file.

Workbench marks each new deck and each new card as AI-generated. Spaced
keeps the `wb-ai-v1-` prefix on their permanent IDs through edits and grades.
Both `spaced.decks` and `spaced.cards` return `aiGenerated`. A false value
means no marker was found. The derived SQLite tables expose the marker as
`ai_generated`. Existing records are left unchanged.

Each CLI push uses device ID `wb-spaced`. Pass `--model NAME --effort LEVEL`
to record details in `spaced-ledger.jsonl`. Workbench does not upload the
ledger. `spaced.sqlite` then fills `cards.content_by`,
`suspended_by` and `deleted_by` (for example `claude-opus-5-5 · high ·
2026-11-09`) while `wb spaced apply`'s version is still the current one. A
later edit on another device clears the column. To back the ledger up, make
it a symlink to a file somewhere that is (the vault's `agent/flashcards/`).

```json
{
  "version": "spaced-changes-v1",
  "title": "Work cards 8 Nov",
  "changes": [
    { "action": "create", "deck": "AI / Concepts", "front": "Q", "back": "A" },
    { "action": "edit", "cardId": "<uuid>", "front": "Q", "back": "A",
      "expect": { "front": "old Q", "back": "old A" } },
    { "action": "suspend", "cardId": "<uuid>" },
    { "action": "suspend", "cardId": "<uuid>", "until": "2026-12-01T00:00:00Z" },
    { "action": "unsuspend", "cardId": "<uuid>" },
    { "action": "delete", "cardId": "<uuid>" },
    { "action": "undelete", "cardId": "<uuid>" }
  ]
}
```

A change may specify the expected `front`, `back`, `reps`, `suspended` (ISO
time or null) and `deleted` fields in `expect`. If any specified field has
changed, the CLI skips that card. Undo for a new card checks all five
fields so a later edit, review or active suspension protects it. A card
named twice stops the whole file. A create may carry `"note"` (and optionally
`"variant"`, default `c1`, `c2`, …): creates in one file with the same note
become siblings, which Spaced buries together for the day, like the cloze or
reverse cards its import makes. `create` makes a marked AI topic deck when that name is unused. Changes are pushed in chunks of 200; each push is newer than every
record in the mirror. A push is not repeated; if one fails, the command stops
and the undo file covers the chunks that were stored.

#### Images

A create or edit may link a local image by a path relative to the change set:
`![fig](./figs/raft.png)`. The preview reads each file, checks that it is a
PNG, JPEG, WebP, GIF or AVIF image (by its first bytes) of up to 2 MiB, and
shows the card text with the link already changed to the Spaced file URL,
`ORIGIN/api/apps/spaced/files/xxh64:<hash>`, as the app writes it. Any other
file, a missing one, an absolute path or a path outside the change set's
folder is a problem, and nothing is applied. So is a local link in another
form (a reference definition, `<img src>`, brackets in the alt text or
parentheses in the path), which would show as a broken image.
These limits are the server's (`apps/sync-server/src/files.ts`): a Spaced file
may be at most 2 MiB (larger gives HTTP 413), and only these five types are
served inline; any other type downloads as an attachment, so a card could not
show it. SVG is not accepted, as it can carry script.
Links in code, `https:` links and Spaced URLs are kept as they are.
`--apply` uploads each image that an applied change uses before it pushes any
card. An edit's `expect` gets the same URLs, so it matches the card. Files
are stored by their hash, so a second upload of the same bytes
stores nothing new. The undo file holds the changed links, so it matches the
cards. The server accepts these uploads from a CLI credential only after a
deploy of the change to `cli-spaced.ts` that allows them.

The records are the ones Spaced writes for these changes
(`apps/spaced2/src/lib/sync/records.ts`); the test decodes each with Spaced's
own decoder. Grading, review logs and schedules are never written: a new card
starts as New, due now.

`snapshot create` uses SQLite `VACUUM INTO`, copies downloaded objects (using
copy-on-write where available), verifies SQLite integrity and every SHA-256 and
xxHash ID, then publishes a dated directory. `export` creates the same portable
format at a chosen new destination. No credentials enter snapshots. A failed
snapshot remains a `.partial` directory for diagnosis. Do not use a raw copy of
an active WAL database as a backup.

Snapshots preserve locally observed states. Server records contain current
winners, not every edit. A pull head bounds traversal, not a historical server
snapshot. Records and files are not captured atomically across namespaces.
Files deleted before the first capture, uncatalogued objects, external resources,
and unsynced device data cannot be recovered through this API.

Coverage `complete` means Reader and Spaced have a completed full pull and catalog
scan, every other synced namespace (Arctic) has a completed full pull, and known
active/referenced xxh64 objects are present. This is **not** a claim
that external URLs or all domain references were resolved. The reference scan is
conservative; unsupported keys and missing xxh64 IDs are reported. Cached bytes
are checked on initial download and during snapshot verification.

To restore offline, verify the snapshot, open its SQLite database, and use its
manifest to locate objects. The lossless raw data is available for future
app-specific imports. There is deliberately no remote restore command: restoring
old clocks can lose to current tombstones, while new clocks overwrite live data.

## Validation and timings

```sh
bun run test:sync-backup
bun run --cwd apps/sync-backup test:e2e
bun run --cwd apps/sync-server test -- test/cli-links.test.ts
bun run --cwd apps/sync-server test -- --maxWorkers=1 --testTimeout=60000
bun run build:sync-server
bun apps/sync-backup/test/benchmark.ts /private/path/mirror.sqlite
```

The benchmark opens the source read-only and uses disposable disk databases.
Three rotated rounds compare 500, 5,000 and 20,000-record transactions with FULL
durability and indexes. Every case checks complete row equality and integrity.
These are SQLite-only times; sync commands separately report record-pull time,
SQLite commit time, file-transfer time and total elapsed time. Preparation and
network costs must not be inferred from storage-only results.

`test/run-local-e2e.ts` creates its own local Worker config, database, bucket and
free port, applies local migrations, and runs the browser/CLI fixture. It uses
the existing sync-server Playwright dev dependency. It removes its temporary
state and closes its server/browser afterward. The fixture creates only synthetic
local data, deletes its mirror, and revokes its credential. Production origins
are rejected by the fixture.

`test/arctic.test.ts` runs `wb arctic` against a small fake API and checks
every request it sends. `apps/arctic/Browser/tests/cli.spec.ts` runs it against
the local shared API and compares its records with the web's.
`test/hourly.test.ts` runs `wb hourly`'s two steps with a stub in place of wb.

Review: this guide, `src/cli.ts`, `src/sync.ts`, `src/store.ts`,
`src/snapshot.ts`, `src/auth.ts`, `src/arctic.ts`, then the sync-server
device-auth routes/tests and `src/cli-links.ts`.

See [verified live timings](BENCHMARKS.md) for measured results.
