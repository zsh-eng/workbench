# Reader

This reader has a small reader-side content pipeline before content reaches `pagination-v2`.

## Why the pipeline exists

- We load EPUB chapter files from IndexedDB-backed storage and normalize embedded resources before pagination sees the content.
- We keep `canonicalText` derived from the base chapter HTML, before highlight markup is injected.
- We inject highlights into the HTML before parsing it into pagination blocks so the rendered DOM, the parsed block structure, and the user's selection/highlight interactions all flow through the same representation.

That split gives us stable text offsets for highlight storage while still letting the rendered page include highlight markup.

## Pagination model

The reader uses real pagination rather than approximate locations. Every loaded chapter is parsed into blocks, converted into prepared text segments, and laid out against the current font, viewport, and spacing settings. This gives us precise page and spread counts, fast page-number jumps, and stable navigation once pagination is complete.

That precision has a cost. The engine has to translate between rendered selections, highlight offsets, fragment targets, content anchors, chapter-local pages, and global pages. Readers that use approximate locations can treat navigation as a lighter-weight scroll/location problem; this reader pays more up front so later movement through the book can be exact.

The tradeoff is usually worth it on modern devices, but it shapes the rest of the architecture: pagination is isolated in a web worker, source data is cached aggressively, and the worker is scheduled so navigation stays responsive while expensive relayout work continues in the background.

## Worker scheduling

`pagination-v2` runs inside a dedicated web worker so expensive pagination work does not block React or the browser's main UI thread. The worker is still a single JavaScript event loop, though, so long synchronous jobs cannot be interrupted in the middle. To keep latency low, the engine exposes pagination work as resumable jobs that can be stepped by the worker scheduler.

The scheduler treats work as different priorities:

- navigation commands (`nextSpread`, `prevSpread`, `goToPage`, `goToChapter`, `goToTarget`) are user-priority work and should feel immediate;
- layout commands (`init`, `updateChapter`, `updatePaginationConfig`) can produce new page geometry and may take longer;
- background chapter additions are useful for completing the book, but should not delay interaction.

This job scheduling bears a passing similarity to React Fiber: split expensive work into units that can yield, resume, and be superseded. After each step, the worker can process newer commands, discard stale queued work, and run higher-priority navigation before returning to lower-priority relayout. Relayout jobs process chapters incrementally, usually in a middle-out order around the current anchor, so the visible area becomes correct before distant chapters finish.

Epochs keep events from old layout work from overwriting newer results on the main thread. Coalescing prevents repeated config changes or repeated navigation commands from forcing the worker to finish work that no longer matters.

## Reading fonts

`src/lib/reading-fonts.ts` lists the fonts in Appearance → Type. Each has one CSS font-family list that the worker measures and the page renders, so the two lay text out alike. Name every family and end with a generic family. System uses `system-ui, sans-serif` throughout. On a Mac, Chromium previously drew System and Source Sans in the same bundled Source Sans 3 face. With native System at 18 px, “A new day begins with reading the morning papers and having a coffee.” measured 572.156 px in Chromium and 572.152 px in its pagination worker. Across regular, semibold, bold and italic samples from 14 to 32 px, the largest differences rounded to 0.02 px in Chromium and 0.01 px in WebKit. Keep optical sizing on auto.

The browser may hide installed fonts. A local canvas check compares Seravek against a monospace fallback when the list opens or a saved book needs it. If unavailable, the book and the selected tile use Source Sans. The saved Seravek ID survives so it can be used again when available.

