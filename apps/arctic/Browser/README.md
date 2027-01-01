# Arctic for the web

The Arctic reading library in a browser, at `https://arctic.zsheng.app`. It
syncs with Arctic on iPhone through the shared API (`apps/sync-server`) and the
same Google account. It shows Inbox, Favourites, Archive and History, with the
phone's topics, reads the text of an article when the account has a copy of
it, and saves new links.

See [Arctic for Chrome](extension/README.md) for saving and highlighting the loaded publisher page.

## Run and check

From the repository root:

```sh
SHARED_APPS=arctic/Browser bun run dev:shared
```

This starts the local shared API on `localhost:8792` and the app on
`http://localhost:5186`. A development build also offers a local email account
on the sign-in page; the local API creates it. To design with real titles and
images, copy the Workbench Backup mirror's Arctic records into a local account:

```sh
bun run --cwd apps/arctic/Browser scripts/local-library.ts <email> <password>
```

This writes only to the local API. Checks:

- Tests: `bun run test:arctic-browser`.
- `bun run build:arctic-browser` type-checks and builds;
  `bun run --cwd apps/arctic/Browser lint` lints.
- The Playwright tests in `tests/` run in parallel against the real app and a
  local API with a fresh database; each test signs up its own account. A test
  acts as the phone through the API and checks the records that the phone
  receives. `tests/offline.spec.ts`, `tests/opening.spec.ts` and
  `tests/releases.spec.ts` run against a production build, because only that
  registers the service worker. `E2E_PORT`, `E2E_PREVIEW_PORT`, `E2E_API_PORT`
  and `E2E_INSPECTOR_PORT` move the app, the production build, the API and its
  inspector, and `E2E_RELEASE_PORT` and `E2E_OPENING_PORT` those tests' own
  servers, so two worktrees can run the tests at once.
- `bun run --cwd apps/arctic/Browser test:service` checks the extractor that
  `scripts/copies.ts` uses, and `scripts/text.ts`, which reads a page for
  `wb arctic`.

Deploy only with the owner's approval: `bun run deploy:arctic-browser`. It
publishes `dist/` as the static Worker `arctic-web` (see `cloudflare.config.ts`).
`public/_headers` sets the content security policy. The build copies only the
public assets listed in `vite.config.ts`. Keep local `public/seed/` data out of
that list and the release directory.

## Reading comparison (development only)

Open `/typography` on the development server after signing in locally.
Choose a saved article with a text copy. The centre menu selects the reading
theme and Auto, Light or Dark colours. Use the arrows to compare themes or
press **1** to **6** for Essay, Book, Daily, Folio, Dispatch or Manual.
Daily is the default for new readers. It follows the system colour scheme.
**Aa** edits only the selected theme. Click the typeface name to see samples.
Reset restores that theme’s type settings. As in the reader, scroll down to
hide the controls and slightly up to show them. They also return at the end.
The comparison saves its own browser preferences. It does not record visits
or reading positions.

For a disconnected copy, run this from the repository root. Supply one or
more unique article ID prefixes from the local Workbench Backup mirror.

```sh
bun run heavy bun run --cwd apps/arctic/Browser scripts/typography.ts <id-prefix> ...
```

Open `arctic-study.local/index.html` directly. The file includes private
article text and bundled fonts. It blocks external resources. Keep it local.
Each run replaces the previous preview.

### Library and queue

Arctic opens **Reading shelf** at `/`. Existing `/shelf` bookmarks still work.
Settings includes sync, account controls and **Classic library** (`/library`).

Open **Settings → History** (`/history`, or **G** then **4**) to find articles
you’ve opened, including archived articles and links you haven’t saved. Each
article appears once, grouped by the day you last opened it. Search by title,
site or tag. **J** and **K** follow the order you started with while you read.
Back returns to the filtered list with your most recent visit first.

Long press an article or right-click it for queue, favourite and reading actions.
Tap an article image, including a linked image, to browse the pictures in
order. Swipe or use the arrow keys. Links without text stay open while Arctic fetches a copy.
If the fetch fails, the page offers the original and **Keep a copy**. The shelf starts with saved, unarchived articles.
All article lists, including search, show available thumbnails. New links
reserve space for a cover while the preview loads. The queue and
**Compact list** keep text rows. Continue reading shows up to three
recent checkpoints. When these have artwork, swipe between covers or
use the arrows in a wide window. The list button still queues an article.

