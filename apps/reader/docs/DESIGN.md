# Design

`/design` is Reader's public design page. It has two pages:

- **Parts** (`/design`): the core components, each the real component on
  sample data (`src/features/design/parts/`).
- **Screens** (`/design/screens`): the app itself, in frames, each on its
  own sample books (`src/features/design/screens/`).

The page is public. It needs no account and no Debug mode. It writes
nothing of the visitor's but the paper, the app's own setting: its bar and
the Paper choices in its Appearance sheets set it. It reads the visitor's
library and remembered account only for Screens' **Yours** (below). Its
code loads only on `/design`; the home page and the Reader do not load it.

## Parts

For button sizes, curves and the rating interaction, see
[Press and release](../../../packages/elements/docs/MOTION.md#press-and-release).

The covers use the Library’s pointer lighting and the preview’s hinge. Select a
cover or press Space for a closer look. Escape returns to the shelf. Arrival
replays the import of _Walden_.

The illustrated page has a sample endnote. Follow its bracketed number and
take the ribbon back. The page ruler also accepts dragging and arrow keys.
The Notices tile plays Reader’s toasts on request. Device names, page changes
and Undo belong to the example, with no account or book lookup.

## Screens

Library shows the cover preview and, with a pointer, the context menu.
Highlights switches between Books, Passages and Recent. Journal switches
between Timeline, Statistics and Books. The Journal frame keeps
the original `sessions` address for existing links. The Reader strip’s
Replay button restarts its prompts and notices.

Each tile of the bento shows one or more frames. A frame is an `iframe` at
`/design/frame/<frame>?state=…&paper=…&data=…&size=…` that runs the whole
app, drawn as a phone, a tablet or a window (`ScreenFrame.tsx`).

| Part                     | File                                    |
| ------------------------ | --------------------------------------- |
| The page and its hero    | `screens/ScreensPage.tsx`               |
| The stage and its tile   | `screens/stage.tsx`                     |
| A frame, scaled and lazy | `screens/ScreenFrame.tsx`               |
| Screens, states, devices | `screens/frames.ts`                     |
| A frame's start          | `screens/frame/boot.tsx`, `start.tsx`   |
| A frame's database       | `screens/frame/sweep.ts`                |
| A frame's books          | `screens/frame/seed.ts`, `load.ts`      |
| A frame's states         | `screens/frame/states.ts`               |
| Specimens                | `screens/specimens/`, `DesignFrame.tsx` |

### The stage

The stage tile sets what every frame follows:

- **Device**: phone (390 × 844), tablet (820 × 1180) or desktop
  (1280 × 800). The device sets the size of the frames that stand alone:
  Library, Highlights and Journal. The tiles that compare devices (the
  Reader, Home, A book arrives) and the tiles that show a window's corner
  (Account, Settings) keep their own. The strip keeps short phones, so that
  each state stays legible at its size.
- **Paper**: each of Reader's papers. It follows the page's paper until the
  visitor chooses one. The Reader's phone and Home's back window take the
  paper's partner: a day paper's night, a night paper's day.
- **Data**: Sample, Empty or Yours (see below).
- **Text size**: the Reader's own control. It sets the reading size.

### A frame's start

`main.tsx` sends `/design/frame/*` to `frame/boot.tsx` before any module of
the app loads. The app makes its databases and services when their modules
load, so the frame's runtime (`features/sync-lab/runtime.ts`) must be in
place first. Boot imports only the runtime, types and its own modules.
Note: `@/types/reader.types` loads `@/lib/db`, so boot imports it as a type
only.

Then boot loads `frame/start.tsx`, which puts the books in and returns the
app with the frame's driver. Start imports the whole app (`@/App`), not
only the modules it uses, and it also holds the frame's `MemorySyncServer`.
So the bundler adds start to every module of the app alike and splits none
of the app's files for it: the home page and the Reader load no more for a
frame. The app's modules load before start runs, but the app syncs and
reads its books only once it renders.

- **Database**: `design-frame-<uuid>`, new for each frame. A Web Lock
  (`reader-design-frame:<name>`) holds the name while the frame lives. The
  frame deletes its database on `pagehide`, unless the browser keeps the
  page for Back. The Screens page, when it opens, and each new frame delete
  each `design-frame-*` database whose lock is free (`frame/sweep.ts`).
  `configureLabRuntime` accepts only names with the `sync-lab-` or
  `design-frame-` prefix, start refuses to run unless the app's databases
  are the frame's, and `writeRows` writes only to a `design-frame-`
  database.
- **Storage**: in memory. Settings, the paper and the remembered account
  change nothing of the visitor's.
- **Sync and files**: a `MemorySyncServer` in the frame's memory. No
  request leaves the frame.
- **Account**: the sample reader (Ada Reader, `ada@example.com`), or
  nobody where the screen needs it. With Yours, it is the account that
  this device remembers. The runtime's `account` seam sets it.
- **Focus and scroll**: a frame takes focus only when the visitor is in it,
  and a scroll into view scrolls only the frame. So a menu that opens in a
  frame takes no keyboard from the page, and the page does not jump.

### Messages

The page and a frame talk with `postMessage`, on this origin only:

| Message          | From  | Meaning                                      |
| ---------------- | ----- | -------------------------------------------- |
| `elements:ready` | frame | Its listeners are in place.                  |
| `elements:state` | page  | Go to a state. A new `nonce` plays it again. |
| `design:stage`   | page  | The stage changed: paper, size, data.        |

A frame loads near the view, at the address of its first state and
stage, and unloads once scrolled far past the view (freeing its memory and
database). After it loads, each change is a message, so a frame does not
reload. A device change resizes the frame. Three frames start at a time, in
the page's order.

### Data

- **Sample**: the books of `features/design/sample-library.ts`, shared with
  Parts. Each frame makes their EPUBs, covers, highlights, notes and
  reading sessions (`frame/books.ts`, `frame/seed.ts`) and writes them to
  its own database only.
- **Empty**: no books.
- **Yours**: this device's library. Each frame reads it once, in one
  read-only transaction, and copies it into its own database: the records
  and the covers. The Reader's frames also copy the files of
  up to four books that are being read (48 MB at most). Nothing is written
  back or sent. A frame deletes its copy when it goes; if the browser ends
  the tab first, the Screens page or the next frame deletes it. A frame
  shows Yours only on a page of this site: on any other page it shows the
  sample, and `public/_headers` lets only this site frame
  `/design/frame/*` (excluded from the service worker's navigation
  fallback in `vite.config.ts` so the header still applies with an active
  service worker). A newer choice cancels a slower one, so your books
  never land after the sample that was chosen next.

The Reader always has a book open. With Empty, or with no book of yours
that it can open, it opens the sample's.

### States

A frame reaches each state as a reader does: with the screen's keys,
clicks and files (`frame/states.ts`). Where no control reaches a state,
the frame changes what the app reads: its books (an empty library, one
book), its account (signed out), its connection (offline), or a file
(a PDF named `.epub`; a file that the disk has no room for).

To add a state: add its id to `SCREENS` in `frames.ts`, its books to
`seed.ts` if it needs others, its steps to `states.ts`, and its choice to
the tile.

### Specimens

`chrome`, `sheets` and `feedback` frames show parts of the Reader on a
still page (`screens/specimens/`). The strip's Reader set and the e2e tests
`lift-toast.spec.ts` and `reader-sheets.spec.ts` use them.

### Seams in the app

These change nothing outside a frame or Sync Lab:

- `features/sync-lab/runtime.ts`: the `account` and `subscribeAccount`
  options, and the `design-frame-` prefix.
- `hooks/use-auth.ts` and `lib/sync-service.ts`: follow the runtime's
  account.
- `main.tsx`: starts a frame at `/design/frame/*`.
- `App.tsx`: renders its children, a frame's driver, inside its providers;
  no background activity host in a frame.

## Covers

Two sample books show real covers. Both are in the public domain; the
repository commits them as such (`docs/LIVING_COVERS.md`). Each is the
living-cover scene's own cover, made smaller as WebP:

| File                                                  | Source                                                                                                                                                                        |
| ----------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/features/design/covers/pride-and-prejudice.webp` | Jane Austen, _Pride and Prejudice_, George Allen, 1894 (the Peacock edition), cover by Hugh Thomson. From `src/features/living-covers/scenes/pride-and-prejudice/cover.webp`. |
| `src/features/design/covers/the-time-machine.webp`    | H. G. Wells, _The Time Machine_, Heinemann, 1895, cloth binding. From `src/features/living-covers/scenes/time-machine/cover.webp`.                                            |

The scenes' recipes (`scripts/living-covers/scenes/*/recipe.ts`) name each
edition. The repository does not record the address of the scans. Alice's
cover is not used: it shows drawings of people.