A bundled family (`@fontsource`) is imported twice with the same subsets and weights: in `main.tsx` for the page and in `pagination-v2/worker/fonts.ts` for the worker. The worker loads only the families the reading font names: the Library warms it with the saved font, and each `init` or `updatePaginationConfig` waits for its font before layout. The service worker precaches the Latin faces of Lora, the default reading font, and of the interface fonts (DM Sans, Inter and EB Garamond, so Garamond too). The other faces and subsets download when text first uses them and stay in its `reader-assets` cache, so a font works offline once it has shown online. Source Sans 3 and Atkinson ship with the app and load on demand. Once the Library has painted, the worker warms the saved font so it is available offline. The other fonts download when they are chosen, or when Appearance → Type first draws their tiles. Nothing warms them earlier through `document.fonts`: a font load the network holds keeps `document.fonts.ready` waiting, and the Library and the Reader wait for it before they show.

The Debug-only `?font=<id>` parameter lays a book out in a reading font without saving it; `reader-fonts.spec.ts` uses it.

## Justified text

Appearance → Layout → Justify sets text flush to both margins. It starts on for a screen whose short side is at least 600 px, a tablet or a desktop, and off for a phone, whose line holds too few words for its spaces to stay even. `textAlign` holds the choice: a saved `left` without `textAlignChosen` is the old default, not a choice. A left-aligned page never hyphenates.

`layout-text-lines.ts` breaks a whole paragraph at once, in the manner of TeX: of all the ways to break it, the one whose word spaces stay closest to natural, tried with no hyphens first. A paragraph it cannot set, such as one with a word wider than the column, stays ragged. It does no measuring of its own, so it costs less than left-aligned text: on a 2,000-page book at iPad width, layout takes 625 ms against 905 ms, and full pagination takes 10.4 s against 10.8 s.

The text never changes. A hyphen break is a cursor inside a segment, and the hyphen exists only in that line's rendered fragment, so saved places, highlights, copy and search see the book's own text. A saved place stays valid when lines move, as it does when the font changes, and Justify needs no cache bump: laid-out pages are never persisted.

`shared/hyphenation.ts` loads Liang's TeX patterns from the `hyphen` package, for the book's `dc:language`, before layout, so a page never reflows when they arrive. English patterns are precached; another language downloads with its first book into `reader-assets`. Layout waits 1.5 s for them, and past that, or offline, the book is justified without hyphens until its next layout. These chunks are why workers build as ES modules: a classic worker would carry every language in one file.

The worker's widths come from canvas, which can differ from the page by up to about 3 px on a line. Each justified line renders as a `nowrap` block with `text-align-last: justify`: the worker's word spacing stops 3 px short, and the browser closes the rest, so a line ends on the margin in every font. `test/e2e/kit/reader-justify-metrics.ts` prints the word-space ratios and edge error of the pages it turns through.

## Running heads and folios

`PageFurniture` sets running titles and page numbers as a printed book does, in the book's own type, size and ink. Titles are italic, as in Howards End: every face Reader offers has a true italic, where small capitals would be the browser's shrunken capitals in all but Iowan. Numbers use old-style figures where the face has them (Iowan) and its lining figures otherwise. `page-furniture-layout.ts` decides where they go. One page has its number centred at the foot and no title. Two pages on a tablet read as an open book: the titles above, with the numbers at the outer corners of the same line. Two pages on a computer stand taller, so their numbers sit centred at the foot, where each page ends. The left title is the book's, the right the chapter's, and a chapter's opening has none. The chapter title is only ever the contents' label, so a file the contents does not list takes the book's title rather than an invented one. A cover or full-page plate stays bare. Titles follow Appearance → Titles on two pages; numbers follow Page numbers and wait for pagination to finish, because they change until then.

Each row sits half a line clear of the text. The layout (`resolvePageBlock` in `use-paginated-reader-layout.ts`) counts the rows with the text as one block: the text takes whole body lines within the device's margins, and the block is centred on the screen, measured from its edges, a hair above the middle (48 / 52). A printed page keeps a deeper foot, but a screen is seen whole, where that reads as empty space. A tablet's two pages have a gap as wide as their outer margins, as a screen has no spine. The rows and the text may lie under the reader's bars, which are frosted and show on request: a `:has()` rule in `App.css` fades each row while its bar shows, with no render of the spread. The rows belong to the spread, so they turn with the page. Scroll mode has neither.

