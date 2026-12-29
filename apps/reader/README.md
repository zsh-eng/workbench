# Reader

The web EPUB reader in [Workbench](../../README.md). Run commands in this
folder, or use the Reader commands at the repository root.

See [Architecture and performance principles](docs/ARCHITECTURE.md) for the
current design decisions and validation approach, and [ROADMAP.md](ROADMAP.md)
for upcoming work.

See [Kindle and Libby reading history](docs/features/reading-evidence.md) for extraction, matching and limits on reconstructed activity.

## Commands

| Command                  | What it does                                                                                 |
| ------------------------ | -------------------------------------------------------------------------------------------- |
| `bun run dev`            | Starts the dev server.                                                                       |
| `bun run dev:local-data` | Starts it with your own library (see below).                                                 |
| `bun run build`          | Type-checks and builds the app and static Worker.                                            |
| `bun run lint`           | Runs oxlint.                                                                                 |
| `bun run test:client`    | Runs the client tests (Vitest with happy-dom and fake IndexedDB).                            |
| `bun run test:e2e`       | Runs the Playwright tests on their own dev server, port 5190. Set `E2E_PORT` to use another. |
| `bun run e2e:serve`      | Keeps that dev server running on `E2E_PORT`, so that each `test:e2e` starts warm.            |

`dev`, `build` and the Vitest commands first build `text-highlighter` and
`local-sync`, which the Reader imports from their `dist`. A package is
skipped while its last successful build is newer than its sources;
`FORCE=1` builds it anyway.

After a production build, run the offline and update tests from this app.
Set `READER_PREVIOUS_CLIENT` to a previous build's absolute `.cloudflare/output/v1/workers/default/assets`
path to check an upgrade with a local EPUB and pending changes. Without it,
the test changes the current build's precache revision.

```sh
E2E_PORT=5195 bun run test:e2e --config playwright.pwa.config.ts --workers=1
```

Locally, `test:e2e` reuses a server that `e2e:serve` keeps on its port and
saves the server start (about 8 s a run). Start one in the background for
each worktree, on its own port. The server runs without HMR: an edit
reaches the next page load, and module URLs stay free of `?t=` stamps. The
global setup fails if the server runs from another checkout, or started
before its Vite config, `bun.lock`, `.dev.vars` or `cloudflare.config.ts`
changed; restart it then. It also rebuilds packages whose sources changed.
CI always starts its own server. `test:e2e` runs in the machine-wide heavy
lock (`scripts/heavy.sh`): at most two heavy jobs run at once, and the
others wait.

The e2e global setup loads the app once, so no test meets a cold Vite
server, and imports the sample book once through the real importer. The
`localBook` fixture restores those rows into each test's own database. For
screenshots, clips and timings, use the agent kit
([packages/agent-kit](../../packages/agent-kit/README.md)) with the setup
modules in `test/e2e/kit/`.

Most specs run in Chromium. The `webkit-iphone` project also runs the specs
it names in WebKit as an iPhone; such a spec gives each test a browser
profile, as WebKit keeps no Blob in IndexedDB without one
(`selection-actions.spec.ts`).

## Library search

Tap the magnifying glass or press **/** to look up a title or author. Choose
**Search inside all books** to keep the query and search passages, highlights
and notes. **⌘⇧F** or **Ctrl+Shift+F** opens this search directly. In a book,
**⌘F** or **Ctrl+F** keeps Find within the current book.

Full text comes from downloaded books, including archived copies. Choose
**Sort and layout → Download all for offline** to index the entire library.
Quotes match a phrase and **Aa** matches case. Books are ranked by relevance.
Passages within each book follow reading order. Tap an excerpt to preview
the surrounding text and use the arrows to move between matching passages.
**Open in Reader** takes you to that passage. Choose **Read from here**
to change your saved position.

## Local real data

To see the Reader with your own library, run:

```bash
bun run dev:local-data
```

Then open <http://localhost:5177>. The app signs in as a local user and
installs the library the way a new device does: it pulls every record and
downloads each book file when you open it. Give it a few seconds to fill
the Library on the first visit.

- The data comes from the Workbench Backup mirror in
  `~/Library/Application Support/Workbench Backup`. Set `READER_BACKUP_DIR`
  to use a different mirror folder.
- Set `READER_LOCAL_DATA_PORT` to run a second copy, for example from a
  worktree, next to the first. Each port installs its own copy of the data.
- The mirror opens read-only. Edits, imports and deletions in the browser stay
  in the dev server's memory and in the browser. They never reach the backup
  or the production API, and a restart discards them on the server.
- This mode reads no `.env` file and starts no local Worker. It uses its own
  port, so its IndexedDB does not mix with `bun run dev` data. To install the
  data again, clear the site data for `localhost:5177` and reload.

## Design

The Design page shows Reader's parts and screens on sample data, for design
review. It is public: it needs no Debug mode and no account. The only thing
of the visitor's that it changes is the paper, which its bar and the Paper
choices in its sheets set as the app's own setting. With **Yours**, Screens
shows this device's library, read only. Open it from the home page's footer
(**Design**), from **Settings → Debug tools → Design**, or at `/design`.
`/debug/elements` redirects there.

- **Parts** (`/design`, `src/features/design/parts/`) is a bento of Reader's
  real components: the pen, inks, paper, type, controls, motion, sheets,
  covers, and a phone that runs the Reader's screens on the sample.
- **Screens** (`/design/screens`, `src/features/design/screens/`) runs the
  real screens in frames on sample data, with one stage that drives every
  frame. Each frame is a public route, `/design/frame/:frameId`, with its
  own database ([docs/DESIGN.md](docs/DESIGN.md)).

Each tile has a head: its name in small capitals at the left, and its
switches and **Tune** at the right. Tune opens the tile in place to change
its real parameters, with **Copy values**, **Reset to Reader's** and
**Done**. See [Elements pages](../../docs/ELEMENTS.md#reader) for the rules
that the products share.

## Worker and release

The [Worker](cloudflare.config.ts) serves the packaged client. Authentication
and sync run on the [shared API](../sync-server/README.md). Vite reads
`VITE_SHARED_API_URL` at build time. Never put secrets in client variables.

The build runs `cf workers types` before type-checking. Generated Worker
types stay in `.cloudflare/types`, separate from the browser's DOM types.
See [Cloudflare tooling](../../README.md#cloudflare-tooling) for dry runs.
