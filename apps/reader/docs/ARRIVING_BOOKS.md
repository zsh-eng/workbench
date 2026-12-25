# Arriving books

The moment a book you add comes into the Library, for one book and for
many at once. Every import goes this way (shipped 2026-11-09).

- **In the Library:** add one EPUB file (the sheet on a phone, the
  notice on a wider window) or several (the grid).

## The two moments

- **One book** on a phone opens a confirmation sheet over the Library.
  Tap the closed book or choose **Read now** to start reading.
  A wider window shows a notice instead.
- **Two or more books** arrive in the covers grid, each in its own place,
  under a raking light. There is no sheet.

### Why a sheet for one book

The sheet fits its contents. Its centred book uses the same binding, paper,
ribbon and cover proportions as the reading toast. The book is saved as
soon as the import completes. The sheet shows it first. Home or the
existing Library stays still behind the dimmed backdrop. A swipe down
or a press above the sheet closes it at any time.

The sheet is modal: the Library behind it is inert until it closes. That is
the cost. It is small for one book, because the sheet closes in one
gesture and the book is on the shelf either way. For a batch it is too
much: you would wait in a modal for five imports, so a batch stays in the
grid.

### One book on a wide window

The sheet is for a phone. From 600 px wide (`useCompactWindow`: the medium
and expanded size classes, a tablet in portrait included) a sheet across
the bottom of the screen reads as a phone's. There one book arrives in its
place in the grid, under the raking light, as a batch's books do, and a
notice says what arrived (`ArrivalNotice.tsx`):