## Two pages as an open book

With two pages, `layoutTheme.bookRhythm` sets text as a book does. Paragraphs run solid with a first-line indent in place of the gap, so the lines sit on one grid; body text after a heading, quotation or image snaps back to that grid, so baselines match across the gutter. A paragraph leaves no first line alone at a page's foot and no last line alone at a page's head, so a page may end a line or two short. Leading is 95% of the reader's Line height, because two pages make shorter lines, and a folio sits under the page's last possible line. A book's own styles keep their margins and indents, with Book styles on, less the side margin its body text shares: converters such as Calibre give every paragraph one as a page margin, and Reader draws its own (`publisher-page-margin.ts`). A quotation set wider than the body keeps the difference. One page keeps its paragraph gaps. Scroll mode shares the layout of the pages it replaces, so changing mode never reflows the book.

## Chapter images

Tap a figure to enlarge it. Swipe sideways through the chapter, double-tap or pinch to zoom, and drag vertically at fit size to return to the book. The page and scroll position stay fixed. `ChapterLightbox.tsx` identifies an image by chapter and block, including repeated uses of one asset. It reads the current and adjacent originals through the same deferred image provider as the book. When the selected figure is on another page, the viewer fades back to the starting figure.

## Highlighter pens

Appearance → Paper → Highlights, and Settings → Highlights, draw highlights with a pen, as [Highlighters](https://github.com/JaceThings/Highlighters) (MIT) does: the nibs stand as pens in a tray, the chosen one lifted (`marker/PenArt.tsx`), the marks are words drawn as each mark, and a few words of a page show the choice in every colour. Nib shapes a stroke's ends: Plain, the pen with its cap on, is the app's own fill and bands; Chisel slants the ends about 12°, as Highlighters' own page draws them; Bullet rounds them and Fine leaves them nearly square. Mark says where the stroke lies: over the words as a Highlight, or as a narrower band of ink, a core an eighth of the line high with 2 px of wet ink either side, on the foot of the letters (Underline) or through their middle (Strike). A band is a step deeper than a fill, toward each colour's full-strength ink (`--{colour}-line`, `index.css`). On paper without grain a pen's strokes are drawn under the text by the pen in `@zsh-eng/text-highlighter/pen`, which `marker/MarkerStrokes.tsx` hands the marks' boxes, and the marks keep their place in it for selection and the highlight tools; on paper with grain (Debug) a pen's highlight is pigment in the sheet (`paper/PaperMarks.tsx`). The choice is this device's, kept with the paper (`paper/paper-preference.ts`). Each stroke is a clip-path outline over its ink and a cached streak tile, with no filter, mask or blend mode, so a page turn costs about what a plain page does. A highlight made on the page sweeps on line by line, and one deleted is wiped away, last line first. A highlight gone to from Notes or the Highlights page sweeps on again where it lands (`marker/retrace.ts`). Reduced motion stops every sweep.

## Paper and the page curl (Debug)

With Debug mode on, Appearance → Layout → Page turn chooses Slide, Curl (the leaf) or First curl, Paper chooses Plain, Fine or Laid grain, and Ink chooses where the text sits in that grain (`paper/`). With the leaf, Hold chooses Anywhere or At the edge, and Book edges shows the book around the page. In Debug mode, `?turn=`, `?paper=`, `?ink=`, `?nib=`, `?mark=`, `?grip=`, `?block=` and `?showThrough=` set the same choices for one visit without saving them, for checks and tests (`reader-page-curl.spec.ts`). A curl runs only on a touch screen, one page at a time, with page animations on and reduced motion off; otherwise the slide stays. Its code loads only once a curl is chosen (`paper/PaperTurn.tsx`, from `SpreadStage`), and the ink and pigment passes only with grain, so the slide's Reader carries none of it. The study behind the leaf is in `docs/page-turn-study/`.

The leaf (`curl`):

- `leaf-physics.ts` simulates the page's cross-section as a strip from the spine: 24 segments with length constraints, bending stiffness, air drag, a soft landing and a self-floor for the part turned over. Held, the paper takes a set, so it does not snap open when let go.
- `sheet-frame.ts` lays the strip over the page. Paper bends without stretching, so the bent page is developable: straight along rulings that meet at an apex on the spine's line, beyond the page (a cone, after Hong, Card and Chen). One frame, the section's direction and curvature at the grip, serves the gesture, the renderer, the shade and the clip. Held at the middle of the edge the apex is far away and the leaf rolls straight; held at a corner and pulled across, it comes near and the corner folds on the diagonal. The spine is a ruling, so it stays flat. `holdAngle` keeps the apex clear of the page, so a mid-edge grip can hardly turn the fold.
- `hooks/use-leaf-turn.ts` owns the gesture. With Hold anywhere, the finger keeps the paper point it took, carried round the hand's roll, and the fold turns to lie across the pull; it straightens as the leaf falls. A grip far inside the page folds the outer part over it. A touch near a corner may pull steeply. Hold at the edge is the first leaf, the fore-edge carried ahead of the finger. Let go, the page falls under the phone's gravity, which leans away from a hilltop on either side, so a page let go about 40% of the way, or flicked, turns, and a shorter one falls back. A touch on a falling page catches it where the finger meets it and swings it about the spine. Taps push the fore-edge with the same physics. Held anywhere, a backward turn has the last page by its edge, which comes over ahead of the finger until it reaches it; the fold lies across the pull, and the part held lies down last. The screen's right edge, the book's fore-edge, takes a page too, unless the browser can go forward from there; the left edge stays the system's. A turn navigates when the page has gone, so saved places are the same as for a slide.
- `leaf-renderer.ts` draws the lifted part with WebGL from a raster of the page, in room light with no highlight: each segment of the strip is a flat facet of the fan, bent about its ruling. The back is the same grain, the front's ink faint through it in its colours, warmer where light comes through. On dark paper, which reflects too little to show a bend, the leaf shows by a faint sheen that grows as it turns from flat, a back a shade lighter than its face with the print's ghost, and a light cut edge. The cut edges draw as a rim 0.9 px thick that reaches a little past the face, so the leaf shows its edge as it lifts. The shade under the leaf is the share of the room's light the leaf hides, worked out across the fold; a cone scales its section about the apex, which keeps those angles, so one shade serves every ruling. The leaf near the stack takes the same shade, so it leaves the live page without a seam.
- `BookBlock.tsx` shows the book around the page with Book edges on: the unread leaves' fore-edge as a band at the right that narrows as you read (about 0.1 mm a leaf), and the read stack, off the screen beyond the spine, shading the gutter more as it grows. The leaf is the page less that band, so it lands on the stack's edge.
- `paper/use-leaf-curl.ts` keeps the live page up to the lift line, clipped there with `clip-path`, prepares rasters while the reader rests, and lays out each layer during a turn.

The first curl (`curl-v1`) is kept to compare: `curl-geometry.ts` bends the page round a cylinder held at the swipe's offset (after Hong et al.) and `curl-renderer.ts` draws it with a glossy roll and analytic shadows; the swipe hook owns its gesture.

- `page-raster.ts` paints the laid-out page into a canvas from `Range.getClientRects()` and computed styles, so it needs no second layout. It paints with the canvas in the document and the page's font smoothing: a detached canvas smooths text as the platform does, which on macOS is heavier than the page's `antialiased`, and the words on the leaf turned bold. Rasters are keyed by content, theme, grain, ink and highlights.
- `PaperMarks.tsx` and `pigment-renderer.ts` draw highlights as pigment while the paper has grain. Each highlighted line is one stroke, drawn in WebGL and multiplied into the sheet under the text (screened on dark themes): dye that deepens where it pools, soft uneven edges that soak into the page's own grain, streaks along a marker's stroke and a chisel slant at its ends, and a faint tide line. The marks stay in the page with a clear fill, so selection, hit-testing, the highlight tools and stored offsets are unchanged; without WebGL they keep their fill. The page raster copies the strokes, so the leaf carries them, and the back shows them through.
- `paper-grain.ts` builds each grain as an SVG `feTurbulence` tile, used as a CSS mask over a theme colour from App.css. With ink `in` the paper, App.css lays the grain over the text, multiplied on light themes, and thins the ink on the tooth with a `lighten` layer in the paper's colour. With ink `gl`, `PaperInk.tsx` rasters each page's text alone and `ink-renderer.ts` soaks it into the grain with WebGL; the live text turns clear under it and keeps selection, links and search.
- `use-page-feel.ts` adds a haptic tick when a turned page lets go (Android's vibration, or iOS 18's native switch) and an optional rustle from shaped noise in Web Audio.

## Full screen while reading

On an installed Android app, opening a book hides the system bars with the Fullscreen API (`reading-fullscreen.ts`). Chrome leaves full screen when the app stops, and only a gesture can ask again, so the next tap on the page goes back, and a swipe does when its page lands. The tap still does its usual work. Android's back gesture leaves on purpose: `fullscreenchange` with no hidden page around it. Taps then leave the bars alone, and the header's button, the Appearance switch or opening a book asks again. A hidden page draws no frames and `fullscreenchange` waits for a frame, so Android's exit can report after the app is back; the code tells the two apart from `visibilitychange`, in either order.

## Scroll mode

Appearance → Layout → Reading view chooses Pages or Scroll, for every book on the device; a book read in scroll mode reopens there, at the same line. Scroll mode shows one chapter as a vertical column (`scroll/`).

On touch screens, drag up to see the page count. Another 80 px of travel past the preview starts the pull. Release when the prompt says **Release to scroll**. Choose **Switch back** in the toast to return to pages at the current passage.

Select the first or last line and tap **Extend selection**. Reader selects through the previous or next sentence boundary in one step and moves the passage into view. A saved mark returns to the page where it ends. Dismissing the selection returns to the original page. Both layouts use the same pen and mark.

- The engine builds the column from the chapter's paged layout (`shared/layout-column.ts`), so lines break exactly as on the pages. Each page's start is a column offset, and its anchor comes from `pickAnchorForPage`.
- `ScrollStage` positions rows at exact offsets and mounts only the rows near the view. Long blocks split into chunks of 8 lines. The rows of a text selection stay mounted.
- Pages → Scroll opens at the current page's offset. Scroll → Pages snaps to the page at the reading line, one third of the way down the screen. An immediate **Switch back** undoes the pull and restores the original page. In a two-page spread the page also slides to its place on the left, and the column fades out so the facing page fades in.
- History keeps a line from scroll mode as an exact place (`exact` on the visit). A page's own anchor is a line from its middle, so without the mark such a line would reopen at the page's top.
- The settled scroll position goes to pagination as a linear move, so checkpoints and reading sessions follow it. Highlights resolve against a one-page spread of the whole column and save the same offsets as on a page.
- `?scrollWindow=off` mounts every row, for comparing frame times.

## High-level stages

1. `Book -> ChapterEntry[]`
   We derive spine-aligned chapter metadata used by navigation and chapter loading.

2. `Chapter file -> base chapter content`
   We load a chapter file, process embedded resources, extract the body HTML, and derive canonical text.

3. `Base content + highlights -> decorated chapter artifact`
   We inject highlight markup into the HTML, then parse that highlighted HTML into pagination blocks.

4. `Decorated artifacts -> pagination feed`
   We initialize pagination with the first available chapter, stream the remaining chapters as they load, and send targeted chapter updates when highlight decoration changes a chapter's blocks.

5. `Pagination commands -> scheduled worker jobs`
   We enqueue init, chapter updates, config updates, background chapter additions, and navigation commands into the worker scheduler. The scheduler steps the highest-priority available job and yields back to the event loop between chunks of work.

## Cache ownership

The Reader cache has four owners under `data/reader-cache/`:

- `cache.ts` loads normalized content and builds decorated artifacts.
- `queries.ts` defines cache keys, reads, and retention settings shared by prefetch and active reading.
- `hooks.ts` connects those queries to React and schedules chapter artifact loading.
- `prefetch.ts` warms the same queries from Library interactions.

## Invalidation rules

- `bookId` or `book` change:
  Reload base chapter content and reinitialize pagination.
- highlight data change:
  Re-run only the decoration stage for already loaded chapters, then update pagination for chapters whose highlighted HTML changed.
- pagination config or spread config change:
  Pagination handles relayout itself. Reader-side chapter content does not reload.

## Search

Search runs over canonical chapter text, the same coordinates highlights and
notes use, so a result stays correct when the type changes and pages move.

- `search/search.worker.ts` holds the book's text and searches it chapter by
  chapter, yielding every 8ms. It starts at the reader's page and wraps round
  the book, so when it stops at 1,000 matches it keeps those nearest the
  reader. It sends the first match at once, then progress. A newer query or a
  cancel stops the old search.
- The worker starts once the book has settled and the page is idle. The text
  goes over a chapter at a time in idle moments, and the worker folds the
  whole book in the background (about 25ms for 2.6 million characters on a
  laptop), so the first search only has to match. Nothing is searched until
  search opens.
- Every keystroke searches. Matching is `String#indexOf` over the folded
  text, which covers a 2.6-million-character book in 0.1–5ms, so there is no
  index: a trigram index answers three or more letters in microseconds but
  takes 60–200ms and about 10MB to build and does nothing for the first two
  letters, and a suffix array takes seconds. The list keeps the last query's
  results until the new query's first arrive, so typing never blanks it.
- `search/search-text.ts` folds case, accents, curly quotes and invisible
  characters, and maps folded matches back to canonical offsets. Most text
  folds one to one, so the map keeps only the places where it does not.
- `goToTextOffset` and `locateTextOffsets` in `pagination-v2` turn an offset
  into a page. Locating covers only the results shown and the first few from
  the reader's page, so a long result list does not hold up page turns. A
  step from the reader compares pages within a chapter, because book page
  numbers move while earlier chapters are still being laid out.
- `search/search-marks.ts` marks the matches on the pages in view with the
  CSS Custom Highlight API, without changing the page's DOM.
- Searching never moves the page or the reading checkpoint. Opening a result
  is a `search` jump, so the history strip leads back.

## Reader diagnostics CLI

Use the reader diagnostics CLI when investigating pagination or rendered-layout
drift against an EPUB file without importing it into the library:

```bash
bun run diagnostics:reader -- \
  --epub "/absolute/path/to/book.epub" \
  --from 1 \
  --to 50 \
  --out diagnostics/book-pages-1-50.json
```

The command starts the local dev server, opens `/diagnostics/reader` in
Playwright, loads the EPUB as an in-memory diagnostic EPUB, waits for pagination
to finish, and scans the requested pages with the default mobile Iowan
diagnostic profile. It exits with code `0` when all scanned pages pass and code
`1` when any reader invariant fails, so the command can be used in automated
checks.

Useful options:

- `--from <page>` / `--to <page>`: scan a global page range.
- `--chapter <index>`: scan a zero-based chapter index instead of a page range.
- `--stop-on-first-failure`: stop after the first failing page.
- `--out <path>`: write the compact JSON report.
- `--dump-out <path>`: write the first failing Reader Page Debug Dump.
- `--dumps-dir <path>`: write one full Reader Page Debug Dump per failing page.
- `--pages-from-report <path>`: rescan the failed page numbers from a previous report.
- `--headed`: run the browser visibly when inspecting behaviour.

### Diagnostics startup notes

For large EPUBs or while debugging startup, it is often more reliable to start
the dev server yourself and tell the CLI to reuse it:

```bash
bun run dev -- --host 127.0.0.1
```

```bash
bun run diagnostics:reader -- \
  --epub "/absolute/path/to/book.epub" \
  --no-start-server \
  --timeout-ms 120000 \
  --out diagnostics/book.json
```

Use this path when the wrapper times out waiting for
`http://127.0.0.1:5173/diagnostics/reader`, when Vite chooses an unexpected
port, or when you want to run several scans against the same server.

On macOS, Playwright Chromium may fail inside the filesystem sandbox with a
`MachPortRendezvousServer ... Permission denied (1100)` error. Run the
diagnostics command with the normal escalation path when that happens; the
failure is a browser launch permission issue, not an EPUB parsing failure.

The CLI prints its JSON report at the end of the scan. For large books, a quiet
terminal usually means the EPUB is still being transferred, loaded, paginated,
or scanned. `--out` and `--dumps-dir` are written after the scan returns, so use
a larger `--timeout-ms` such as `120000` before assuming the command is stuck.

The diagnostics payload should send EPUB bytes as a `Uint8Array`. Avoid
converting large EPUBs with `Array.from(epubBytes)`, which materializes one
JavaScript number per byte and can make large-book scans appear to hang before
the reader receives the file.

### Failure snapshot workflow

First, scan the suspicious range and snapshot every failing page:

```bash
bun run diagnostics:reader -- \
  --epub "/absolute/path/to/book.epub" \
  --from 1 \
  --to 50 \
  --out diagnostics/book-before.json \
  --dumps-dir diagnostics/book-before-dumps
```

The compact report tells you which pages failed and why. The dump files in
`diagnostics/book-before-dumps/page-0002.json` and similar paths are full Reader
Page Debug Dumps for the failing rendered pages. Use those dumps as the concrete
evidence while changing pagination or rendering code.

After making a fix, rescan the same failed page numbers from the previous report:

```bash
bun run diagnostics:reader -- \
  --epub "/absolute/path/to/book.epub" \
  --pages-from-report diagnostics/book-before.json \
  --out diagnostics/book-after.json \
  --dumps-dir diagnostics/book-after-dumps
```

If the fix worked, `diagnostics/book-after.json` should report zero failures.
If failures remain, compare the before/after reports and the before/after Reader
Page Debug Dumps for the affected pages.

## Performance Optimization

See [Reader performance](PERFORMANCE.md) for the current startup metrics,
controlled normal/4x results, critical-path findings, and benchmark procedure.

Reader startup used to be dominated by materializing the source HTML. On slower Chrome on Android (Poco F3), opening a large EPUB spent most of the source time inside `Blob.text()`. This is less visible on faster devices like the iPhone 15 Pro Max or MacBook Pro M1 Pro.

The fix is to split reader startup into two caches.

Idea 1: A durable cache stores normalized chapter body HTML and canonical text. It is local-only, versioned, and rebuildable from the EPUB files. This removes repeated blob reads, embedded-resource normalization, image-dimension injection, body extraction, and canonical-text parsing from the steady-state open path. Work that depends only on the EPUB contents should happen when the EPUB is processed, not every time the reader opens.

Idea 2: Use React Query for a "hot cache". Reader startup data is expensive, and body cache rows, current checkpoint, highlights, and derived chapter artifacts all benefit from `QueryClient` deduping and reusing memory. When the queries are warm, the reader avoids the IndexedDB hop entirely.

Idea 3: The `<Library>` prewarms the path users are likely to take next. "Continue-reading" books are fetched into memory, and hovered/pressed/focused book cards warm themselves before navigation. Even long books often have only 1-6 MB of chapter HTML, so the memory tradeoff is reasonable. In the best path, the reader opens with the body, checkpoint, highlights, and derived artifacts already in memory, so the source wall time falls effectively to zero and the remaining work is the pagination worker itself.

Idea 4: Precompute cautiously. Some derived artifacts can be prepared before the reader route opens, including highlighted chapter HTML and parsed pagination blocks. This can make the open path very fast, but background CPU still competes with active reading and library interaction. Background preparation should therefore be limited to likely-next books or likely-next chapters, and it should back off when the user is interacting.

The larger goal is to hide latency in layers: cache EPUB-derived HTML durably, keep likely reader inputs hot in memory, feed the worker as soon as the first chapter is available, and let the scheduler prioritize visible navigation over full-book completion.

## Firefox Pagination Performance Notes

Firefox has a specific slow path in full-book pagination that is much more visible with web fonts than with system fonts. The clearest example so far is _The Way of Kings_ with EB Garamond enabled. Chrome completed the prepare stage in about 940ms, while Firefox took about 13.9s on the same book. The source load, visible-first-page time, cache behavior, and layout time were not the bottleneck.

Representative measurements:

| Browser/font       | Prepare total | Pretext time | Other prepare time | Prepare calls | Cache misses | Layout total | Pagination total |
| ------------------ | ------------: | -----------: | -----------------: | ------------: | -----------: | -----------: | ---------------: |
| Chrome / Garamond  |       940.1ms |      847.6ms |             81.7ms |        16,873 |       15,492 |      565.9ms |         1506.0ms |
| Firefox / Garamond |    13,916.0ms |   13,776.0ms |            134.0ms |        16,873 |       15,484 |       55.0ms |       13,971.0ms |
| Firefox / Iowan    |      1909.0ms |     1769.0ms |            133.0ms |        16,873 |       15,484 |       72.0ms |         1981.0ms |

The cache numbers are nearly identical between Chrome and Firefox, so this is not primarily a prepared-text cache hit/miss problem. The workload is also not dominated by one bad paragraph: the slowest individual `prepareWithSegments` run was only tens of milliseconds, and many slow runs were short strings. The cost is distributed across thousands of ordinary prepare calls.

Deep primitive profiling pointed at canvas text measurement rather than segmentation. In the slow Firefox/Garamond run, almost all pretext time was inside `measureText`; `Intl.Segmenter` word and grapheme work was small by comparison. Switching Firefox to Iowan or a monospace/system font brought prepare time back near the low-single-second range, which suggests the expensive path is tied to worker canvas measurement with loaded web fonts.

A stripped-down Playwright repro narrowed the browser behavior further. Measuring many strings with a single stable canvas font is fast in Firefox. The slowdown appears when the worker has multiple `FontFace` rules registered, especially @fontsource unicode-range slices, and the measurement loop repeatedly assigns `ctx.font` before short batches of `measureText` calls. That resembles pretext's internal pattern: each `prepareWithSegments(text, font, ...)` call sets the shared measurement context's font before measuring that text's segments.

On one local run, the default repro measured 1000 calls with the app-like font set:

| Case                                            |   Time |
| ----------------------------------------------- | -----: |
| Chromium worker `OffscreenCanvas` + EB Garamond |  7.0ms |
| Firefox worker `OffscreenCanvas` + EB Garamond  | 49.0ms |
| Firefox page canvas + EB Garamond               |  2.0ms |

The practical takeaway is that Firefox is paying an unusually high per-prepare measurement cost for web fonts in the pagination worker. Registering fewer worker font faces changes the repro cost, but that is only an observation so far, not a chosen product fix. Any mitigation has to preserve measurement/rendering agreement; measuring with one font and rendering with another would make page counts and line breaks drift.

## Notes

See [Reader notes](../../../docs/features/notes.md) for capture, draft, storage,
and location rules.