Tap **Paste** beside Search to save a copied address. Clipboard access
starts with the tap. If the browser declines or the text is not a link,
type the address in the field that opens. Use **Undo** to remove a new save.
On phones, switch between **Inbox**, **Article** and **Settings** below
the page. Inbox keeps your search. Article returns to the open text.
With no open article, it uses Continue reading, then the queue, then
the first saved article. On the shelf, scroll down to hide the tabs. Search
and Paste stay in reach. Scroll up to bring the tabs back. In an article,
scroll up or tap the text to bring the bars back. Swipe right across the
article to return to the shelf. Swiping a row still operates on that row.
Open **Settings** with the gear or **⌘,** / **Ctrl+,**. At 810 px and
wider the controls sit beside one another on the page. Changes apply
immediately. In **Colours**, keep **Original** to follow the reading theme
or choose Arctic, Flexoki, Pine or Night. Each palette has a light and a
dark version. The palette applies to the shelf, settings and reader in
this browser. It keeps your type and spacing changes.
You can keep the toolbar visible, hide excerpts, turn off Continue reading
or switch to a compact list. Turning off Continue reading keeps your place.

Tap Search or press **/** to look up titles, sites, bylines and tags.
Choose **Search inside all articles** to carry the query into saved text,
highlights and notes. On phones the action appears above the bottom field.
**⌘⇧F** or **Ctrl+Shift+F** opens that search directly. Use quotes for a
phrase or **Aa** for case. Articles are ranked by relevance. Passages within
each article follow reading order. Tap an excerpt to preview it and use the
arrows to move between matching passages. **Open article** jumps to the
selected passage. Full text becomes searchable as copies arrive on this device.

Add articles with the list button beside each title.
On the shelf and in the phone list, swipe right to add or remove a queue
item and left to archive it. A short swipe exposes a button. Swipe until
the check appears and release to act, or slide back to cancel.
Drag the numbers to reorder the queue, use its arrow buttons or focus a
queue title and press **Alt + ↑** or **Alt + ↓**. On small screens use
**Queue**. At the end, **Finish** finishes the article and returns to the
library. The next title finishes it and opens that article. Tap plain article text or scroll up slightly to show the toolbar. Open **…** to
**Archive**, choose **Didn’t finish**, or **Mark as finished**. All three
leave the queue. Archive and Didn’t finish keep your place. **Undo** restores the decision and queue position.
The view menu groups **Inbox**, **Favourites** and **Highlights** first.
**Finished** and **Didn’t finish** filter **Archive**, which also includes
articles set aside without a decision. **All articles** shows the full library.
Choose **Favourite** on any article to keep it in Favourites across decisions.

The publisher name opens the original page. The link button beside it copies
the address. Both actions are also in **…**, with **Share** on supported devices.
Only the article title and address go to the system share sheet.

At the end, tap the highlight count to review marked passages in reading order.
**What stayed with you?** opens an optional article note. Notes save locally
as you write and sync with the notebook. **Finish** still takes a single tap.
Tap a note to edit it, or find it again in **Inbox → Highlights**.

Select text to highlight it or add a note. Select a mark to change its
colour, edit the note or remove it. **… → Highlights** appears after the
first mark. Open **Inbox → Highlights** to search across articles by title,
site, passage or note. Select a passage to look it up without losing your
place. Scroll to resume reading there. Select the title to open the article
at your saved position. Fold a group by tapping its count.

Use the share button on a highlight or in the Highlights list. **Quote**
starts on white paper. Swipe across the preview or select a dot to frame
the text. Use the arrow keys when a dot has focus. If the article has more
text around the selection, choose **Sentence** or **Paragraph** to show
it with the selected words marked. Only distinct options appear. Copy
the text, share the image or save a PNG. Notes stay private.

Focus search to browse tag counts. Select more tags to require all of them,
then narrow by title, author or site. Start with `#` to match only tags.
Select a tag in the reader menu to find other articles with it.

The signed-in web shelf syncs queue order, reading positions, highlights,
notes and decisions. Opening the phone queue or an Inbox article’s menu
requests a refresh. A visible queue also requests one on focus and every
30 seconds. The native app
does not display web queue ranks. Archive, Finished and Didn’t
finish all set the existing archive flag. The native app shows them in
Archive. Web clients distinguish the decisions with a separate record.
Each queue rank lives under `session/queue/<id>` and each decision under
`session/decision/<id>` in `arctic-reading`. This lets offline changes to
different articles merge, and keeps queue moves independent of decisions.
An archive edit and its reading changes share a local outbox transaction.
The two namespaces upload independently. A client can see Archive before
the specific decision arrives.

To make a separate offline library, pass `--shelf` before the article ID
prefixes in the command above. Open `arctic-study.local/library.html`.
It includes the selected copies, their latest checkpoints and a sample
queue. The file saves decisions, queue, positions, highlights and notes locally
if browser storage is available. Keep this file private too.

## Data

The app keeps one IndexedDB database per account (`arctic:<userId>`) and syncs
two namespaces with `@zsh-eng/local-sync`:

| Namespace        | Records                                                                | Written here                                                     |
| ---------------- | ---------------------------------------------------------------------- | ---------------------------------------------------------------- |
| `arctic`         | `article/<id>`, `library/<id>`, `tags/<id>` from the phone             | `library/<id>`; all three for a saved link; tombstones on Remove |
| `arctic-content` | `content/<id>`: the file, word count, byline and source of a text copy | all                                                              |

`<id>` is the SHA-256 of the article's canonical URL, as the phone computes it.
The phone validates every `arctic` record and stops a pull at one it cannot
read, so this app never adds a record family there and never changes a URL. It
writes `article/` and `tags/` values only for a link it saves, exactly as the
phone writes a new article (see Saving links).

A library edit is a field edit (`src/sync/storage.ts`). It applies to the
latest record when it uploads, so the phone's change to another field
survives. When a later record from another device changed the same field, that
field keeps the other device's value. Values use sorted keys and Swift
reference dates, so the phone decodes them to the same bytes. The app follows
the phone's rules: an unsaved article is neither archived nor favourite, and
opening an article marks it read with a visit time. Edits commit to IndexedDB
first and upload about a second later; a closed tab keeps them for the next
visit.

Sync runs on open, when the network returns, on return to the tab and every
five minutes, and backs off after a failure. Its state comes from local-sync's
sync controller, as in Reader ([states and rules](../../../packages/local-sync/docs/SYNC_STATES.md)).
The remembered account opens the library offline; only the server ends it.
When the session ends, the library stays open, its edits stay queued, and the
account menu asks to sign in again. The bar names a state that needs the
reader (offline, sign in again, a server that keeps failing); the account menu
always shows it.

Reading time and highlights have their own namespaces, in the phone's formats
(approved 21 October 2026). The phone syncs them as well, so a passage
highlighted on either shows on both:

| Namespace            | Records                                                         |
| -------------------- | --------------------------------------------------------------- |
| `arctic-reading`     | `session/<UUID>`: one visit's active seconds (`src/reading.ts`) |
| `arctic-annotations` | `annotation/<UUID>`: a highlight or note (`src/annotations.ts`) |

A second kind of record in `arctic-reading`, `session/position/<article ID>/<device ID>`,
keeps the block index, its opening text, the fraction through it, overall
progress and `savedAt` in Unix milliseconds. Older clients skip these records
because they have no visit ID. The newest position applies at the next open,
even offline. A sync never scrolls an open article.

Reading time counts as on the phone, with the shared rule of
[activity-time](../../../packages/activity-time/README.md): time between two of
the reader's own actions (keys, pointer, touch, wheel, and a scroll just after
one) counts when the gap is three minutes or less. A hidden tab, or another
window in focus, pauses. A scroll that restores the position is not an action.
A visit saves every five seconds and uploads within a minute; a visit under a
second is not kept. **Reading** (`/reading`) shows the last seven days, today, articles
read for a minute or more, all time, and this week's articles.

Highlights follow the phone too, with the phone's code (`../Web/anchor.ts`,
`../Web/ink.ts`): a quote keeps its exact text and 48 characters on each side,
and finds its place by text, so a passage from another copy of the article
still shows. Selecting text offers four colours, a note and Copy (`H`
highlights); selecting a highlight changes its colour or note, or removes it,
with Undo. A highlight is drawn as a highlighter's strokes in a layer under the
text, without changing the article's HTML: drawn on when made, wiped away when
removed, and drawn on again when the Highlights page opens it. In code and
tables the CSS Custom Highlight API paints it in flat colour. **Notes** in the reader bar
lists the passages in reading order and holds a note on the whole article;
**Highlights** (`/highlights`) lists every passage by article. A removed
passage keeps its record with `deletedAt`, as on the phone.

Text copies are cleaned HTML files in `arctic-content`: no scripts, at most
2 MiB, named by XXH64 (`src/sync/xxh64.ts`; the server checks every hash). The
reader cleans a copy again with DOMPurify before it shows it. A copy under 120
words is refused as a preview or sign-in page; a new copy replaces one only
when it is 30% longer, and a browser check's page is never one (`isChallengePage`
in `packages/arctic-links`). Opened copies stay in IndexedDB, and a service worker
keeps the app shell, so the library and opened articles work offline. The worker
answers a page from its kept copy and refreshes that copy behind the page, so a
new release shows at the second open ([opening policy](../OPENING.md)).
After each sync, the text of every saved article downloads into this browser
(`src/offline.ts`), online and not with Save-Data; **Settings → Offline**
does it at once and asks the browser to keep the storage. It asks for up to 32 texts in one request,
six requests at once, and keeps each text as it arrives
([bulk file downloads](../../../docs/FILE_BATCH.md)); against a server without
that route it asks for one text at a time.

Publisher images stay on this device. The production service worker keeps up
to nine Continue reading covers, 36 other article previews and 64 issue covers
as they load. An Inbox preview reused in Continue reading gets a protected
slot. After an archive or removal, a preview larger than 307,200 decoded
pixels leaves the cache unless another Inbox item still uses it. Smaller
images can stay until displaced. Cross-origin image responses hide byte
counts, so this uses natural width times height.

Favicons have no app-imposed expiry. Arctic rechecks images older than a week
when shown, keeping the last decoded version if the replacement fails.
Sign-out clears this cache. The browser may evict entries under storage
pressure. Only URLs sync. Inline article images use the browser HTTP cache.

The service worker (`public/sw.js`)
keeps the files of two versions, the newest and the one before, which an
open tab may still run; a page of a new version replaces the older one.
After the first sync of a visit, a copy that no text record names any more
(one a longer copy replaced, or the text of a removed article) leaves
IndexedDB, unless it was saved in the last day. A copy that a record names
stays, whether its article is saved or not. `tests/releases.spec.ts` and
`tests/storage.spec.ts` check both.

## Saving links

**Save a link** (the **+** button, or `⌘V` with a link anywhere in the
library) writes the phone's three records for a new article
(`ArticleSyncCodec.values`): `article/<id>` with the title and an empty
description, `library/<id>` saved now, and `tags/<id>` with empty lists and the
phone's generation for the id (`src/links.ts`, with the codec in
`packages/arctic-links`). The URL is the phone's
canonical URL: http or https, a lowercase host, no default port and no
fragment, with the query kept. The browser's URL parser normalizes first; then
every character that Swift's parser would escape (`|`, `^`, `[`, a lone `%`, and
others) is escaped, so both apps hash the same string. Records for 18 awkward
addresses passed the phone's `canonicalURL`, `identity` and decoders on Swift
Foundation (21 October 2026), and `tests/links.spec.ts` checks the records. A
host with characters other than letters, digits, `-`, `_` and `.`, or a path
whose escapes are not UTF-8 (Latin-1 `caf%E9`), is not a web address here:
Swift's URL decoder refuses it, and the phone would stop its pull at it.

The web cannot fetch another site, so the link is saved at once with a title
from its address ("how-sea-ice-keeps-time" becomes "How sea ice keeps time"),
and its preview follows: the shared API's preview route
(`apps/sync-server`, `POST /api/arctic/preview`) fetches the page and reads
its title, description, og:image and icon by the phone's rules (`readPreview`
in `packages/arctic-links`). The app syncs, so a preview the phone wrote
meanwhile counts, and then writes them into the article's record as a field
edit: `subtitle`, `imageURL` and `faviconURL` only where the record has none,
and the page's title only in place of the one from the address. (A phone
preview that reaches the account in the second between that sync and the
upload is still replaced; the phone fetches its own again, because the record
then has no `taggingText`.) A slow site never holds the save; without an answer nothing changes.
Arctic on iPhone still fetches its own preview and topics when it next opens.
A link already in the library is pointed out; one from History is saved again. Undo
removes a new link with tombstones.

While its preview loads, a new link without a picture keeps a picture's
place, as the phone's cards do while metadata is pending: an empty cover in
Cards and List, and a lead or a tile in Magazine. The picture is decoded
before the record changes, so it fills that place in one change and nothing
below moves for it (`tests/preview.spec.ts`, and the iPad check in
`tests/magazine.spec.ts`); a page without a picture gives the place up with
the list's motion. A new title or description can still change a card's
height by a line.

**From the terminal**, `bun run wb arctic save <url…>` (Workbench Backup,
`apps/sync-backup`) writes the same records from the same package, and then
fetches each link's text (see Article text) and fills its preview from the
same HTML. Its title is the page's own, or its host when the page has none,
as the phone's own add writes. `wb arctic backfill-previews` fills the
previews of saved links that have none. The shared API
checks every record that its credential writes (`apps/sync-server`,
`src/cli-links.ts`). `tests/cli.spec.ts` saves the same links here and with
`wb`, and compares what the phone receives: the same bytes, but for the title
and the saved time.

## Article text

**In the background**, the app fetches the text of saved articles that have
none (`src/fetch-text.ts`). The web cannot fetch another site, so the shared
API's page route (`apps/sync-server`, `POST /api/arctic/page`) fetches the
whole page, with the preview route's checks and limits (public pages only,
5 redirects, 8 seconds, HTML up to 4 MiB, 30 pages a minute for each
account), and answers it with its address after redirects. The app extracts
it with Defuddle, as the bookmarklet's pages are, and saves the text with
source `extractor`, as `wb arctic` does. It keeps the rules of every writer:
no browser check or X sign-in page, no paywall preview (`src/paywall.ts`,
shared with `scripts/text.ts`), and `copyProblem`. It runs after each sync,
newest saved first, two pages at a time and at most 12 in four minutes,
online and not with Save-Data; a link saved here, and an article opened
without text (`fetchTextNow`), go first. A page that gave no text is noted in
this browser with its reason (`useTextFetch`) and asked for again after a day.
The library marks an article whose text is on its way, and the reader, opened
on one, says it is getting the text and shows it when it arrives, or why the
page gave none.
`tests/fetch-text.spec.ts` checks it against a publisher on this machine.

The phone does not upload its offline copies yet. The **Article text** page
(`/copies`) adds copies in two ways:

- **From files.** Arctic's own offline copies (`Downloads/<id>.html`), pages
  saved with Save Page As, and files from the copies script. Files match
  articles by URL, then by host and path when one article alone has that path.
- **From this browser.** The app opens articles without text in one tab. The
  **Send to Arctic** bookmarklet, run in that tab, posts the page to the app,
  which extracts it with Defuddle (loaded on demand) and keeps the text. A page
  behind a login or paywall is kept as this browser sees it. The bookmarklet
  also works alone: it opens a small Arctic window that saves the page when it
  belongs to the library.

`scripts/copies.ts <folder>` collects the copies that this Mac already has from
the Mac app's container, or from a copy of the iPhone app's folder:

```sh
xcrun devicectl device copy from --device <udid> --domain-type appDataContainer \
  --domain-identifier com.zsheng.ArticleReader \
  --source "Library/Application Support/ArticleReader" --destination <folder>
bun scripts/copies.ts <out> --native <folder>
```

With `--extract`, it also downloads saved articles that have no copy with
`server/extractor.ts` (Defuddle on the fetched HTML, then a headless Chromium
page; see [download measurements](docs/DOWNLOAD_VALIDATION.md)). With
`--unwall`, it reads saved articles on the phone's Unwall list
(`../Resources/unwall-domains.json`) through `unwall.app` in a headless browser,
as the phone opens them, and keeps copies of 400 words or more: Unwall shows
the publisher's teaser when it cannot open a page. On 21 October 2026 it read
38 of 51 such articles (NYT, FT, The Atlantic, Bloomberg, WSJ, The Economist);
most of The Economist stayed a teaser. Every pass skips pages that already have
text in the account (from the Workbench Backup mirror). The output
holds personal article text: keep it private, and delete it after the import.

`scripts/upload.ts <folder>` imports such a folder without a browser. It uses
the Workbench Backup credential (`wb auth login`), which may upload Arctic
article text and save links, and it follows the rules of the Article text
page (`copyProblem` in `src/copy.ts`): files match articles the same way, and
the minimum length, size limit and 30% rule apply. `--dry-run` reports what it
would upload. Run it again safely: copies that are already there are kept.

`bun run wb arctic save` and `bun run wb arctic text` read one page at a time
with `scripts/text.ts`: the same extractor, the same cleaning as upload.ts,
and the same rules. They report why a page gave no text: a PDF, an HTTP
error, or a paywall preview, which is under 400 words on a site from the Unwall
list or on a page marked `isAccessibleForFree: false`. With `--unwall`, they
read listed sites through Unwall, as `--unwall` above does.

The extractor names itself as `ArcticReader/1.0` (`ARCTIC_USER_AGENT` in
`packages/arctic-links`). A page that claims to be a browser and is not one
gets a browser check from sites that compare the two: WordPress.com's hashcash
gate answers 403 "Checking your browser". Arctic never tries to pass a check.
It stops at the page, reports "browser check", and keeps no text from it. An X
post that carries an Article is read from `x.com/<user>/article/<id>`, which X
serves without a sign-in and without the replies. A link that X sends to its
sign-in page reports "X asks to sign in".

## Design

Calm, with few things on screen: a soft ground (the desk), white sheets on
it, and Med's type: Geist for words and the small facts beside them (a site,
minutes, a date), and Paper Mono only for code. The fonts and their tokens come from
`@workbench/elements/type.css`. Hierarchy is weight and ink, not boxes;
publisher images stay untreated. Glacier blue marks only small details, such
as the minutes left in a started article. Each width gets the layout that
suits its hands:

- **Phone** (narrower than 600 px, Android's compact width class; see
  `packages/elements/docs/SIZE_CLASSES.md`). The top holds the folders on
  one line, the current one on a capsule that slides, and the account.
  Search and **+** sit at the bottom, in thumb reach; search turns the top line into the field.
  **Paste** saves a copied address directly. For manual entry, tap **+**. The search capsule
  becomes a link field above the keyboard, with Paste while it is empty and
  Save once it is not; the **+** turns to × and the list waits under a light
  scrim (`LinkDock` in `src/AddLink.tsx`). On iPhone, Safari shows its own
  Paste button above ours, and the link saves when you tap it. The dock's
  controls keep the field focused on mousedown, because Safari on iOS sends a
  mousedown for each tap, even when pointerdown is cancelled. Chromium does
  not, so check changes to the dock in the iOS Simulator.
  The library is a list by default. The reader has the same controls as the
  shelf. Aa opens a sheet so type changes are visible above it.
- **Wide** (840 px and wider, the expanded class, in a window 480 px or
  taller, so not a phone on its side). The library is one column on the
  desk (`src/Index.tsx`, `src/calm.css`): a top line with Inbox, Favourites
  and Archive and the account; one field that searches as you type or saves
  a link (an address pasted into it saves at once, a typed one offers Save),
  with the shelf's topics in a tray under it while it has focus; and the
  articles as titles, grouped by the day or month they were saved, each with
  its site's name and minutes in quiet Geist. A started article shows the minutes
  left; one whose text is on its way says Fetching, and one whose page gave
  none says No text. History, Highlights, Reading time, Article text and
  Settings are in the account menu and ⌘K.
- Between the two, the large folder tabs and the top bar remain.

A card is a 2:1 cover, the source line and the title. An article without a
usable image (none, a blank spacer, or a site icon under 300 px) is a text
card: its title and the start of its description. A description that the text
repeats in its opening shows once.

**Layouts.** Below 840 px the library is Magazine, Cards or List (the switch
beside the title, and Settings). A wide window shows the list of titles, or
Magazine under its top line and field when that layout is chosen. Magazine is the default on a touch screen wider than a
phone, such as an iPad; Cards on a screen without touch; List on a phone. A choice this
browser saved stays. Magazine gives each link's og:image the card: 1.91:1
pictures in two columns on every iPad (one below 600 px of list, three from
1,420 px), a lead when the first link has a picture, and links without one as
site covers (the title on the site's colour) or, in longer runs, a band of
headlines in whole rows. Its pictures show how far this browser has read
each article. [docs/MAGAZINE.md](docs/MAGAZINE.md) has the design, its
references and its sizes.

**Reading.** The shelf, Classic library, History, search, highlights and
bookmarks at `/read/:id` use [the same reader](src/typography/Study.tsx).
[LibraryStudy](src/typography/LibraryStudy.tsx) supplies the account, article,
notes and reading position. Opening a History entry leaves it unsaved until
you choose **Save to library**.

From a Classic folder, [Desk](src/Desk.tsx) keeps the folder order and
filters. **Finish & next** advances within that list. From the shelf it
advances through the queue. **Back** returns to the originating view.

**The opening.** The title is followed by the author, a link to the publisher
and Copy link. **Article actions** holds the publication date, estimated
reading time, date saved and recorded reading time when available. A description
that repeats the opening is omitted.

**Finishing touches** (`src/typeset.ts`) are attributes on the text's own
elements, so the text never changes and passages keep their places. A
picture with no words beside it reaches past the measure in a wide window,
and its caption stays small and grey. For a long article with a short title,
a sufficiently long opening paragraph gets a drop cap.

**Notes in the margin** ([Margin](src/Margin.tsx)). When the reading width
leaves enough room, footnotes and notes on highlights sit beside the article.
The article stays centred. Narrow windows keep notes in the passage bar and
footnotes at the end.

**⌘K** (`src/Palette.tsx`) is one field for nearly everything: articles by
title or site (first, up to 12), the folders and pages, light or dark, and
what the page in view adds (`usePaletteCommands`; an article adds next and
previous).

**The minimap** (`Minimap` in `src/Passages.tsx`) marks each highlight on the
window's right edge in its colour, and the headings on the left, at their
places in the article. Pointing at a mark shows its words; clicking scrolls
to it. It hides below 900 px.

**Sheets.** On a phone, Notes, Text and theme, More and the account are
the sheet Reader and Spaced use (`DetentSheet` from
`@workbench/elements/detent-sheet`, wrapped in `src/sheet.tsx` and themed in
`src/sheet.css`). It moves on transforms with UIKit's springs: a drag follows
the finger, a flick keeps its momentum, and it rests on detents; one drag
carries from the sheet into its list and back. Text and theme rests at half
height without dimming, so each change shows on the page; Notes rests at 55%
of the screen. A single field gets no sheet: it would cover the list to hold
one line above the keyboard. Wider windows use Base UI popovers and menus
with the same content (`src/surface.tsx` chooses). How the sheet works:
[`packages/elements/docs/MOTION.md`](../../../packages/elements/docs/MOTION.md#the-detent-sheet).

The sheet code (22 kB, 7.6 kB gzip, and 9 kB of CSS) is a separate chunk
that a phone loads just after the first page appears; the service worker
keeps it, so a sheet opens offline. When the code cannot load, a toast says
so, and the next tap tries again.

**Toasts** say what just happened, centred above the bottom bar and the home
indicator. A change that can be taken back offers Undo for eight seconds, with
a ring and a number that count down: Workbench's toast
(`@workbench/elements/toast`), which Reader shows too. Pointing at the toast,
focus in it, or a hidden tab holds the count. Screen readers hear each toast
from a status region, and Undo is a button in it.

**Motion** is short and shows where things go. Opening an article lays its
sheet down: up 14 px into place in 360 ms, on opacity and transform only, so
the compositor runs it while the text lays out. (It replaced a view
transition from the card, which froze the page while the article rendered:
about a second with a 4× CPU slowdown, against a quarter of a second now.)
The highlight pen is made once the page is idle, after the text shows. When a
change adds or removes a card, the cards on screen move to
their places and the card fades (`src/motion.ts`); only on-screen cards take
part. Bars slide away while reading down. With reduced motion, changes are
instant.

The reader uses the shelf's Daily preset by default. Both settings pages
and Aa share the same typography preferences. The Classic library keeps
its own layout and appearance. The reader shows each cover once, keeping
the article's own image and caption when the text opens with the cover.

Shortcuts: `⌘K` finds an article or runs a command, `/` searches, `G` then
`1` to `4` goes to a folder, `⌘V` saves a copied link, and `⌘Z` takes back a
change while its toast offers Undo. In the reader, `F` favourites, `E`
archives and opens the next, `N` opens the next and keeps this one, `J` and
`K` step through the run, `O` opens the original, `H` highlights the
selection, `-` and `=` change the text size (also in the Aa panel), and
`Escape` returns. In a note, `⌘↵` or `Escape` closes it. While a sheet, menu
or popover is open, the keys are its.

A library of 600 or more articles stays quick:

- A returning visit opens this browser's copy at once, as Reader does, and
  checks the account in the background. The first cards paint about 55 ms
  after the page starts (140 ms with a 4× CPU slowdown and 150 ms latency),
  where the account check first made it 300 ms. The performance marks
  `arctic:script`, `arctic:open` and `arctic:cards` time each step.
- A new device's first sync runs the four sync clients at once; the links
  commit to IndexedDB first, and the account check brings their scope. Until
  every link is in, the library shows placeholder cards, then all the cards
  at once, in order. On a production-like link (medium library, SIN colo)
  every link is listed at 0.8 s and the sync ends at 0.9 s (3.0 s before).
  `arctic:account`, `arctic:sync:<namespace>`, `arctic:commit` and
  `arctic:synced` time it; [docs/FIRST_SYNC.md](docs/FIRST_SYNC.md) has the
  lab and the numbers.
- A long folder renders 36 cards first (12 on a phone), then 72 more each
  frame. Back and Forward render all cards at once, so the scroll position
  returns.
- An article's text and cover load before it opens: when the pointer rests on
  its card for 60 ms, when a touch or click starts, when the card takes focus,
  and, while the browser is idle, for the cards on screen (texts this browser
  keeps, and six more from the network unless Save-Data is on). The loader
  then waits at most 100 ms, usually not at all, so the page appears with its
  text and a decoded cover. The last 24 cleaned texts and covers stay in
  memory. `arctic:load`, `arctic:loaded` and `arctic:text` time an open.
- The library stays mounted, hidden with React `Activity`, while an article
  or another page is open. Back shows it again without a new render.
- One menu serves every card; a card has a plain button, and one set of
  listeners on the list prefetches for every card.
- A sync keeps the object of each article whose records did not change, so
  its card does not render again. A status change alone renders no cards.

On a production build with 603 saved articles (M-series Mac, Chromium), a click
on a card shows the article's text in 60 ms (median of 8; 73 ms before
prefetching), or 148 ms on a phone-sized window with a 4× CPU slowdown (177 ms
before). The first cards of any folder paint 14–36 ms after the click, and
Back from the reader takes 56 ms.

The first load is 697 kB of JavaScript (229 kB gzip): React, React Router,
Base UI menus, popovers and tooltips, DOMPurify, zod/mini (through local-sync),
the file-batch downloader and the app. The sheet (22 kB, 7.6 kB gzip) and
Defuddle (309 kB, 87 kB gzip, only to extract a page) load separately.

## Magazines

A synced issue adds the Magazines tab to the mobile shelf and a Magazines
button to the desktop header. Open a cover to browse in editorial order.
Choose All issues under a cover or in the issue header to browse that
publication’s archive. Use Search to find stories across issues. The bookmark or a swipe on the
contents row saves one story to Inbox. A story marked Original opens a
publisher link from its detail screen.

From the Workbench root, use `bun run wb arctic magazines` to preview
discovery for the signed-in account. It checks saved article domains against
four templates in `scripts/magazines.ts`. Asterisk and The Atlantic publish
contents directly, Works in Progress links to numbered issues, and The New
Yorker publishes a magazine RSS feed that identifies the current contents
page. Each parser accepts only that publication's own story links. A layout
failure leaves previous issues intact.

- `bun run heavy bun run wb arctic magazines --apply` publishes the latest
  contents and tries up to 12 missing stories. Set `--limit 65` for a longer
  initial run. A refresh can send public story URLs to Unwall for The Atlantic
  and The New Yorker. Publisher extraction follows when that fails. The
  length and challenge checks are heuristics and cannot prove completeness.
- `bun run wb arctic magazines archive asterisk` and
  `bun run wb arctic magazines archive works` preview numbered issues of
  Asterisk and Works in Progress for accounts that have saved their stories.
  Add `--apply` to sync the index and up to 12 missing copies, or use
  `--apply --limit 250` for a larger backfill. Run imports through
  `bun run heavy`. Daily refreshes still fetch just the latest issue.
- `bun run wb arctic magazines install` opts this account into a separate
  macOS LaunchAgent that runs on load and daily. Keep the checkout in place.
  Use `bun run wb arctic magazines status` or `bun run wb arctic magazines uninstall`
  to inspect or remove that job. The hourly backup is independent.

The CLI writes `magazine/<publisher>-<edition>` records to `arctic-content`.
Story bodies are separate, reuse `content/<id>` and are read through the
usual file cache. A daily run refreshes current issues and retains earlier
editions. Cover images come from publishers. Opening an unsaved story can
sync progress and annotations using the ordinary article identity. Only
explicit Save writes the article to the library. The magazine index is
web-only. No new service or sync schema is required.