- Its surface is the Reader's "Continue at p." prompt: bordered, on the
  page's background, with a shadow; a quiet action with its icon, a
  hairline, and a close button. It shows the cover small, the state ("In
  your library"), the title, the author and **Read now**.
- It floats at the bottom right, on the Library's right edge, away from
  the reading shelf and the top of the covers, where a new book lands. It
  is not modal, takes no focus, and stays until you use it or close it,
  also while you visit another place.
- Each state of the sheet has its form here: Adding (Read now waits; a
  slow step names itself), In your library, Already in your library (the
  copy you have), and Couldn’t add this book, with Try again, Choose
  another file, or Copy details for an unexpected failure. A batch takes
  the notice's place.
- A screen reader hears the answer from a status line. The notice follows
  the Library's header in the keyboard's order, and Escape in it closes it
  and puts focus back where it was.
- A batch's See why opens a dialog in the middle, not a sheet: you asked
  to read it, and the list can be long.

### One book, step by step

- On a phone, the sheet enters with the saved book, title and finished
  cover together. If preparation takes more than 650 ms, a small **Adding
  to your library** sheet appears first. It expands when the book is ready.
  Closing it lets the import finish on the shelf.
- Reader uses the jacket edges to colour the binding. A book without a
  jacket gets Reader's stamped pilcrow. If the binding fails or takes
  more than 2.5 seconds after saving, the sheet uses the flat cover or
  sets the title in type. The book can still open.
- **In your library** enables the book and **Read now** together. Either
  starts navigation immediately. The closed jacket shrinks into the
  reading prompt over 440 ms. The first spread appears as soon as it is
  ready. The jacket moves independently of pagination and never covers
  the screen. It leaves after the prompt mounts and the motion ends,
  with a 1.4 s limit if the book fails to open or no prompt appears.
  This transition does not change reading status.
- **Closing the sheet** gives the book its place in the Library. Visible
  neighbours slide aside as the sheet leaves. A cover that wraps to the
  next row fades in there. Reduce Motion skips the movement. An unfinished
  import continues in the Library.
- **The same book again** shows "Already in your library" with the copy
  you have, and Read now opens that copy. No place opens in the grid, and
  the Duplicate book dialog does not open.
- **After removal**, importing the same EPUB writes a fresh book under
  its original sync ID. The unique file index still holds that ID while
  the book is deleted. Only the ID is reused.
- **A failure** shows the reason and offers **Try again** for a retryable
  error or **Choose another file** for an unsuitable file.
- **A slow step** names itself in the detail line after 2.5 s ("Reading
  the book…").
- With **Reduce Motion**, the sheet shows the finished cover without
  moving it into the prompt. The shelf uses the still look.

## What the grid says

| The import                                    | What you see                                     | What it tells you          |
| --------------------------------------------- | ------------------------------------------------ | -------------------------- |
| Files chosen                                  | A place for each file, in order, as paper        | The app has your files     |
| Saving (hash, store, duplicate check)         | Paper; the caption is the file name              | Nothing yet to show        |
| Reading (unzip, OPF, title, author, cover)    | Paper; then the cover waits pale, in grey        | The cover is found         |
| Preparing (cover decode, resize, WebP, write) | Title and author; a low lamp crosses the cover   | The book is what you chose |
| Ready                                         | The plain cover in colour; the tile opens a book | You can read it            |

The drawing follows the real steps. Each step owns a part of the way:
saving 0–25 %, reading 25–55 %, preparing 55–100 %. Inside a long step the
drawing creeps, but never past 70 % of that step, so it does not claim work
that is not done. The import does not paginate the book, so nothing says
"laying out pages".

### Where silence is better

- No percent, no spinner, no step names. A step that takes more than 2.5 s
  shows its name under the cover ("Reading the book…"), so a slow book is
  not a frozen one.
- No toast for each book. One toast for a batch, when the last cover is at
  rest (4 s at most), with the same words as today. One book has the sheet
  (on a phone) or the notice (on a wider window), and no toast.
- No navigation at the end. Read now is a choice, not a step. A batch
  leaves the Library free: you can scroll, search, or open a book while
  the others come in. A book you can open is a book on the shelf.
- No sound, no haptics, no repeating pulse. A finished cover is still.

## The looks

All shader looks start from paper, end on the plain cover, and hand over to
the Library's own image: the image shows at once under the drawing, and the
drawing fades over it in 200 ms, so the card never shows through. They differ in how the
black and white turns into the cover.

1. **Raking light (the grid).** The cover waits pale, in black and white.
   A low lamp crosses from the spine as the book is prepared and rises as
   it goes. In its pool the paper's surface stands up in a warm grazing
   light; behind it the colour is back. Chosen in review because it reads
   as light being turned on the book, which is the seed of the idea.
2. **Ink (comparison).** Three drops fall near the top of the cover and
   bloom down into blotting paper in soft lobes, dark inks a little ahead,
   with a pale bleed and a faint tide line, then dry to the cover's
   colour. It is too busy for a grid of five, and right for one large
   cover that you watch.
3. **Develop (comparison).** A print in the developer tray: the image comes
   up through a fine silver grain, and the colour comes in over the black
   and white as it fixes. Calm, and the cheapest shader.

**Raking light on a flat cover.** In round one the slope came from the
cover's own ink, so on a printed cover the light embossed the picture: it
looked like an image filter. Now a cover without a hand-made depth map is
lit as what it is, a printed sheet:

- The slope comes from a fine paper tooth (two octaves of value noise at
  about one cycle a pixel), at 0.13 strength. It reads as grain under a
  low lamp, not as relief. A coarser, stronger tooth looked like hammered
  foil.
- A slow swell (fbm, ±9 %) keeps the lit band from being one flat tone.
- A narrow sheen runs just behind the lamp's edge. It is stronger on dark
  ink, the way a printed black catches a grazing light, and it fades as
  the lamp rises.
- With a living-cover scene the hand-made depth map is still the relief.

Two looks are not shaders:

- **Calm (CSS).** The black and white cover fades up when the book is read,
  and its colour fades up over it when it is ready. Opacity only, so the
  compositor does all of it. Weak devices and a lost context fall back to
  this in the grid.
- **Still.** With Reduce Motion on: paper, then one short cross-fade to the
  cover when the book is ready. The cover stays in place.

**Not built: the spine sliding into a shelf.** The Library is a grid of
covers, not a shelf of spines. EPUBs have no spine art, so the spine would
be invented. A tile that slides in pushes its neighbours, and the rule for a
batch is that nothing moves.

## A batch

- All places appear at once, at the top of the covers grid, in the order
  the files were chosen. The places are held only where the books will
  stay: sort by Recently added, filter All or Want to read, no search.
  Anywhere else each book appears where it lands, and draws there.
- The imports run one at a time (the `import` lane holds one job), so the
  covers light in order, a wave down the grid. One import at a time also
  keeps the phone's main thread free for the drawing.
- Each book counts as added at `start − its place in the batch`. The final
  order is the order you chose, and a finished book takes the place it
  held. Nothing moves.
- Each book goes on the shelf as soon as it is ready, so you can open it
  before the batch ends. The places leave 5 s after the batch. A place the
  sheet still shows stays until the sheet lets it go.
- **A slow book** shows its step after 2.5 s. The books after it wait;
  their places stay.
- **A failure** keeps its place, faded, with "Couldn't add this file" and
  **Try again** and **Dismiss** on the empty cover. Try again runs the same
  job again. The place stays until you act.
- **A duplicate** in a batch keeps a faded place that says "Already in your
  library" and opens the copy you have. It leaves with the batch.
- A cover off screen keeps its place in time but is not drawn. When you
  scroll back it is where it would be.

## Performance

- On a phone, a single import uses a CSS fade in the grid. The file
  picker starts decoding the paper and cloth images. The sheet warms
  Reader and its pagination worker even on the first import from Home.
  It prefetches the first chapter through the usual book cache.
- The EPUB worker inflates the archive and transfers the extracted buffers.
  This includes the many short entries that fflate handles synchronously.
- Batch and wide-window imports share one WebGL2 context on an `OffscreenCanvas`.
  Each tile has its own canvas with a `bitmaprenderer` context and takes
  its frame with `transferToImageBitmap`, without a copy. The page scrolls
  on the compositor, and menus and focus rings stay above the cover.
- One frame loop runs while something moves, and stops when all covers
  rest. The pixel ratio is at most 2.
- The pace: a cover takes at least 1.15 s from the moment its image is
  known to rest, under a critically damped spring (0.28 s). A frame step is
  at most 1/30 s, so a main-thread stall pauses the drawing instead of
  making it jump.
- The budget: if the median of the last 30 frames of the loop's own work is
  over 4 ms, the engine stops for the visit and every arrival draws the
  calm way. No WebGL2, or a lost context, does the same.
- The context is made and the program compiled while the first file is
  saved, in idle time, not in the frame that shows the first cover.
- The grid reads only where the places are. Each cover reads its own
  progress, so a step of one import re-renders one tile, not the shelf.
- The engine keeps the shelf drawing across tile remounts. Books that
  finish off screen appear at rest.
- Opening the picker preloads the drawing and, on phones, the sheet.
  The sheet uses its own canvas and the same import record as the shelf.
- An empty Library waits for its first book until that book settles on
  the shelf, not only until the import writes it, so "Your library is
  empty" does not come back while the Library reads its books.

### Measuring a single import

Run from the repository root against the warm e2e server. Each run starts
with a fresh signed-out library. Set `READER_IMPORT_EPUB` to use a local
file in place of the sample. Set `READER_TAP_IMMEDIATELY=1` to tap as soon
as the sheet settles. The default waits 1.6 seconds to include the idle
prefetch. Keep the trace local.

```sh
bun run heavy bun run kit time / --before apps/reader/test/e2e/kit/signed-out.ts \
  --steps apps/reader/test/e2e/kit/open-arrival.ts --runs 1 --warmup 0 \
  --throttle 4 --trace /tmp/arrival.json
bun run kit frames /tmp/arrival.json
```

The import ends when the book is ready and a frame shows the painted
binding. The reveal window covers the next 1.2 seconds. The read interval
starts at the click and ends after the Reader reports its page ready and
both the sheet and the moving jacket have gone. The prompt can stay
visible while reading.

### Historical grid measurements

Chromium on an M1 Pro (Metal), production build, 390 × 844 at 3×, CPU
slowed with DevTools throttling. rAF runs at 120 Hz here (8.3 ms frames).
"Frame" is the time between frames on the main thread. "Engine" is the
arrival loop's own CPU time a frame. CPU throttling does not slow the GPU.

Round one, a real Library import of five books (two without a cover),
three runs each:

| CPU | Arrivals | Frame p95 | Frame p99 | Longest frame | Frames > 25 ms | Engine p95 | Engine max |
| --- | -------- | --------- | --------- | ------------- | -------------- | ---------- | ---------- |
| 1×  | off      | 9.1–9.9   | 33–50     | 33–50         | 1              | –          | –          |
| 1×  | on       | 9.5–9.7   | 10.2–10.3 | 50            | 1              | 0.2        | 0.2–0.3    |
| 4×  | off      | 15.5–16.1 | 41–43     | 182–191       | 3–5            | –          | –          |
| 4×  | on       | 10.1–10.3 | 25–35     | 168–234       | 4–6            | 0.8–0.9    | 1.2–2.1    |
| 6×  | off      | 25.9–26.2 | 68–92     | 275–292       | 9              | –          | –          |
| 6×  | on       | 16.8–17.6 | 51–57     | 325–333       | 11–13          | 1.3        | 2.0–2.1    |

With arrivals on, the run also holds the pace after the last import, so
its percentiles cover more calm frames than a run with arrivals off. The
longest frame is the same task in both: the first one after you choose the
files, where the first file is read and hashed. With arrivals on it also
draws five places: up to 45 ms more at 4×. The engine never went over budget.

Round one, in the Design ideas demo (since removed), five simulated books,
so only the drawing costs:

| CPU | Look    | Frame p99 | Longest frame | Engine p95 | Engine max |
| --- | ------- | --------- | ------------- | ---------- | ---------- |
| 4×  | today   | 10.2      | 33            | –          | –          |
| 4×  | develop | 10.2      | 42            | 0.5        | 0.9        |
| 4×  | light   | 10.3      | 42            | 0.4        | 1.2        |
| 4×  | ink     | 10.3      | 50            | 0.4        | 1.0        |
| 4×  | calm    | 10.2      | 34            | –          | –          |
| 6×  | develop | 10.3      | 41            | 0.2        | 0.6        |
| 6×  | light   | 10.3      | 51            | 0.2        | 0.7        |
| 6×  | ink     | 10.3      | 52            | 0.3        | 1.6        |

The longest frame in each demo run is the Replay tap itself. Not measured:
the GPU on an iPhone. The worst case is four covers on screen at 2×, about
0.7 megapixels a frame of a short fragment shader; living covers draw more
than that on the same phones.

Historical measurements for the former ink sheet and closing flight
follow. They do not measure the current miniature.

Round two, the same machine and build, 120 Hz rAF, two runs each (the
sheet after its cover grew to fill the detent; the batch three runs).
"Sheet arrival" is one real import into the sheet, from the press to rest.
"Closing flight" is the 460 ms flight and the fade. "Five in light" is the
real Library batch in raking light.

| CPU | Moment         | Frame p95 | Frame p99 | Longest frame             | Engine p95 | Engine max |
| --- | -------------- | --------- | --------- | ------------------------- | ---------- | ---------- |
| 1×  | Sheet arrival  | 10.0–10.1 | 10.3–16.5 | 15.5–16.7                 | 0.2        | 0.3–0.4    |
| 1×  | Closing flight | 9.9       | 10.1–10.2 | 10.2–10.3                 | 0.2        | 0.3–0.4    |
| 1×  | Five in light  | 9.8–9.9   | –         | 58–60 (the file read)     | 0.3–0.4    | 0.5–9.3    |
| 4×  | Sheet arrival  | 10.2–10.3 | 57        | 83–85 (the file read)     | 0.7–0.9    | 1.7–3.2    |
| 4×  | Closing flight | 10.0–10.1 | 10.4–15.5 | 16.4–33.6                 | 0.8–0.9    | 3.2–3.5    |
| 4×  | Five in light  | 10.2–16.4 | –         | about 225 (the file read) | 0.7–1.1    | 1.2–3.0    |
| 6×  | Sheet arrival  | 15.5–15.9 | 57–93     | 143–144 (the file read)   | 1.3–1.4    | 2.6–3.9    |
| 6×  | Closing flight | 10.2      | 43–60     | 51–82 (the release)       | 1.3–1.4    | 2.6–3.9    |
| 6×  | Five in light  | –         | –         | 358–377                   | 1.3–1.5    | 2.7–5.1    |

The engine never fell back to calm. The longest frames are the first file
read and hash, as in round one, not the drawing. The 9.3 ms engine maximum
at 1× is one frame in one run, most likely a first texture upload; the
other runs stayed near 0.5 ms, and the median is far under the 4 ms
budget. At 6× the flight's longest frame is one task when the press is
released; the flight itself does not stop, because it is a compositor
transform.

## The first attempt, and what it taught

A prototype from April (`BookArrivalPrototype.tsx`, in an old stash) put
the arrival on a fixed 2.65 s timeline, in a modal ceremony. It was ugly
and slow because:

- The timeline had no tie to the import. It finished on time whether or
  not the book was ready, so it lied in both directions.
- It animated paint: a scan line moving with `top`, `clip-path` wipes, and
  `filter: blur()` and `grayscale()` changing every frame.
- It stacked full-screen `backdrop-blur` layers and blurred and scaled the
  whole Library under them, with `transition-all`.
- The book moved between three containers (a sheet, the centre, a drawer)
  with shared-layout animation, so it lost its identity on the way.
- It blocked the Library: a ceremony in the centre, then a "Start reading"
  drawer.
- It added decoration: sparkle icons, uppercase tracking, heavy shadows,
  pulse rings, and a fake shelf of copies. There was no real shader.

This version keeps each book in one place from the first frame, draws only
inside that place, follows the real work, and stops when it is done.

## Code

- `src/lib/book-service.ts`: `addBookFromFile(file, { onStep, dateAdded })`
  reports the steps.
- `src/lib/book-arrivals.ts`: the `book-import` job kind and
  `ArrivalRecords`, which keeps what an import finds (file id, title,
  author, cover, outcome). A job carries only its state and phase.
- `src/lib/background-activity.ts`: the app's activity manager runs
  `book-import` jobs in the `import` lane beside `book-download`.
  `importBooks(files)` starts a batch.
- `src/features/arrivals/`: the store that joins records and jobs, the
  tiles, the covers, and the engine and shaders.
- `src/features/arrivals/ArrivalSheet.tsx` shows the phone confirmation.
  `ArrivalRecords.present(key, true)` holds its record after the batch ends.
- `src/features/arrivals/JacketFlight.tsx` copies the painted cover once
  and moves it with a transform. The reading prompt reuses the binding
  from `src/features/reader/volume/BookVolume.tsx`. Only an open book
  needs the printed page textures.
- `src/features/arrivals/ArrivalNotice.tsx`: the one-book notice on a wide
  window. It holds no place: the grid draws the book.
- `src/features/library/use-epub-import.ts`: an import goes through
  `importBooks`. One file on its own opens the arrival sheet on a phone
  and the notice elsewhere; several, or one with a file that is not an
  EPUB, fill the grid and end in a toast.

### Feeding it from background activity

An arrival is a job of the app's `activity` manager, so anything that reads
the queue sees it: the activity sheet shows "Saving", "Reading" and
"Preparing" from the job's phase. The Library reads the same queue through
`ArrivalFeed` (`activity.subscribe` and `activity.getSnapshot`), joined by
the job id with its record. Try again and Dismiss call `activity.retry` and
`activity.dismiss`. A test passes its own manager and records to
`ArrivalProvider` (`test/client/book-arrivals.test.ts`). To show another
kind of work with the same look, give the job a phase for each step and a
record for what the drawing needs.
