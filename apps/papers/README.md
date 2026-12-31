# Papers

A personal library for reading, highlighting and revisiting PDFs, saved web
pages, Markdown and text. The browser owns the working copy. It can stay
device-only or connect to the Workbench sync service. Zotero and the original
desktop app are read-only sources.

## Try it locally

Use the [pinned Node version](../../.node-version), Bun and the workspace
lockfile. Run these commands from the Workbench root.

```sh
bun install --frozen-lockfile
bun run heavy bun run build:papers
bun run preview:papers
```

Open [the preview](http://localhost:4291). Drag in a paper or a `.papers`
library. Choose **Library settings** and check the offline indicator and
download count. Reload offline before relying on it away from a network.
Use the same scheme, host, port and browser profile to keep the same library.
The preview has an installable service worker. `bun run dev:papers` uses Vite
on [port 5291](http://localhost:5291) without the production service worker.

- **Library** shows one cover per paper. A cover label can be shorter than the
  title. The title, author list and imported metadata survive a cover edit.
  List view is a compact monochrome table. Click a column heading to sort,
  click again to reverse it and use **Columns** to choose the fields. This
  device remembers the choices. Folders can overlap and nest. Archive hides
  a paper from Library and keeps its documents and annotations.
- **Highlights & notes** brings together marks, area crops and notes across
  papers. Filter or search, then open the source. Entries retain their dates,
  source and authorship when present. A copied link needs the same library.
- **PDF** presents the original. Open the left panel for pages and the
  outline. Use the right panel for notes and details. Drag over text or
  select an area of a scan. Removing an annotation is immediate. **Undo**
  restores the same selection and comment. Each undo steps back one removal.
  Deleting a standalone note still asks for confirmation.
- **Article** uses the selected Markdown version, saved article or extracted
  text. Page markers connect the two views. A unique quote can locate a
  selection across formats. An uncertain match stays available in Notes.
- **Paper information** lists attachments, source files and any versions.
  Check the source before attaching a replacement. The original cache, name
  and annotation coordinates are retained. **Library settings → Source files**
  groups unavailable sources and recovered copies.
- Search the library by title, author, tag or annotation. Choose **Articles**
  to search saved article text. Searching PDFs is an opt-in scan of local files.
  A scan without a text layer still supports area highlights.

Use the **Commands** button in the sidebar or paper menu to jump to a folder by any part of its path. Type words from both the parent and the child folder to tell similar names apart.

| Keys                      | In the library            | When reading                         |
| ------------------------- | ------------------------- | ------------------------------------ |
| `⌘ ⇧ P` or `Ctrl Shift P` | Commands and folders      | Commands and folders                 |
| `⌘ ⇧ L` or `Ctrl Shift L` | Go to Library             | Go to Library                        |
| `⌘ K` or `Ctrl K`         | Search this view          | Switch papers                        |
| `⌘ B` or `Ctrl B`         | Toggle library navigation | Toggle the page navigator            |
| `⌘ ⇧ B` or `Ctrl Shift B` |                           | Toggle notes, details or the editor  |
| `↑` `↓` and `Enter`       | Choose and open a result  | Choose a paper or section            |
| `O`                       |                           | Go to a section or numbered PDF page |
| `Shift N`                 | Start a standalone note   | Write beside this paper              |
| `G` and `N`               |                           | Focus the page field or toggle notes |
| `⌘ F` or `Ctrl F`         |                           | Find in the open paper               |
| `⌘ +`, `⌘ −` and `⌘ 0`    |                           | Zoom in, zoom out and reset          |
| `⌘ Z` or `Ctrl Z`         | Undo an archive           | Undo a removal while shown           |
| `⌘ Enter` or `Ctrl Enter` |                           | Save a note or comment               |
| `?`                       | Keyboard help             | Keyboard help                        |

Hiding a note beside a paper keeps the draft, cursor, undo history and Vim
mode. Use the same shortcut or **Resume note** to return. Dialogs keep their
own keyboard focus. If your browser reserves a shortcut, use **Commands** or
the sidebar buttons.

### Reading and zoom

Papers opens an original PDF on desktop. A phone can start in Article view.
The reader remembers the last mode and position for each attachment. A page
jump survives a round trip through short final Article sections, even when
several fit on screen. Paragraph breaks are visual. The flat text used for
existing annotations stays intact.

Move the pointer to reveal the controls. Pinch around a passage, or use
the zoom buttons or keys. During a gesture, [pageZoom.ts](src/reader/pageZoom.ts)
moves the mounted pages with the text, links and ink attached. A saved
anchor keeps the same point under the gesture. On release, the browser
commits the new page sizes and scroll position. [raster.ts](src/reader/raster.ts)
draws a sharper crop from the PDF while the previous pixels remain visible.
Only the visible region and a small margin need the extra pixels.

At 200% zoom on a 2× display, a point that spanned one CSS pixel at fit
width spans four physical pixels across. Doubling both dimensions uses
four times the pixel memory. The reader limits the base image to 5 million
pixels per mounted sheet and the detail crop to 8.5 million. Very large
displays can hit that budget. A scan is also limited by the original image.
PDF.js uses a parser worker and a separate renderer where supported. The
browser can still paint pages without the renderer worker. Both workers
ship in the offline cache. [pdf.ts](src/reader/pdf.ts) starts the parser on
a mouse press over a PDF link. Hover and touch scrolling skip that work.
After a document closes, one idle parser can serve another paper for up
to eight seconds. Each concurrent document gets a separate parser and
text-only requests skip the renderer.

Pages draw in reading priority. [The page queue](src/reader/raster.ts)
puts a bookmark, jump or pending Find result first, followed by other
visible pages, then nearby sheets. It checks the current position after
each paint. Closing a sheet releases its slot even if the PDF worker
has not finished its last request. The DOM remains in document order.

Wide scans can pass through the viewport faster than PDF.js can draw
them. An additional buffer can hold up to three landscape sheets within
an eight-million-pixel allowance. It keeps recently seen spreads when
you reverse direction. The estimate for each queued sheet is replaced
by its actual bitmap size. A change in zoom or display density therefore
does not count an old large bitmap at a smaller size. The ordinary
visible and pinch region is separate from this allowance.

### Local copies on a Mac

**Save PDF** downloads the original file, including while offline. The
optional Mac launcher adds **Open in Preview** and **Show in Finder** to
the library and reading menus. Build it into a new folder from the root.

```sh
bun run heavy bun apps/papers/scripts/package-mac.ts "$HOME/Downloads/Papers Mac"
```

Open `Open Papers.command` in that folder. Leave the window open for native
actions. This uses the same `http://localhost:4291` browser profile as the
regular preview. Stop a different preview on that port first. For an existing
install, finish any open draft, reload and choose **Library settings → Update
Papers** if offered. No library reimport is needed for an app update.
This build always uses the device library, even if the shell has a shared
API URL configured.

The launcher serves only the verified build on loopback. Its Mac-only route
accepts same-origin PDF bytes up to 128 MiB for the two native actions.
It creates a private copy in `~/Downloads/Papers PDFs`, reuses identical
copies and preserves edits made in Preview by picking a free filename.
These copies are independent of the library. Edits there do not sync back.
The browser download works without the launcher.

## Writing

Use **New note** in the library, or press **Shift N**. The first nonempty save
creates a standalone note in the current folder. The first line supplies the
initial cover title. Change it in **Paper information**. On a phone use
**Add → New note**. In a paper the same shortcut opens a note beside the
document, or over it on a narrow screen. Note links need the same library.

- Type `/` on a fresh line to insert a block or `[[` to look up a paper or
  note. Choose a suggestion to insert a regular Markdown link. **Paper
  information → Linked from** lists referring notes, excluding code examples.
- **Quote in note** and **Insert area in note** keep a link to the exact
  selection. Type `/highlights` on a new line or choose **Insert block →
  From highlights** to search all saved passages and areas. The current
  paper comes first. PDF crops store the file ID, page and rectangle.
- In Live, paste a web address over a selection to create a link. Use Source
  for ordinary replacement. Paste or drop an image into the text area, or
  choose **Insert block → Image**. PNG, JPEG, GIF and WebP are supported.
  A screenshot stays with its local draft until saved with the note. On
  save it becomes a paper attachment. Removing the Markdown reference
  leaves the saved file in the library, sync and backups. Before saving,
  transfer an image between notes in the same tab. After saving, its unique
  image reference works in the same library. Original Zotero image keys
  stay scoped to their paper. If draft storage fails, download the offered
  images as well as the Markdown before leaving.
- **Live** draws bullets, quotes, rules and emphasis while preserving the
  Markdown. **Source** shows the markup at all times. Preview typesets math and renders GitHub-flavored Markdown, task lists,
  tables and supported Mermaid diagrams locally. Click a diagram, table or
  equation block in Live to edit its source. Invalid input stays readable.
- **⌘ E** switches between writing and preview. **⌘ ⇧ Enter** expands the side
  editor. Use **⌘ S** to save, **⌘ Enter** to save and close, **⌘ F** to find
  text and **⌘ K** to insert a link. Use Ctrl in place of ⌘ on other platforms.
  The optional **Vim** toggle remembers the device preference. Try `i`, Escape,
  `hjkl`, `dw`, `u`, `:w` and `:wq`. In Normal mode, `zz` centers the current
  line and `yy` briefly highlights the copied line. The cursor is square in
  Normal and thin in Insert. Only a short horizontal step eases into place.
  Line jumps, repeated keys and reduced motion land immediately. Use `:q` to close,
  including an empty draft.
  Nonempty changes save as you close. The editor also offers a Markdown download.
- Local drafts are checkpointed while typing and saved after a 1.6 second
  pause. A draft remembers its last selection. **Saved** confirms a local write.
  The library's sync indicator shows transfer status separately. Resume
  interrupted drafts in **Highlights & notes** or the paper's Notes panel. Drafts belong to one browser profile.
  Save them before exporting. Keeping just the device copy risks losing work
  when browser storage is cleared.
- The original Zotero HTML is retained. The first edit starts from a Markdown
  conversion if that HTML still matches the imported text. Some styling may
  change. Local images use attachment keys, so keep the library export as
  well as individual Markdown files.

[CodeMirror 6](https://codemirror.net/docs/guide/) owns the selection,
change sets and local undo. [HyperMD](https://github.com/laobubu/HyperMD)
and Obsidian informed the source-reveal interaction. As in
[Lexical's editor state model](https://lexical.dev/docs/concepts/editor-state),
the rendered DOM is a view of the document. The editable representation is
Markdown in [Loro text](https://www.loro.dev/docs/tutorial/text). The installed
app includes the WASM runtime, [Pele](https://github.com/obsidianmd/pele) and
KaTeX. Rendering has no hosted dependency. No script, remote image or diagram
link from a note is required for editing.

## Storage and sync

For the local shared API, use `bun run dev:papers:shared` and open
[the app](http://localhost:5291). This starts local Workbench auth, D1 and
R2 on port 8896. Use a test account. Running `bun run dev:shared` instead
includes the other apps and uses port 8792. Set `SHARED_PERSIST_TO` to a
private absolute directory when rehearsing a migration.

The browser build only enables sign-in with an explicit `VITE_SHARED_API_URL`.
There is no production origin or route configured for Papers. The shared
server changes in this branch make the `papers` namespace available to web
sessions. Existing CLI scopes and namespace discovery stay separate.

1. IndexedDB holds a separate device-only library and per-account,
   per-origin libraries. Sign-in switches profiles. Export and import to
   deliberately copy data across. Signing out leaves the account's local
   copy on the device. Use a dedicated OS/browser account for private files.
2. `@zsh-eng/local-sync` handles local writes, the outbox, scope checking
   and sync v3. The eight tables are papers, editions, folders, links, marks,
   notes, noteHeads and positions. Window state, theme, visit history, object URLs and
   previews stay local. Attachments keep independent bookmarks. A visit never changes a synced reading position.
3. Large sources, text projections, original metadata and long notes are
   content-addressed blobs. A record contains a reference and any small
   preview. Bytes and availability use separate local tables. Transfers
   verify size and `xxh64`, and use `@workbench/file-batch` for small files.
   The local service accepts individual files up to 100 MiB. A paper can be
   listed while its files are still downloading. Export includes bytes for
   tombstones, so it waits for all referenced files.
4. Import stages verified bytes in bounded groups and adds records atomically.
   Duplicate IDs keep local edits and tombstones. A matching recovery
   can fill an empty edition when the Zotero key, paper and cached text
   agree and the synced attachment has no later edits. An older import can
   gain a short cover label or source evidence for the same recovered file
   if the underlying record is unchanged. Imports and exports wait for the
   initial record restore. Restored rows use wall time zero with the source
   modification time as counter. Enrichment uses a later seed counter
   while retaining the original record dates.
   An ordinary edit has priority over a restored row even if that browser was
   offline during import. Concurrent metadata edits use Workbench’s record-level
   conflict rule.
5. Each browser writes a separate `noteHeads` record per note. Small Loro
   snapshots fit inline. Large histories keep an immutable base file, append
   sealed update files and send small changes as a tail. Tabs sharing a writer
   compare revisions and retry a racing save. Devices merge histories by
   operation ID. Remote changes remap local undo, and edits never rewrite the
   creation row or resurrect a deleted note. Restore checks the full merged
   Markdown against its history. New note images use existing attachment
   rows and file transfers. The sync protocol is unchanged.
6. The service worker precaches the shell, reader, both PDF workers, character
   maps, fonts and math assets. It never caches the shared API. A new build
   waits for an explicit update. **Keep on device** asks for persistent storage.
   Papers verifies the stored asset list. Where Cache Storage cannot
   round-trip a response, the worker uses a versioned IndexedDB store for
   the same public assets. Browser storage can be lost. Keep an independent,
   dated export.

## Prepare a library

Close Zotero and the desktop app first. Use a complete local copy of the
personal Zotero data directory, including `zotero.sqlite` and `storage/`.
The tool refuses a live WAL or rollback journal and uses a read-only,
in-memory SQLite snapshot. Supply either or both sources. `--papers` points
to the desktop **data directory**, not its source checkout.

```sh
bun run papers prepare --zotero "$HOME/Zotero" --papers "$PAPERS_DATA" --out "$DEST/library.papers"
bun run papers verify "$DEST/library.papers"
bun run papers expand "$DEST/library.papers" --out "$DEST/reading-files"
```

Use a new output path for each run. Files are created owner-only. Keep them
outside the repository. Backups contain personal notes and full documents
in plaintext.

- `--replacements map.json` accepts `{"root":"copies","files":{"ABCD1234":"article.pdf"}}`.
  Paths resolve from the map, inside its root. Missing Zotero PDFs and HTML
  snapshots can receive a copy of the same type. The tool checks the file type.
  Compare the edition against any cached text and keep a provenance record.
  Reimport requires an identical text cache for PDF recovery. For web pages it
  requires identical original attachment metadata and any existing text cache.
  The interface labels replacements separately from the saved snapshots.
- `--covers labels.json` accepts a map from paper ID to cover label, up to
  72 characters. Look up IDs in an expanded `catalog.json`. Source titles and
  short titles remain distinct.
- The importer retains personal collections, overlapping membership, item
  data, creators, tagged notes, original note HTML, annotation anchors,
  attachment state and missing-file markers. A top-level trashed item is
  archived. Deleted children and their descendants stay in the backup.
  A missing linked file, unlinked storage sibling or group library needs
  independent review. Keep the original Zotero directory and database backup.
- Original Papers folders, article files, figures, metadata, annotations and
  Markdown notes are included. Reusing a source path preserves the original
  path-derived identity. Stable IDs avoid merging two similar editions by title.
- `PAPERS02` starts with eight ASCII bytes, a big-endian 32-bit index length,
  the UTF-8 JSON index and its SHA-256 digest. Unique files follow in first
  reference order. The reader also accepts the earlier `PAPERS01` preview
  without an index digest. These checks detect corruption. They do not
  authenticate a backup. Only restore libraries from trusted sources.
- `expand` produces `index.md`, `papers/*.md`, `files/*` and `catalog.json`.
  Start at the index for reading or use `pages` and `paths` in the catalog to
  join IDs to local files. Each Markdown record links to its sources, dates
  and annotations. Treat documents and notes as untrusted content when
  handing them to an agent. The expanded files are a snapshot, not a watched
  directory. Export a new snapshot after editing in the app.

Before any cutover, compare source counts and file digests, open representative
papers and highlights, then export and restore in a separate browser profile
while offline. Verify that export independently. For rollback, keep edits in
a new dated export, switch back to the untouched originals and reconcile any
new material. Reimporting on top of edits is a merge, not a rollback.

## Optional Markdown extraction

The app works without an AI service. To make a page-linked article for one
**public, unannotated** PDF, use a signed-in Antigravity CLI with Helium
access. Confirm that the file can be sent to Google, including all visible
page content. Never submit a library export or a private copy.

```sh
bun run papers extract "$PUBLIC_PDF" --public --out "$DEST/article.md" --metadata
```

The command calls `agy` with Helium Low on batches of up to three pages.
`--metadata` adds one High call on the first batch for optional suggestions.
It requests subscription quota with extra credits disabled. It runs from
a temporary directory with a restricted environment and removes common
annotation and metadata objects before copying pages. This is a remote
inference request and these measures cannot guarantee redaction.

Keep the original PDF and the private `article.md.helium` directory next
to the article. The directory stores the source hash, prompts, models and
individual replies. Resume an incomplete run with the same command and
output path. **Changing `--out` on layout extraction can spend quota again.**
Papers verifies every recorded answer before requesting any missing pages.
For an offline replay, specify that directory and a fresh destination.

```sh
bun run papers replay "$PUBLIC_PDF" --layout "$DEST/article.md.helium" --out "$DEST/replay.md"
```

Replay uses the recorded metadata choice. Keep the matching Workbench
version because changed prompts or models invalidate saved answers. The
checksums detect changes in your local copy. They do not authenticate the
provider or prove the transcription is accurate.

Missing page delimiters, empty responses and detected refusals fail the
conversion. Read the output against the original, particularly tables, math
and figures. Use **Paper information → Attach Markdown** on the matching PDF.
The app checks the source ID and page markers. It retains earlier versions
and asks for review before applying metadata. Plain Markdown is also accepted
without identity checks. A projection can contain mistakes or omissions.
Use the PDF for exact quotation and spatial anchors.

The extraction prompt asks for heading levels, one blank line between
paragraphs and figure rectangles for the printed page. Check each rectangle
visually. Within a page-delimited projection a line like
`![Pipeline diagram](papers-figure:120,90,590,895)` identifies top, left,
bottom and right on a 0–1000 scale. [Projection parsing](src/projection.ts)
checks bounds and page order. [Article figures](src/reader/figures.ts)
reserve the figure’s aspect ratio before drawing pixels from the matching
local PDF. Open a diagram to enlarge it or return to its source page.
Corrections can be attached as a new article version. The old version
remains selectable. The basic Markdown file references these figures, so
keep its source PDF alongside it.

[Table sizing](src/reader/tables.ts) measures column contents and gives
wide tables room beyond the body text. On narrow screens, only the table
scrolls sideways. [Article ink](src/reader/articlePen.ts) uses the shared
highlighter geometry and animation along the text’s actual line breaks.

### Repair a text layer against a scan

Use this for a single-column paper with existing OCR. Tables, figures,
complex layouts and scans without a text layer need the regular extraction
path. The local preparation step requires Poppler (`pdftotext` and
`pdftoppm`). Choose a new folder on private local storage.

```sh
bun run papers scan "$PUBLIC_PDF" --out "$SCAN"
```

Inspect **every JPEG and ocr.txt** before continuing. Text hidden in the
PDF may be present in the OCR. To exclude a right margin, prepare a fresh
folder with `--width <points>` on the scan command. It keeps that width
from the left edge of each sheet for both text and image. Confirm no
content was lost and no private material remains. Stop if uncertain.

```sh
bun run papers extract "$PUBLIC_PDF" --repair-ocr "$SCAN" --public --out "$DEST/article.md"
bun run papers replay "$PUBLIC_PDF" --repair-ocr "$SCAN" --out "$DEST/replay.md"
```

Only the first command above can contact Google. For each missing reply
it gives Helium Low one reviewed raster page and the matching numbered
OCR. It never gives the agent the input folder. This mode does not request
metadata. [Scan preparation](scripts/scan.ts) records the source ID and
input hashes. Keep the entire folder with the original PDF for replay.
The local reply files contain prompts, responses or errors and may include
the paper text. Replay requires no model, network or Poppler. A fresh run
in a new folder may give different results.

[OCR checks](scripts/ocr.ts) require exact, unambiguous local corrections
and retain the original line order. Only short edge lines with a separate
page number may be dropped. Check the reported omissions, word joins,
continued notes, number changes, names, punctuation and emphasis against
the scan. A numbering warning may be a legitimate chapter restart. A word
split across two sheets goes on the second sheet. A refusal, damaged
record or invalid patch stops conversion. Inspect the reported sheet and
its reply file. Never treat a partial run as a completed article.

Both extraction modes leave `request.pending` while a request is in
progress. An interrupted request can still count toward quota. Check
that both Papers and `agy` have stopped. Inspect the named reply and any
`<filename>.<uuid>.tmp` siblings before moving a stale marker outside the
directory. Keep a private backup. A failed or invalid reply stops the run.
Papers never automatically retries a refusal.

If only a temporary reply exists, Papers stops before sending any more
pages. With the final name still free, restore a single complete temporary
record to its original name (for example, `reply-4.json`). Keep its bytes
unchanged. Use offline replay to check a complete set. If the outcome
is uncertain, stop and retain the evidence.

If the layout reader reports multiple links, first confirm that no
process is working in that directory. Use
`ls -li` to verify that the temporary sibling and the final file in that
directory share the same inode. Remove only that redundant temporary
link. Keep all other files intact.

## Verification and dependencies

Run the following from the Workbench root. The shared tests need the local
ports listed in the [server guide](../sync-server/README.md).

```sh
bun run heavy bun run check
bun run heavy bun run test:papers
bun run heavy bun run build:papers
bun run heavy bun run test:papers:e2e
bun run heavy bun run test:sync-server
bun run heavy bun run build:sync-server
bun run heavy bun run test:shared:e2e
```

With the preview running, measure a local open from a cover click to the first
frame containing both the PDF canvas and selectable text.

```sh
bun run heavy bun run kit time http://localhost:4291/ --disk --desktop --size 1440x990 \
  --before apps/papers/e2e/kit/import.ts --steps apps/papers/e2e/kit/open.ts \
  --out /tmp/papers-open.json --trace /tmp/papers-open.trace.json --runs 9 --warmup 1
```

The default input is [a synthetic PDF](e2e/sample.ts). For zoom traces
substitute [zoom.ts](e2e/kit/zoom.ts) as the steps, use a PDF with at least
six pages and set `--runs 1 --warmup 0` to measure one gesture sequence. For scroll traces use [scroll.ts](e2e/kit/scroll.ts) with
a local library large enough to fill the scroll distance. Set
`PAPERS_KIT_VIEW=list` to exercise the table. Inspect presentation using
`bun run heavy bun run kit frames /tmp/papers-open.trace.json --out /tmp/frames.png`.
Compare continuous movement separately from the idle wait for detail.

For a real library run, set `PAPERS_KIT_INPUT` to a local backup and
`PAPERS_KIT_TITLE` to a paper's full title. Optionally set
`PAPERS_KIT_PAGE` to require that particular saved page to appear. The
measurement ignores hidden neighbors and accepts an empty text layer on
a scan. Keep outputs private.

On an Apple M1 Pro running macOS 27.0.1 and Chromium at 1440 × 990 with
a device scale factor of 2, nine warm opens of an 11-page text PDF in a
506-cover library took a median of 75.1 ms and a p95 of 83.8 ms. Five warm
opens of page 5 in an 11.7 MB scanned book took a median of 2,811.2 ms
with concurrent rendering and 618.4 ms with page priority. These local
measurements include parsing, rendering the requested page and creating
its text layer. They start after import and exclude installation and
remote file transfer.

| Production build group          |     Bytes | gzip bytes |
| ------------------------------- | --------: | ---------: |
| Initial JS and CSS              |   414,060 |    127,513 |
| Additional JS and CSS           | 2,651,132 |    891,745 |
| PDF parser and renderer workers | 1,393,281 |    430,179 |
| PDF resources excluding WOFF2   | 3,379,471 |  2,045,799 |
| Loro WebAssembly and loader     | 2,496,130 |  1,035,563 |
| Service worker                  |    52,664 |     17,212 |

Sizes are sums of emitted files, compressed individually at level 9. The full
static build, including remaining fonts, icons and manifests, is 11,818,255
bytes. Offline installation precaches lazy chunks too. External runtime
dependencies including resolved transitive and optional packages on this
Mac occupy 160,699,205 bytes across 46 packages. The CLI-only `pdf-lib` and `linkedom` trees add 25,504,956 bytes
across 25 packages. These are file sizes before shared-store deduplication.

- The [PDF runtime](../../packages/pdf-runtime/index.ts) loads PDF.js and its
  two workers at the same compatibility level. The view and page
  components own virtualization, positions, zoom, ink and selection.
  Browser tests exercise offline worker rendering, the fallback path,
  cross-line selection after zoom, pan, interruptions and a known-color crop.
- PDF selection uses [TextGlide](https://github.com/exezbcz/textglide) 0.1.1
  by Ondřej Pulc, under the MIT license. The build includes its copyright and
  permission notice in `textglide-LICENSE.txt`. Upgrade the engine and selection
  adapter against the same test pages. Scans need area selection.
- CodeMirror and its Vim extension handle text editing, navigation, selection
  and undo. The [cursor layer](../../packages/markdown-editor/cursor.ts) is
  shared with Damai and Med. The Live renderer in [live.ts](src/notes/live.ts) uses the same
  Lezer tree. [Pele](https://github.com/obsidianmd/pele) handles supported
  Mermaid diagrams. The test suite covers malformed input, offline rendering,
  draft recovery, paste, undo and concurrent edits with delayed files.
  [replica.ts](src/notes/replica.ts) stores Loro updates inside Workbench’s
  existing sync rules. A second editor document format would require another
  round trip for every imported or downloaded Markdown note.
  [Note simulations](tests/note-convergence.test.ts) cover offline writers,
  duplicate heads and archive restore. To replay a schedule, run
  `PAPERS_NOTE_SEED=8501 bun run heavy bun run test:papers tests/note-convergence.test.ts`
  from the repository root. Use `PAPERS_NOTE_CASES=64` for a wider sweep.
- The [shared reader](../../packages/markdown-reader/README.md) handles Markdown
  in articles, notes, live blocks and OCR checks. Papers sanitizes imported
  HTML with DOMPurify and typesets formulas with KaTeX.
  The tests cover inert HTML, text offsets and offline math. Reading order in
  a raw PDF text layer can still be imperfect.
- The library format is a narrow, uncompressed record stream. About 100 lines
  in [archive.ts](src/archive.ts) own framing, validation and version compatibility.
  The tests cover damaged inputs, the first preview format and an offline
  export and restore. There is no general archive extraction or remote URL fetch.
