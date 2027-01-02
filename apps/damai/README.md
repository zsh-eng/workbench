# Damai

[Damai](https://damai.zsheng.app) is an offline Markdown workspace.
Your first vault starts empty. Create a note or import a folder. The [Tauri folder app](DESKTOP.md), [Mac preview](PREVIEW.md),
[native builds](native/README.md) and [optional agent hub](HUB.md) have
separate instructions.

Choose where your files live in the [vault guide](VAULTS.md). For existing
Markdown on a Mac, [open the folder directly](FOLDER.md) and keep using your
other editors. For history and offline replication, create a managed vault.
You can use it without an account, pair a local hub, or join the opt-in
[Workbench hosted pilot](../sync-server/DAMAI.md).

Use **Journal** to capture a message, photo, recording, place or named
Markdown document during the day. It stays separate from every vault.
See [Journal](JOURNAL.md) for editing, offline storage, backup and optional
sync. A vault export does not include Journal.

## Network access

An unpaired vault loads the app and its assets from the site you opened.
Notes and Journal do not check for an account, contact a hub or load
external previews on their own. Folder mode additionally reads and writes
files through its loopback server. The browser loads fonts, formatters,
PDF components and Markdown assets locally. The managed web app can
refresh its offline cache from the same site. See [plugin loading and measurements](PLUGINS.md).

Opening sync settings can load local code without contacting the sync server. **Check connection** contacts
the selected service. **Sign in** opens the account site. Connecting a
vault authorizes ongoing sync, including retries after coming online.
Disconnect to stop it. Journal pairing is separate. Opening a link,
requesting a native preview or choosing a map can contact the selected
service. See the [browser privacy test](e2e/private-vault.spec.ts),
[native guide](native/README.md) and [dependency audit](DEPENDENCIES.md).

## Run from the Workbench root

Use the versions in [Workbench](../../README.md). Each origin and browser
profile owns its own data. Use the same URL for repeat visits.

```sh
bun run dev:damai
```

Development listens on port 5277. To check the production build and service
worker, stop other previews on port 4277 and run the following.

```sh
bun run heavy bun run build:damai
bun run preview:damai
```

The preview and the optional local hub both default to port 4277. To keep
them separate, start the preview with `bun run preview:damai --port 4279`.
Reload after the first installation before going offline. Subsequent builds
wait for all old app windows to close. Native apps use bundled assets.

## Getting around

The sidebar opens to the file tree. Choose the vault name for actions,
right-click a file for its own commands, or use the keyboard. With the tree
focused, type the start of a name to jump to it. Page Up and Page Down move
through visible files. Enter opens a file and Shift-Enter opens it beside
the current one. Shift-F10 opens its menu. Select the pane
title to switch between tabs. The tab bar is optional. Drop a note on a pane
edge to split, or in its center to open it there. Resize at the seam. When
space runs out, the focused pane stays available and the split layout returns
when space permits.

Use **Duplicate tab** to keep a second reading position in the same note or
PDF. Select a tab in **Open tabs** and press ⌘ Return to open its position in
a split. Each view has its own selection. Note edits appear in every open
view. Undo belongs to the view that made the edit. Damai keeps the 16 most
recent inactive undo histories in memory, subject to a document size budget.
Reloading preserves the layout and positions but clears the undo histories.
PDF views remember the page, zoom and pan until the file changes.

| Mac keys  | Action                                                          |
| --------- | --------------------------------------------------------------- |
| ⌘ O       | Open a file. Press ⌘ Return to open it beside the current pane. |
| ⌘ ⇧ F     | Search across the vault. Use quotes for an exact phrase.        |
| ⌘ P       | Find a command (⌘ K also works).                                |
| ⌘ B       | Toggle the primary sidebar (files or vault search).             |
| ⌘ ⇧ B     | Toggle the secondary sidebar (note details).                    |
| ⌘ N       | Create a note.                                                  |
| ⌘ ⌥ X     | Close the focused split pane.                                   |
| ⌘ F       | Find in the active note.                                        |
| ⌘ ⇧ R     | Switch between writing and read-only mode.                      |
| ⌘ D       | Split right.                                                    |
| ⌘ ⇧ D     | Split below.                                                    |
| ⌥ H J K L | Focus the pane to the left, below, above or to the right.       |
| ⌘ ⇧ M     | Zoom the active pane or restore the split.                      |
| ⌘ ,       | Choose appearance, Vim, shortcuts, vaults or sync.              |

On a blank line, type `/` to insert a Markdown block. Type a name to narrow
the list, then use Return or Tab. Escape leaves the text alone. Vim's Normal
mode keeps `/` for search. Use ⌘ Shift 9 to turn a line into a task or
check it off. The shortcut works on a selection of lines too.

Use **Open files** in Commands to import files from disk.

If the browser handles a split shortcut itself, try `⌘ \` or `⌘ ⇧ \` on Mac.
Changing a split shortcut replaces both defaults for that direction.
On other platforms use Control in place of Command and split with
`Ctrl \` or `Ctrl Shift \`.

In a visible split, hold Option (Alt on other keyboards) and press
`H`, `J`, `K` or `L` to move between panes, even while editing. The keys
use their physical positions. If you need the symbols those keys produce
in a split, change or clear the pane shortcuts in **Settings → Shortcuts**.
With one pane, Option still types those symbols. If your browser reserves
a sidebar shortcut, use the toolbar, the command palette or a custom binding.

In Vim normal mode, press
Space then `|` to split right, or Space then `-` to split below. Use `zz` to
center the current line and `yy` to copy a line. A brief flash marks the copy.
Check **Settings → Shortcuts** for remapping and conflicting bindings.

### Guides

On desktop, right-click a folder and choose **Pin as guide**. Its shortcut
appears below Journal. The guide lists Markdown files at the root and
groups pages one folder down. A folder's `index.md` comes first. Other
pages sort by optional numeric `order`, then by title. The title comes
from YAML `title`, the opening H1 or the filename. Optional `created` and
`updated` dates use YYYY-MM-DD. Run `bun run damai guides` for a short
[ordering example](GUIDES.md).

**Article** replaces the file list with the current page's headings.
Escape returns to Guide, then to Notes. **Edit note** opens the original.
Unpinning removes the shortcut and leaves every file in place. Pins and
reading positions are local to this browser and vault.

To preview the [sample folders](examples/guides) in an isolated local
vault, run `VITE_DAMAI_GUIDES_DEMO=1 bun run dev:damai` from the repo root
and open `http://localhost:5277/?guides`. Only builds with that flag include
the sample loader.

### Note properties

Live preview shows YAML frontmatter next to the first heading. A single
field takes one line. Expand the details to see IDs and empty fields.
Use **Properties** in the right sidebar (⌘ Shift B) to inspect the same
values alongside the file details. Click a value to edit it, press Return
to apply or Escape to cancel. Tags accept comma-separated text. A value
with embedded commas uses a JSON array to keep each item intact.

Choose **YAML** or move the caret into the header to work in the source.
Leaving the header restores the preview. A property change is one undoable
Markdown edit. Whole-note formatting leaves the header alone. Malformed
headers, aliases, custom YAML types and unsupported collections stay in
source. Fields that cannot be changed without losing formatting are
read-only in the preview.

### Code in notes and Journal documents

On desktop, move into a fenced block with the arrow keys or Vim motions.
**Tab** inserts spaces, **Shift Tab** outdents, and **Settings → Editor →
Tab width** sets the width for literal tabs, indentation and formatting.
Vim search temporarily exposes matching source under a rendered table or
diagram. Press Escape to cancel or Enter to edit the match.

- **Format Markdown note** (Option Shift F or Vim `:format` and `:formatnote`)
  formats the whole document, including supported top-level code fences.
- **Format code block** (Vim `:formatcode`) formats only the fenced block
  under the cursor. Put a language such as `ts` after the opening fence.
  Both commands work in Journal documents. One undo reverses a format.

[Oxfmt](oxfmt/README.md) loads locally in a worker on the first format
command. Later commands reuse an idle worker.
Supported languages include
JavaScript, TypeScript, JSX, TSX, JSON, JSONC, JSON5, HTML, CSS, Less, SCSS, YAML
and Markdown. Other languages can have syntax colors without a formatter.
Unknown fenced examples keep their original contents. A malformed block or a
change to the note during formatting cancels the edit. Select a top-level
fence for block formatting. Nested examples in lists and quotes are left
alone or the command stops if their structure cannot be preserved.

### Reading and writing

Type Markdown directly. Moving the caret into formatted text exposes the
source. The editor handles emphasis, tasks, tables, callouts, wiki links and
embeds, LaTeX math and the Mermaid syntax supported by Pele. Use reading mode
to follow links with Tab and Enter. To inspect the file path, outline,
backlinks or history, open the details panel. On a phone use the folder or
menu button for files and the info button for details.

## Import, backup and recovery

1. Use **Settings → Vaults → New vault**. Choose **Folder** under Import and
   select the vault directory. Imports copy files. The source directory and
   Obsidian settings stay untouched. Obsidian plugins do not run.
2. Check the import report for skipped files or conflicts. Dot-prefixed paths
   and dependency folders are omitted. The web importer accepts notes up to
   8 MiB and individual attachments up to 128 MiB. Browser storage limits
   still apply. Selecting an unchanged file again reopens it. A different
   file at an occupied path never silently replaces the previous content.
3. Use **Export vault** to save a ZIP of current, non-trashed files. Extract
   it to a new folder and check it before clearing browser data. The ZIP
   excludes history, Trash, settings and ignored files. Keep the original
   vault and separate backups.
4. In a managed browser vault, choose **Settings → Vaults → Back up** for
   a plaintext `.damai` file including history and Trash. **Restore copy**
   creates a separate local vault. For backups larger than 256 MiB, use
   the [streaming hub commands](HUB.md#portable-backups) after syncing.

### Recovering a draft

Each note edit starts an IndexedDB recovery write. Managed vaults checkpoint
the note with Loro. Folder vaults save to disk. If a page leaves with a write still unconfirmed, it also tries
to put that note's text and edit offsets in local storage on the same origin.
Recovery checks the writer lock, token and base before using the text. Both
stores can contain private, unencrypted notes. Keep the browser profile private.
A forced quit before a write completes or a full storage quota can still lose
recent input.

On startup, check **Recovered** if the original note changed while a draft
was pending. When Web Locks are unavailable, Damai waits two minutes after the
last edit and preserves a copy because the writer may still be active. A
recovered copy is an ordinary note and can sync to a connected hub. Clearing
site data removes the local vault and recovery data.

## What runs where

- [Editor](src/editor/editor.ts) uses CodeMirror 6 for text input, selection,
  viewport layout and undo. [Live preview](../../packages/markdown-live/live.ts) decorates the
  Markdown. The [cursor and yank animation](../../packages/markdown-editor/cursor.ts)
  also run in Papers and Med. The [shared reader](../../packages/markdown-reader/README.md)
  builds table and excerpt previews. Damai decides which references can open.
  StyleX [tokens](src/design/tokens.stylex.ts) control
  the app chrome. The editor theme uses the same CSS variables.
- The [search worker](src/search/worker.ts) indexes notes and links away
  from typing. The sidebar renders the visible range of the flattened tree.
  [Pane layout](src/shell/layout.ts) and caret positions are local.
- [Storage](src/vault/store.ts) commits local changes in IndexedDB. Loro
  merges concurrent changes to note text. [Sync](src/vault/sync.ts) handles
  retry, transport and file checks. The default app works entirely on one
  device. The opt-in [hub](HUB.md) gives local agents and browsers a common
  SQLite store on that computer. Connecting can transfer the whole chosen
  vault including Trash. The [hosted adapter](../sync-server/DAMAI.md)
  uses a separate encrypted protocol. The default server release leaves it off.
- [Live selections](HUB.md#live-selections) show where a local agent is
  working. Splits share one [text buffer](src/editor/documents.ts) and a
  single [cursor resolver](src/editor/agents.ts) per workspace. Each view
  keeps its own selection, scroll position and undo history.
- Damai loads [PDF.js](../../packages/pdf-runtime/index.ts) when opening a
  PDF. The parser, renderer and fonts ship with the app.

## Verify

Run from the repository root. The browser suite builds the app and uses its
own server on 4282. Set `DAMAI_TEST_PORT` if that port is in use.

```sh
bun run heavy bun run check
bun run heavy bun run test:damai
bun run heavy bun run test:damai:e2e
bun run heavy bun run --cwd apps/damai test:production
bun run heavy bun apps/damai/scripts/bench-search.ts 4500
```

The unit suite includes randomized search and pane layout tests. Browser tests
cover split editing, IME and update coordination, Vim, touch, media, PDF
fallbacks and offline agent edits. See [hub verification](HUB.md#verify-locally)
for a two-origin test and a byte comparison using a private folder copy.
The production tests exercise `dist` with an empty profile and an upgrade
from the original preview. The browser fixture suite builds separately into
`dist-fixtures`. Only the fixture build includes the fictional notes and drafts.
For [frame traces](../../packages/agent-kit/README.md), run
`bun run heavy bun run --cwd apps/damai build:fixtures` followed by
`bun run --cwd apps/damai preview --mode fixtures --port 4279` in a clean profile.

```sh
out="$(mktemp -d)"
bun run heavy bun run kit time http://127.0.0.1:4279/ --desktop --size 1400x840 \
  --scale 2 --disk --steps apps/damai/scripts/workspace-frames.ts \
  --warmup 0 --runs 1 --trace "$out/split.trace.json" --out "$out/time.json"
bun run heavy bun run kit frames "$out/split.trace.json" --out "$out/split.png"
```

Omit `--desktop --size 1400x840` to measure the phone drawer. Inspect the
presentation trace for late and missed frames. A display refresh rate alone
does not establish input latency.

To time whole-note formatting with embedded code, use an isolated
profile. The step returns milliseconds from keydown to the formatted DOM.
Inspect the trace separately for layout, paint and frame delivery.

```sh
bun run heavy bun run kit time http://127.0.0.1:4279/ --desktop --size 1280x800 \
  --scale 2 --steps apps/damai/scripts/format-frames.ts --warmup 2 --runs 12 \
  --trace "$out/format.trace.json" --out "$out/format.json"
```

To exercise both sidebar dividers and fast file scrolling, import 4,096
synthetic notes in a fresh agent-kit browser. The fixture is restricted to
loopback. Use the desktop size shown below and a single measured run.

```sh
out="$(mktemp -d)"
bun run heavy bun run kit time http://127.0.0.1:4279/ --desktop --size 1400x840 \
  --scale 2 --disk --before apps/damai/scripts/sidebar-fixture.ts \
  --steps apps/damai/scripts/sidebar-frames.ts --warmup 0 --runs 1 \
  --trace "$out/sidebar.trace.json" --out "$out/sidebar.json"
bun run heavy bun run kit frames "$out/sidebar.trace.json" --out "$out/sidebar.png"
```

The timing run avoids reading row positions during movement. The sidebar
browser tests separately verify that the rendered rows cover the viewport
during a fast reversal. They also check keyboard resizing and a drag
interrupted by a change to the mobile layout.
