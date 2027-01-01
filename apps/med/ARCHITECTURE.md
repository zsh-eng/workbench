# Med architecture

Med is a local Node host and a compiled React app. The host reads Git, local
files, vaults, and agent transcripts, and serves an authenticated HTTP API. The
browser renders diffs, files, notes, and sessions. Selecting a commit reads Git
objects; it does not change HEAD or check out files.

Related: [file browsing](docs/FILE_BROWSING.md), [agent sessions](docs/SESSIONS.md),
[agent integration](docs/AGENT_INTEGRATION.md), [generated files](docs/GENERATED.md),
[usage](docs/USAGE.md), and [testing](docs/TESTING.md).

## Layout

```text
┌ Threads ──────────┬ Changes ──────┬ Review ─────────────────────────────┐
│ New thread     ⌥N │ Path filter   │ Title · branch · range              │
│ workbench         │ Tree and      │ Changes · Commit · file tabs        │
│   Task A  +12 −3  │ counts        │ File A header                       │
│   Task B  ◌       │               │ Hunks · source selection · notes    │
│ blog              │               │ File B …         One scroll surface │
│   Task C          │               ├ Session ────────────────────────────┤
│                   │               │ Prompts, replies, tool calls        │
│ Repositories   10 │               │ Message box                         │
├───────────────────┴───────────────┴─────────────────────────────────────┤
│ Connection · file totals · request / parse / first-frame timing         │
└─────────────────────────────────────────────────────────────────────────┘
```

The sidebar lists the tabs: the threads that the user has open, by repository
in the user's order, with each lead session's state and its Claude subagents.
The other threads are history ([threads](#threads)). The workspace beside it is a tree of
panes ([panes](#panes)): the review, and Changes, Session, Files, and Preview
around it.

All changed paths stay in the tree. Selecting a path shows it in the one
continuous diff stream. Binary files, oversized files, and entries without a
text patch get metadata rows; Med does not invent empty patches. Pierre's
virtualizer mounts only nearby rows.

Branch tabs map local refs to the worktrees that Git reports. An attached
branch opens its working changes; a branch without a worktree opens its
committed snapshot, without working-copy controls. A stale worktree mapping
falls back to the snapshot. No tab action runs checkout or switch.

Files are a page of the review, beside Review, Changes, and Commit: the tree
as its sidebar, and tabs of the open files and Search. The other pages have
no tabs. Attached worktrees give current files; other branches give an exact
commit tree.

## Boundaries and dependencies

```mermaid
flowchart TB
  CLI[CLI: repository, patch, or file pair] --> Host
  subgraph Host[Local Node process]
    Git[Git CLI: history, objects, diff] --> Review[Review service and bounded caches]
    Watch[Metadata watcher and live worktree hints] --> Events[Revision events]
    Review --> API[Native HTTP server and Zod contracts]
    Notes[Session note authority] <--> API
    Assets[Vite production assets]
  end
  API <-->|Authenticated fetch| Data
  Events -->|Authenticated streaming fetch| Data
  Assets --> Browser
  subgraph Browser[React application]
    Data[Controller: cancel, cache, reject obsolete responses] --> Parse[Latest-only patch worker]
    Parse --> Projection[Retained Hunk semantics and Pierre projection]
    Projection --> Code[Pierre CodeView: continuous diffs]
    Projection --> Tree[Pierre Trees: changed files]
    UI[Base UI controls and StyleX shell] --> Data
    Pool[Bounded Pierre syntax worker pool] --> Code
  end
```

| Responsibility                               | Implementation                                                                                 |
| -------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| Diff rendering, line virtualization, context | `@pierre/diffs` uses one CodeView for rendering and virtualization                             |
| File trees                                   | `@pierre/trees`                                                                                |
| Syntax tokens                                | `@pierre/highlights` ([syntax highlighting](#syntax-highlighting))                             |
| Editing                                      | CodeMirror 6 and `@workbench/markdown-editor`, loaded on demand                                |
| Selectors, menus, dialogs, tooltips          | `@base-ui/react`                                                                               |
| Layout, themes, focus, density               | StyleX and a small CSS reset                                                                   |
| Markdown                                     | Shared Pierre Words tree, rendered by the window or a preview worker. KaTeX and Pele on demand |
| Separators and status elements               | Local React, HTML, and SVG                                                                     |
| Browser state                                | Local controllers and React external-store subscriptions                                       |
| Review semantics                             | Pinned Hunk source ([Hunk provenance](#hunk-provenance))                                       |
| Runtime schemas                              | Zod                                                                                            |
| Git and processes                            | Node subprocess API and the installed Git CLI                                                  |
| Watch hints                                  | Native recursive watch on macOS and Windows; bounded Chokidar fallback, reconciliation         |
| HTTP and SSE                                 | Native Node HTTP and browser fetch                                                             |

Med needs no Hono, Express, query framework, router, generic state store,
splitter or pane library, daemon broker, or desktop framework. The installed app serves
its compiled assets. It never loads the reviewed repository's Vite config or
runs its scripts. [Dependencies](../../docs/DEPENDENCIES.md) says when to build
our own code and when to take a dependency.

Vite 8 supplies Rolldown and Oxc. The React plugin uses Oxc; the StyleX plugin
still uses Babel at build time. Oxlint runs StyleX's validation plugin, and an
integration test confirms that an invalid StyleX declaration fails. Oxfmt
formats; TypeScript and Vitest check. The lockfile pins all versions.

## Syntax highlighting

Pierre's own highlighter, `@pierre/highlights`, colours every view: diffs and
files through `@pierre/diffs` (`preferredHighlighter: "highlights"` on the
worker pool in `main.tsx`), and Markdown code fences and the file editor
through `src/web/highlighting/highlighter.ts`, which asks Pierre's shared
highlighter for tokens. It is written in WebAssembly, needs no grammar
downloads, knows 152 languages, and reads Shiki's themes, so Med's themes
(`pierre-theme.ts`) colour code the same way in every view. A language it
does not know reads as plain text.

A file read resolves the language during I/O and starts bounded highlighting
when the response arrives, before React mounts the view. The viewer joins that
task through Pierre's cache key.

## Requests, identity, and invalidation

```mermaid
sequenceDiagram
  participant U as User
  participant C as Browser controller
  participant H as Local host
  participant G as Git
  participant W as Patch worker
  participant V as Pierre stream
  U->>C: Select comparison
  C->>C: Cancel old fetch and parse; check bounded cache
  C->>H: Review request with comparison
  H->>G: Resolve objects and obtain bounded patch / metadata
  H-->>C: Review ID, resolved endpoints, files, patch, timing
  C->>W: Parse patch
  W-->>C: Parsed file metadata
  C->>C: Reject result if selection changed
  C->>V: Project all files; render visible rows
  V->>H: Request full source for context expansion
  H-->>V: Matching immutable bytes, or stale error
  G-->>H: Worktree or metadata watch hint
  H-->>C: Revision event
  C->>C: Refresh affected mutable view
```

The first request sends one bounded patch and all file metadata. A latest-only
worker parses it; a new parse stops obsolete work. Full source reads occur on
demand, for context expansion.

Full object IDs permit immutable caching. Symbolic revisions, patches, file
pairs, and working changes are read again. Fetches and note loads carry request
generations, so a late response cannot replace a newer comparison. Note
changes carry an expected revision, and the server rejects outdated changes.

Notes survive refreshes. Notes on changed files become stale; notes on missing
files become orphaned and stay accessible. Med does not move notes to new line
numbers. Branch review notes live in host memory; saved reviews use a
persistent store.

Immutable context comes from resolved Git objects. Mutable context checks its
captured file and index signature before Med returns it. File pairs use frozen
byte snapshots; standalone patches do not claim full-source authority. A stale
source request fails; it does not mix current contents with an old patch.

Watch events are hints, not content. Commit comparisons watch Git metadata
only; working views watch the worktree. Med coalesces events, and a periodic
safety check finds missed changes: each minute while a window shows the
checkout, else each 10 minutes. A watcher of Git metadata checks its signature
(below) without Git; a worktree watcher runs `git status`. A reconnect
refreshes, also when a revision repeats. A refresh can replace the whole patch.

The host answers Git questions from a cache (`src/host/repository/cache.ts`,
`events.ts`), so a switch or a cold open runs no Git when nothing changed:

- Answers from Git metadata (a checkout's HEAD and branch, worktrees,
  branches, push targets) stay while the family's Git signature is the same.
  The signature is file metadata only: refs, HEADs, indexes, the config,
  worktrees, and each checkout's folder and `.git` entry. Git writes these
  through a rename, so a change gives a new inode.
- Answers from working files (drift, the file list, live Changes, project
  symbols) also need a ready watcher of the worktree and no event since. Each
  file event changes the checkout's revision at once, before the watcher's
  delay. Live Changes that open again get the last review, with the same ID.
  Project symbols rank the last Ctags read at each key
  (`WorkingTreeSymbols` in `host/search/symbols.ts`, [numbers](docs/perf/SYMBOLS.md)).
- The event stream's `ready` names the checkout's revision. A workspace that
  shows again reloads only when it changed while it was hidden.
- A checkout's work and its Changes counts for the thread list read again
  only when its Git signature, or for working changes its revision, changed.

Review and source caches have byte and entry limits (`src/shared/byte-lru.ts`).
Pierre gets a separate render copy, because context hydration changes metadata.
Cache limits are not a process memory limit. Host requests, event streams, file
inputs, note text, and note count have limits too.

### Public web assets

Only versioned `/assets/` JS and CSS from 1 KiB to 2 MiB are candidates for
gzip. The packaged executable embeds one copy of each file, precompressed
when that saves space. A browser can receive those bytes directly, and the
host expands the file asynchronously for an identity client. The Node build
keeps the ordinary Vite tree and compresses on demand, sharing concurrent
requests. Its per-host cache counts pending and finished entries against 128
files and 8 MiB of original bytes. A burst beyond the budget can use the
identity representation. No interactive page or API response goes through
this compressor.

GET and HEAD negotiate the same representation with `Accept-Encoding`.
A response that may vary carries `Vary: Accept-Encoding` and the selected
length. The host returns 406 when the client excludes every available
representation. Tests cover the wire contract and cache reuse in
`tests/host/host.test.ts` and `tests/host/static-assets.test.ts`.

## Repositories and workspaces

A repository family is identified by its canonical Git common directory.
Linked worktrees share its opaque registry ID; separate clones have separate
IDs. Tab identities combine the repository ID with a branch name or a detached
worktree path. File sources keep their exact repository path and, for
committed content, the object ID.

The host validates registered paths before reads and routes search to the
owning repository. Discovery replaces worktree membership, so a removed path
loses access. Removing a registration revokes its sources and review IDs and
releases its watchers and search service. Registration never changes files or
branches.

A workspace is a task: a branch or detached worktree, a saved review, or a
vault. `data/workspaces.ts` keeps identities and display text in `localStorage`
(`med:workspaces:v1`, at most 24), and windows share the list through `storage`
events. Each window keeps its own active workspace. The first branch workspace
is the home and cannot close. A branch change in a workspace cancels old
requests, restores that branch's navigation, and reloads mutable content.

`WorkspaceHost` (`components/Workspaces.tsx`) owns the store, the address,
the thread sidebar, `⌘1`–`⌘9` (the tabs in sidebar order), `⌘0`, `⌘⌥W`, `⌘⌥T`,
and the `⌃Tab` switcher, which also searches history. Each workspace has its
own review controller and `App`. The tabs stay mounted in React `<Activity>`,
shown in this window or not, as a terminal keeps its open tabs: one leaves
memory when it closes. Beyond 16 tabs (`TABS_MOUNTED`), the ones shown least
recently leave memory and stay in the sidebar. History never mounts until it
opens. Of the other workspaces, such as branches, the six most recently shown
stay mounted; older ones are disposed and load again when shown. A thread
takes about 5 MB of JavaScript heap and 15 MB of renderer memory; one with a
12,000-line diff about 14 MB of heap. Activity runs effect cleanups when it
hides a workspace, so objects that live as long as the workspace register with
`useDisposeOnClose`. `tools/pierre-keep-alive.ts` and `StableFileTree` keep
Pierre's views and trees while a workspace is hidden. When the browser is idle,
the pool mounts the next workspace in advance, one at a time, also beneath
the Sources page, so the first `⌘1`–`⌘9` after a reload shows a loaded thread.
`⌘1`–`⌘9` read the thread's saved review and session at the key, before its
workspace mounts, as a pointer that rests on a row does.

A pointer that rests on a thread row for 60 ms reads the thread's saved review,
its diff, and its checkout's session (`prefetchSavedReview` in
`data/controller.ts`). The controller takes that read when the thread opens, if
it is less than 10 seconds old, and does not read the saved review again within
2 seconds. A saved review opens with the checkout's session, not
`GET /api/repositories`: the session reads that repository again from Git and
lists the others as the host knows them, and the diff reads at the same time.
The saved diff needs no Git, so it shows when it arrives; the session then
adds the Git parts, such as the Commit tab, in one update. When the Session
pane is open, the session leads: the workspace shows when its thread is ready,
and the saved diff and the Git update wait for the controller's `lead` option
until the thread has painted (at most 600 ms). The page has one main thread,
and a large diff takes it for tens of milliseconds. The diff view's key
names the saved target, not the checkout, so that update does not mount it
again. Each Git process costs about 10 ms on macOS, so the open waits on as few
dependent reads as it can. The host lists repositories in parallel and shares
one listing among concurrent callers.

Only the workspace on screen keeps its live-update stream; `resume()`
reconciles without clearing the screen when the checkout's revision changed
while the workspace was hidden. Every event stream of a page is a
channel of one live stream (`data/live.ts`): a WebSocket at `/api/live`, or an
event stream where a WebSocket cannot open. A WebSocket does not count toward
the browser's six connections to one host, so windows and tabs do not starve
each other's requests. Agents announce new reviews on `GET /api/windows`. One
window holds that stream under a Web Lock and passes reviews to the other
windows on a `BroadcastChannel`.

A saved review opens at `/r/<code>`. The code is the full 12-byte ID encoded
as base64url (`shared/review-link.ts`). It needs no index and carries no title
or launch token. The CLI checks `shortLinks` on the window announcement and
uses the original `/review/<id>` form for an older server. The default window
keeps the address through reloads and resizes, then restores the thread on
dismissal. Thread and session links keep their existing paths.

`src/web/main.tsx` selects the window and authorizes it before mounting.
Repository file links go to `useFileWindow`, and a vault link with a file
opens `NoteView`. Direct local files load `StandaloneFiles`. They share
`LiveMarkdown`, which adapts the host's checked writes and local image
routes to `@workbench/markdown-live`. The live package also supplies Damai's
language, visual blocks, links, completion and editor theme.

`markdown-buffer.ts` keeps pending text per file and serializes writes.
The expected identity always comes from the read or successful save on which
the draft is based. A conflict blocks further saves across reloads until the
reader explicitly resolves it. Switching to inline comments waits for a
successful save. Code, Git commits and agent transcript rendering keep their
respective read and edit paths.

A checkout's search reads its working files (`searchBrowse` in
`host/repository/inspect.ts`): one `git grep --untracked -l` lists the files
that hold the query, tracked with uncommitted changes or untracked and not
ignored, and the confined file reader reads them for the matched lines. The
reader refuses links and paths through links or into nested repositories, so
Git's list needs no `lstat` of every file. With warm caches this takes about
22 µs a file: 0.05 s for the Workbench checkout (2,400 files), 0.4 s for
18,500, 0.8 s for 37,000, and 1.8 s for 74,000 (copies of Workbench).
A checkout of more than 20,000 files (`MAX_WORKING_SEARCH_FILES` in
`host/search/service.ts`) searches its last commit in the Zoekt index when the
index has it, as ⌘⇧O does above the same size, and says that uncommitted
changes are left out. A commit's search uses the index, or Git on the commit's
tree.

Match case goes to the host (`matchCase`), so the 200-line cap counts only
the lines as typed: Git drops `-i`. The index matches in any case; its answer
is filtered by case when it is complete, and Git searches the same commit
when the index stopped at its cap. The file workspace store keeps the option
with the Search tab's query (`searchCase`).

A search that answered carries no message about the index: Git's results give
only the index state. When the helpers are not installed, the first Git search
in a host's run that takes a second or more (`SLOW_GIT_SEARCH_MS`) carries one
quiet line on where the index would help, which the Search tab and the content
picker show. Project symbols that need the index say why they cannot answer
and that file symbols still work.

The host returns one line for each match. The view shows two lines around it
(`data/search-excerpts.ts`) from the files that the search read. A working
file is read again for each search, and a read that no longer holds the
matched lines shows plain lines until the new read arrives. It reads a
file only when the file's results come within 600 px of the view, three at a
time, and highlights the whole file with the Pierre worker pool that the file
view uses, so a line in a block comment has the comment's colors. Until then
each match shows its line as plain text, with empty rows around it, so the
list does not move when the file arrives. It keeps up to 60 read files.

The row's tabs keep the order in which they last showed (`recent` in
`data/file-workspace.ts`). Closing the tab on screen, Close all files, the
Commit tab's `q`, and a full row's eviction all use that order.

### Threads

A thread is an agent session, keyed `<agent>-<session id>`, with its reviews:
the ones that it handed off, and the pull requests added to it. A review
that no session handed off is a thread of its own, keyed by the review's ID
(`threadOfReview` in `src/shared/threads.ts`). A review joins a thread
through its `session`, so a thread lists many (`ThreadReview`: the change,
its place, and its pull request) and shows one at a time. The review on
screen projects its place: selecting a review moves the workspace to its
checkout, and Review, Changes, Commit, the file list, search, and open files
are that checkout's (`reviewPlace` and `reviewChanges` in
`src/web/data/review-place.ts`). A session is not tied to a folder: the
agent's place is the checkout where it works now, the newest of its
transcript's folders in a registered checkout. The thread's view is apart
from it: the view starts at the newest review, or with none at the agent's
checkout, and after that the reader moves it, with a review, a branch, or a
checkout (`origin`, `view`, and `follow` in `src/web/data/controller.ts`).
Two things move it without the reader: a new version of the review on
screen that is in another checkout, and a reload or a switch to another
review of the thread, which start the view again (the controller is new).
Changes are the reader's choice when there is one, else the checkout of the
review on screen, else the place where the view started. The snapshot's
`apart` says that Changes are a choice that is not the review's checkout. The sidebar lists the sessions that Med
started or the user kept, the sessions that handed off a review, and those
that worked in a registered repository in the last 7 days
(`src/host/session-index.ts`, [found sessions](docs/SESSIONS.md#found-sessions)).
The threads that the user has open are tabs; the others are history.
`src/host/thread-store.ts` keeps, by thread ID, which threads are tabs, when
each closed, the name that the user gave it (`POST /api/threads/:id/name`),
its chosen base (`POST /api/threads/:id/base`), the pins, and the seen marks,
with a short record of the session and its last place, in `threads.json` in
the state directory. A first start reads the `tabs.json` of a Med before it
(`src/host/thread-migration.ts`) and renames it `tabs.json.before-sessions`. A name shows as `title`, with the agent's title in
`agentTitle`; a hand-off that changes the review's title leaves it. `src/host/thread-service.ts` builds the lists:

- `GET /api/threads/events` sends the tabs with the registered
  repositories, and sends them again when they change. One read serves all
  windows (`src/host/thread-feed.ts`): every 1.5 seconds while a window
  listens, which reads file times only, and at once when a tab opens, closes,
  or moves, or when a checkout's work changes. A tab's state
  comes from its lead session (`src/host/agent-status.ts`), its Git work from
  `checkout-work.ts`, and its Claude subagents from `thread-subagents.ts`
  (`<session>/subagents/agent-<id>.jsonl` and its `.meta.json`, which names
  the task and the tool call that started it).
- `GET /api/threads/history` lists the closed threads and the found sessions
  that are not tabs, newest first. The host reads
  no agent state for history; it reads each first prompt once, for search.
- `POST /api/threads/:id/open`, `/close` (with `removeWorktree`), `/delete`,
  and `POST /api/threads/reopen` change the tabs. `med thread` uses the same
  routes. `/archive`, from before tabs, closes or opens. A session's routes
  are `/api/sessions/:key/…`: its transcript, turns, agent inbox, fork, and
  the session that Med runs.

The thread list reads the checks of each session's last turn (`turn.checks`,
`src/host/session-checks.ts`): the test, lint, type-check, and build commands
in its tool calls, cached by transcript size and time, which the turn recap
shows.

A new thread, a hand-off, an adopted session, and Keep in Med open as tabs. A
found session opens as a tab once, when Med first sees it work. The browser
closes a tab on its own when its work has landed (`landed` in
`web/data/tabs.ts`), from the window used last, never when `unlanded` is
unknown or the tab's workspace has unsaved drafts (`unsavedFiles`, which
counts the drafts that wait in the window too).

The signals for tabs that need the reader are in `web/data/signals.ts`. Each
window sets the installed app's badge to the same count, from the same list.
A window holds the shared Web Lock `med:looking` while it is visible or
focused. The window that holds the lock `med:notifier` sends the opt-in
notifications, and only when no window holds `med:looking`.

At start and once a day, the host prunes history: 180 days after the close it
deletes the thread with its reviews. Over the 512 MiB storage budget, the
reviews that closed first give up their captures first.

`POST /api/threads` starts a thread. With a worktree, the default, the host
names a branch for the task (with `-2`, `-3`, … when the name is taken), adds a
linked worktree for it in the state directory
(`worktrees/<repository>-<id>/<branch>`), and starts the agent there on the
task. The thread is the new session; it has no review until the agent hands
one off. `POST /api/threads/:id/close`
with `removeWorktree` also runs `git worktree remove` without force, so Git
keeps a worktree with changes and the host returns 409; it refuses a worktree
that another tab uses. The branch stays.

`med thread read` and the browser share the provider parsers. The host
reuses the verified transcript path within one request. The browser can
expand subagents. A text read needs only the parent, so it never opens a
child transcript. It starts with a 64 KiB tail for `--last` or 256 KiB for
the default text budget. The window grows as needed, with reads of at most
4 MiB. A second prompt boundary guards against partial prompts. `--all`
starts at byte zero. Each read pins an open file and replays the window in
order through one parser, discarding tool bodies and images. The prompt
index publishes byte offsets only for complete records. It expects append
or atomic replacement and checks the header and old end before extending
the index. An in-place rewrite confined to the middle can go undetected
when the file grows.

To measure the host and CLI separately after `bun run heavy bun run build:med`,
run `bun run heavy node apps/med/scripts/perf/thread-read.mjs 6631` at the
root with a free port. It uses a disposable home, generated transcripts and
a local host. Two warmup calls precede each timed series. Pass a built
`dist/cli.js` and a packaged executable as the next two arguments to include
fresh launches of the packaged CLI.

### Panes

`data/pane-tree.ts` holds the layout as pure functions over a tree: a leaf is
a pane ID, and a split has an axis, children, and sizes. They insert, remove,
move, swap, resize, balance, and lay out panes. A pane has a minimum of
220 × 120 pixels: `fitted` raises a child below its minimum and takes the room
from its siblings in proportion, and `fit` leaves out panes in tree order,
except the focused and fixed ones, until the rest fit.

`components/PaneTree.tsx` places each pane at its rectangle with absolute
positions, so a new layout moves panes and does not mount them again. Focus
and the entering pane live in a small external store, so a focus change does
not render `App` again. A drag of a pane's grip shows the drop zone on the
pane under the pointer: a side places the pane there, and the middle swaps the
two. Each workspace saves its tree and zoom in `localStorage`
(`med:panes:v1:<key>`).

A list beside the diff in one pane (the Changes rail, the Guide's rail, and
the Commit tab's files) is a column, not a pane. `components/ColumnResize.tsx`
gives it a handle that acts as a pane's gutter: drag, ← and →, and a
double-click or Enter for the first width. A column has at least 180 pixels and
at most 60% of its pane, and it gets less in a narrow pane, so the diff keeps
480 pixels. Med keeps one width for each kind of list
(`med:column:v1:<kind>`). A cut name shows whole in the app's one tooltip:
`clippedTooltip` in `components/ToolButton.tsx` marks a row, and the tooltip
opens only when a `[data-clip]` part, or a file tree's truncated text, is cut.

The view settings, such as wrapping and the diff's layout, are one word each
in `localStorage` under a `med:` key. `data/view-settings.ts` reads and
writes them: a missing or unknown word is the default, and a change reaches
the other workspaces and windows through the store and storage events. The
keys that earlier versions wrote stay the same, so stored choices carry over.
[View settings](docs/usage/layout.md#view-settings) lists them.

A theme is a whole look (`Aesthetic` in `themes.ts`): fonts, corners,
hairlines, selection, buttons, label case, and shadows, as `--med-*` variables.
Code stays in Paper Mono. Fonts and icons ship with Med. See
[theme sources](upstream/THEMES.md).

## Git behavior and limits

Med runs the Git CLI with argument arrays and an explicit repository
directory. It disables external diff helpers, textconv, and repository
fsmonitor hooks. It limits subprocess output while it reads, cancels obsolete
processes, and enforces timeouts. It discovers worktrees with Git; it does not
assume that `.git` is a directory.

| Mode      | Before                     | After                                   |
| --------- | -------------------------- | --------------------------------------- |
| Working   | HEAD or empty tree         | Worktree, including untracked additions |
| Staged    | HEAD or empty tree         | Index                                   |
| Unstaged  | Index                      | Worktree, including untracked additions |
| Commit    | First parent or empty tree | Selected commit                         |
| Range     | Resolved base              | Resolved head                           |
| File pair | Explicit old file snapshot | Explicit new file snapshot              |
| Patch     | Patch-provided before side | Patch-provided after side               |

A range compares its two endpoints. `mergeBase: true` first resolves one common
ancestor; no merge base or more than one gives a clear error. Saved reviews
freeze the resolved endpoints. A worktree selection reads another working
directory and index, with shared Git objects; it does not run `git switch`.

**Push.** The Push dialog publishes one exact commit to a named branch of a
configured remote. The host validates refs, keeps push hooks, and disables
force, mirror, tag following, and recursive submodule pushes. It rejects
remotes with more than one push URL and does not show remote diagnostics,
because they can contain credentials. No browsing or comparison action pushes.

**Commit.** The Commit tab (`src/host/repository/commit-flow.ts`) is the only
part of Med that changes the index, discards working changes, or makes
commits. Stage and unstage take whole files, and each path is literal
(`GIT_LITERAL_PATHSPECS`); paths go to Git on standard input, so their number
has no command-line limit. A hunk is named by its text from the file's
patch (`src/shared/patch-hunks.ts`): the host reads the patch again, finds
the same lines, at new numbers after another hunk was staged, and applies
that one hunk with `git apply --cached`, or `--reverse` to unstage. The
hunk's patch changes the file's new path only, so a staged rename stays; a
new or deleted file is one hunk and stages whole. A hunk with bytes that are
not UTF-8 is refused, because its text would reach Git with U+FFFD in their
place. A discard runs only after the user confirms, and only when Git still
has what the confirmation showed: the hunk, or the file's stamp, a hash of
its two patches (and of its index entries and file sizes and times when the
patches are too large or binary). An unstaged hunk is reverse-applied to the
working file; a staged hunk, after both checks pass, to the working file and
the index. A file goes back to the index, or with staged changes, to HEAD
(the empty tree before the first commit) with `git restore`; a file that Git
does not track is deleted. A discard changes only the file's own path and,
with staged changes, the path a rename left; it refuses a folder or submodule
at either path, and a new file at the rename's old path. A commit
sends its message on standard input with the index key that the view showed: a
hash of HEAD and of each index entry that differs from HEAD. It also names its
files with what the tab showed of each: the blob on the diff's index line, or
for a new untracked file the SHA-256 of its text. If the index, HEAD, the
files, or their content changed, the host returns 409 and commits nothing.
Commit all (nothing staged) stages its files in a copy of the index
(`GIT_INDEX_FILE`), as `git commit -a` does; after the commit, `git reset`
sets those paths in the real index to the new HEAD. Hooks run as in a terminal,
without an editor or a credential prompt; when a hook stops the commit, the 422
response has the last 8,000 characters of its output. Push from the Commit tab
uses the same exact-commit push, to the branch's upstream; a branch without an
upstream pushes only after the user agrees. There is no force push, amend, or
branch switch.

**Generated files.** `src/host/repository/generated.ts` marks each
`ReviewFile` with `generated: { kind, source? }` from Git attributes, the
first lines of the file, and the path rules in `src/shared/generated.ts`
([design](docs/GENERATED.md)). It runs `git check-attr` only when the
checkout has a root `.gitattributes` or `info/attributes`, and reads headers
from the patch or with `open` (at most 1,000 files, 1 KiB each), so a review
without attributes starts no more Git processes. Provenance
(`POST /api/review/provenance`) and dependency lookups (`POST
/api/dependencies`, deps.dev, kept in `dependency-info.json`) run after the
diff shows, and lookups only after the user turns them on.

## Saved reviews and agent sessions

The CLI uses a stable default port (6330) and a private state directory
(`~/.local/state/med`). A persistent credential and a connection record for
each port let `review repos` and `review create` find the running host. Without
`--port`, a client command uses the default port, or else the one live host on
another port (a service that kept the old default, 4173). The
browser exchanges the launch token for a same-origin HttpOnly cookie, then
removes the token from the URL. Saved links contain only a review ID and cannot
register repositories.

`src/shared/saved-review.ts` defines a review bundle with one or more
repository and comparison targets. Before it writes a bundle, the host resolves
commit references and captures the patch and the supported source bytes.
Comments are kept for each target; feedback export and clear apply to the whole
bundle. Revision checks stop a stale clear from deleting newer comments. Atomic
private files and a cross-process write lock protect the records. Saved source
does not follow watcher events.

A thread's bundle is its **Review**: the versions (the bundle's iterations)
that the agent hands off with `med review create --key` or
`POST /api/reviews/:id/versions`. A thread that New thread, Keep in Med, or
`med thread adopt` makes saves only its checkout (`checkout`: repository,
path, branch) and no target. Its **Changes** are a live comparison of that
checkout, which Med never saves: a `working` comparison with `base`, from the
merge base of the base branch and HEAD to the working files, on a branch
other than the base, and plain working changes on the base. The base is the
one that the reader chose for the thread's checkout (`POST
/api/threads/:id/base`), else the base branch that the review on screen
names for its checkout (`reviewBase` in `src/shared/saved-review.ts`: the
`main` of a range `main..week-view`, while the repository has that branch),
else the repository's main checkout's branch. `POST /api/reviews/:id/details` with `checkout` moves the
thread to another checkout of a registered repository or keeps a base; the
host, the thread list, and the browser read both through `threadCheckout` and
`changesBase`. A review's ID names its diff, so two bases with one merge base
share a review; the live review cache in `server.ts` serves a review again
only for the comparison that it was loaded for. A Git comparison
can keep only `paths` (literal pathspecs; an empty list keeps no file), or the
files that a Claude Code or Codex `session` edited: `/api/review` reads them
from the transcript (`src/host/session-edits.ts`) and asks Git for those
paths. A saved target keeps paths, never a session. The thread list
(`src/host/thread-service.ts`) counts a tab's Changes until its first
hand-off (`src/host/checkout-changes.ts`, read in the background every 30
seconds, and at most every 4 seconds while a session changes), and marks a
checkout that is shared: the repository's main checkout, or one with two or
more tabs' sessions. A bundle made before Changes were live keeps its
first capture as version 1; the browser treats an empty capture alone, with
no brief or guide, as no Review (`hasReview` in `src/web/data/controller.ts`).

In the browser, the controller's `inReview` says whether the diff is the
Review's (a version, or a commit of its range) or the live Changes. The pane's
tabs map to it: **Review** is the Guide or the `changes` view in Review, and
**Changes** is the `changes` view outside it. The controller keeps the last
live comparison that the reader chose, so Changes come back as they were.

A bundle can hold a Markdown brief and pinned notes. `src/web/data/brief.ts`
resolves each link to a changed file and line range (exact path, then a unique
path suffix) and shows the cited range as an excerpt. A reference to a file that
the change does not touch resolves against the checkout's file list
(`data/file-refs.ts`, the index that session links use); its excerpt reads the
file from the checkout when it scrolls near. A bundle with a pull
request URL can show GitHub comments: `GET /api/reviews/:id/pull-request` runs
`gh api` with GET requests only and keeps the result for 30 seconds. Med never
writes to GitHub. Thread lines refer to the pull request's head commit, so
`src/web/data/pull-request.ts` shows a thread at its line only when the diff's
head is that commit: a Review version, or Changes. For working changes,
`/api/review` gives `headCommit` (HEAD) and `uncommitted` (the files that differ
from HEAD: staged, unstaged, or untracked); a thread in such a file stays in
the panel with its reason. A thread that New thread or adopt made has no pull
request link at first. While its tab is open, `src/host/pull-request-links.ts`
asks `gh pr list --head <branch> --state open` for its branch: at once, after
its refs change, and at most every 5 minutes. It links the first open pull
request that it finds, and then stops. It does not ask for threads in history,
for the base branch, or when `gh` is missing or not signed in.

Each review has at most one pull request, and a thread row carries each
review's (`reviews[].pullRequest`: the link, the number, the title, and the
state). The thread list asks GitHub nothing: the state is what the host's
last read of that pull request said, from the comments or the Pull request
tab of a review on screen, or from a pull request's job, kept in memory. A
pull request that no read has asked about since the host started has no
state. `POST /api/pulls` with `thread` (⌘K **Add a pull request…**, `med
thread pr`) runs the job of a pasted link (`src/host/pull-workspace.ts`) and
saves the review with the thread's session, so it is one more of the
thread's reviews. A review that is another session's stays there: the job
fails when it has read the pull request, before it touches the worktree. A pull request's review has its own key
(`pullReviewKey`), which is a thread's hand-off key only when Med started
the session on that pull request.

The pull requests page (`src/web/components/PullRequestsPage.tsx`) lists the
open pull requests that involve the user. `GET /api/pull-requests`
(`src/host/pull-inbox.ts`) runs two GitHub searches for each GitHub host with
`gh api graphql`. The host keeps the last answer for each scope (the
registered repositories, or all of GitHub) in memory and in
`pull-requests.json` in the state directory, so all windows, a reload, and a
restart share it. `read=kept` gives that answer at once, `read=fresh` one from
under a minute ago, and `read=new` a new read. Requests share the read that
runs, but `new` shares only one that started after it was asked for. With no
answer kept, each waits for a read. A failed read keeps the last lists and
adds `failed`, with its time and reason; it counts as a read for `fresh`. The
page asks for `kept`, then `fresh` when that answer is a minute old, then
`fresh` every 2 minutes while the window shows and when it shows again; the
refresh button asks for `new`. A search costs about one point of GraphQL's
5,000 an hour.

The Pull request tab shows the agent's draft until the review has a pull
request, then `src/web/components/PullRequestView.tsx`, for a review that is not
a stack. `src/host/repository/pull-request-live.ts` reads what the comments read
leaves out: `GET /api/reviews/:id/pull-request-live` runs `gh pr view --json`,
`gh pr checks --json` and a REST compare, with a 30 second cache that pages
share, and asks `gh api rate_limit`, which costs no API call. The checks come
from `gh pr checks` and not from `statusCheckRollup`: only it knows each run's
trigger, so it can leave out a run that a later run replaced and keep a check
that runs for two triggers. Times cannot tell those apart. It keeps GitHub's
words as strings, so a new value does not break the tab, and it normalises what
gh prints: Go's zero time, and a service's link that is not a web link. Only the
tab asks for this read. `src/web/data/live-pull-request.ts` paces
it by what can change and by the API limit, and stops while the tab, the
workspace, or the window is hidden. A failed job's log
(`GET /api/reviews/:id/pull-request-log`) reads only on a click.

The page's `img-src` is `'self'`, and an attachment on GitHub needs a sign-in, so
a description's image comes through `GET /api/reviews/:id/pull-request-image`.
GitHub's rendered description (`bodyHTML`) holds a signed link, good for 5
minutes, for each attachment, and GitHub's own proxy for an image on another
site. The host keeps that map for 4 minutes and fetches only a link from it, on
GitHub's hosts, with no sign-in. It takes no address from the page.

A bundle and each version can hold a guide (`src/shared/review-guide.ts`): a
summary and segments, each with file patterns and the agent's comments on
lines. The host checks it with the shared schema on create and on
`POST /api/reviews/:id/guide`. For a commit range, a capture also records up to
50 commits of `base..head`. `src/shared/guide-paths.ts` matches a segment's
paths, folders, and globs to changed files. The CLI uses it after create and
update to print the files that the guide leaves out or names twice, after
pulls.review's coverage check; `src/web/data/guide.ts` uses it to place each
segment and comment, and files that no segment names form a last automatic
segment. The Guide, in the Review tab, reuses the
diff stream with only the segment's files, so it keeps virtualization,
annotations, and notes. Viewed marks (`src/web/data/viewed.ts`) are kept in
`localStorage` for each review, keyed by path and new blob ID, so a changed
file shows as unviewed again.

A bundle records the agent sessions that worked on it. The host converts a
session's Claude Code transcript or Codex rollout to Agent Client Protocol
`session/update` shapes and streams them (`src/host/agent-transcripts.ts`); see
[agent sessions](docs/SESSIONS.md). The CLI contract and data limits are in
[agent integration](docs/AGENT_INTEGRATION.md).

**Messages.** `src/host/agent-inbox.ts` keeps each thread's messages to its
agents, in `agent-messages/<review>.json` in the state directory. A session
that Med runs gets a message as its next prompt, with the messages that
waited before it. A Claude session that Med did not start, such as an adopted
one, resumes in Med when no process runs it (`OwnedSessions.resume`). When
another process runs it, which `src/host/session-processes.ts` reads from
Claude Code's process records, the message waits until that process takes it
with `med review wait` or ends; `src/host/held-messages.ts` checks the
process only while a message waits. Fork in Med forks such a session into
one that Med runs. See [messages to adopted
sessions](docs/SESSIONS.md#messages-to-adopted-sessions).

**Owned agents.** `src/host/owned-sessions.ts` runs each agent that Med starts
through a holder (`src/host/holder.ts`): a detached process that owns the
agent's pipes and logs each line to `agents/<session>.log` in the state
directory. The runner's state comes from that log, so a host that starts
later attaches to the holder, reads the log without acting on it again, and
follows the agent live. A host that closes leaves the holders running. See
[owned sessions](docs/AGENT_WORKSPACES.md#owned-sessions).

## Editing and file writes

Eligible worktree and local files open in CodeMirror in Vim Normal mode.
The [shared editor](../../packages/markdown-editor) supplies Vim input,
incremental search, selection and caret motion. Med owns file commands,
syntax highlighting and draft history.
Commit snapshots, dropped files, and files above the edit limit use Pierre.
Opening a file never writes it. Drafts and undo history live in a bounded
store for each `App` (`web/data/editor-drafts.ts`), and closing a dirty editor
needs an explicit discard. When a workspace closes or leaves memory, its
unsaved drafts move to a store for the window, and the next editor that opens
the file takes its draft back; closing a tab or workspace with unsaved drafts
asks first. Each unsaved draft is also in `localStorage` under
`med:draft:[workspace, [source, path]]`, with the file it started from,
written when typing pauses and when the page leaves. The next page parks
these drafts in the window, at most 24 for each workspace; a workspace takes
its own back when it mounts, and another workspace takes one when it opens
the file. Leaving the page warns only for a draft that storage refused. The editor says when the file on disk
differs from the text that its draft started from: a watch event found it,
or the file read again differs. After a save, Med reads the file again. A disposable worker gives syntax
decorations; a generation number stops an older result from coloring newer
text.

The file editor shares [selection handling](../../packages/markdown-editor/selection.ts)
with Papers and Damai. When restoring a column or previewing a symbol, an
offset inside an emoji or accented letter moves to the start of that
character. V2 shows the source read-only.

`POST /api/browse/write` uses the host, origin, session, and repository checks.
It accepts a worktree source, a relative path, the expected content identity,
and up to 1 MiB of UTF-8 text. Saves to one file run one at a time. The host
validates the path and content, writes and flushes a sibling temporary file,
checks the current content and its folder again, then the file metadata and
repository access with no wait before it atomically replaces the target. A
detected change returns 409 and keeps the draft. Another process can still
write between that last check and the replace; no lock would stop it, as
other programs do not take Med's. A draft whose file changed shows the
change on disk as a read-only diff; **Keep my version** saves with the newer
file's identity, and **Use the file on disk** opens a new draft from it. There
is no automatic merge. Hard-linked and symlinked files are
refused. A save does not stage or commit.

Standalone files have their own source kind. Each grant is one exact canonical
path, at most 256 for each host, and Med does not register or index the parent
folder. Dropped files stay in the browser and never reach the host.

Full-file gutter markers carry a content identity. The host uses captured
sources only when the displayed bytes match; otherwise a working file compares
with HEAD. Git makes zero-context hunks in a disposable directory and changes
no checkout file. Blame reads 1,000-line chunks, keeps 32, and shares one
`git blame` process for each chunk.

## Markdown preview

Med and Spaced share the [Pierre Words renderer](../../packages/markdown-words/README.md)
and its [patched WebAssembly](../../packages/markdown-words/upstream/PIERRE-WORDS.md).
The [shared reader](../../packages/markdown-reader/README.md) builds the source-aware tree once. V2 renders
that tree as React blocks for replies, documents and guides. File preview runs
the same steps in a worker and serializes with rehype-stringify. The lines
of a block stay attached for comment placement and scroll mapping. The
comment writer and browser selection agree on cell and line boundaries.

Words escapes raw HTML. Only a tree with HTML placeholders needs the fold,
formatting and image passes. Med recognizes `details` and `summary`. The
[shared HTML transform](../../packages/markdown-words/README.md#formatting-embedded-html)
reconstructs inline marks and standalone tables and paragraphs. It uses
`htmlparser2` callbacks to build allowed nodes directly, without a DOM or
any network access. Other raw markup is discarded. Pull request descriptions
keep their existing image and caption policy, including screenshot grids.
Links and image sources still pass through Med's checks.

V2 shares [table fitting](../../packages/markdown-editor/tables.ts) and
[table styles](../../packages/markdown-editor/tables.css) with Papers and Damai.
Column estimates sample up to 32 rows. The original cells stay in place for
find, selection, links, keyboard scrolling and copy. Spans keep native table
layout. One ResizeObserver adds a Tab stop only when a table overflows.

KaTeX loads only for math, with trust disabled and expansion limits.
Pele draws Mermaid diagrams near the viewport. Each diagram type loads on
demand. Diagram links and images are off. Diagram colors use CSS variables
that `MarkdownPreview.css` maps to theme tokens. Changing themes requires
no redraw. Code fences use Pierre's highlighter. The worker keeps
the HTML of its last 32 highlighted code blocks
and 256 formulas, and a block takes it in place of a slot, so a streaming
reply, which renders again for each update, writes only what changed.
MarkdownPreview keeps its last 12 results by theme, options, and text, so a
page that shows again has its blocks in its first frame; while a file reads
again, FullFileView renders its open draft in its place, never its source.

Image requests accept only supported image types up to 8 MiB, with exact
document grants or registered repository access. Standalone images stay in the
document folder, repository images in the repository, and commit images come
from the same Git tree. Symlinked paths and traversal are refused. Image
responses have a restrictive CSP and no-sniff and no-store headers.

Relative links resolve from the document path, not the browser route, and
cannot leave their source root. Vault links stay in the vault. No Obsidian
plugins run.

## Media

File reads classify media by extension after the source and path checks.
Responses contain the MIME type, size, and version, never encoded media.
`/api/media` serves authenticated GET and HEAD requests with single byte
ranges. Worktree and local sources open no-follow handles and seek; commit
sources stream `git cat-file` with backpressure. Streams use 64 KiB chunks,
stop on disconnect, and check repository access for each chunk. Images are
limited to 32 MiB and videos to 4 GiB. Rendered SVGs never enter the DOM as
markup. Saved reviews store bounded image snapshots.

Imported video references use `GET` or `HEAD` on
`/api/sessions/<thread>/video`. Resolve the session and check its registered
checkout on every request. Claude and Codex paths must stay inside that
checkout. For Antigravity Desktop, allow only generated media filenames
inside that conversation’s `.user_uploaded` directory. The same byte-range
server checks open file identity and refuses hard-linked attachment data.
Small inline clips (at most 3 MiB encoded per block) become temporary blob
URLs near the viewport. Revoke them when the player unmounts. Remote links
and unsupported files are labels only.

## Service and vaults

`ServiceManager` owns `SourceCatalogue`, registered repositories, vault
watchers, and the vault index queue. A private exclusive lock stops two managed
servers from owning one state directory. `med web` starts a detached server
only when needed; `med serve` runs the same owner in the foreground. Login
service installation is a separate, explicit operation.

The [settings file](docs/usage/settings.md) is shared by agents and the
browser. The host reads the latest JSON object before merging a browser
patch, retains unknown keys and retries if the file changed during staging.
A malformed file keeps the last good settings active and blocks writes.
The watcher and explicit reads publish changes to open windows. An agent
should save a complete JSON object by atomic replacement and verify its
edit. Independent processes can still race between the final read and
rename.

`GET /api/build` reports whether the code on disk differs from the running
code. `POST /api/service/restart` first runs `--version` from disk, so a broken
build never replaces a working server; under its LaunchAgent, the server asks
launchd to restart it.

A vault is identified by its canonical folder. Watch events wait 150 ms, with
reconciliation every 60 seconds. One short-lived subprocess parses and writes
SQLite (`bun:sqlite` or `node:sqlite`); no indexing runs in HTTP handlers.
Read-only WAL connections serve backlinks during an update, and the last good
index stays readable. Enumeration skips hidden and dependency folders and
symlinks; reads do not follow links. Private content never enters Git.

First-run discovery (`setup`, `discover`, `login`) searches the home folder to
depth 4, at most 40,000 folders and six seconds. It reads folder names and Git
metadata only and does not follow links. `login` writes or removes the
LaunchAgent plist only.

The standalone build embeds the browser assets and offline guides in one
Bun-compiled executable. Git, Ctags, and Zoekt stay external.

## Hunk provenance

The review semantics come from Hunk
[`9b95a71b76c472bad21ffa5cc6b01b204e2f6f7a`](https://github.com/modem-dev/hunk/tree/9b95a71b76c472bad21ffa5cc6b01b204e2f6f7a).
[Provenance](upstream/HUNK.md) records the retained modules and changes, and
the MIT notice stays. Med keeps review actions, anchors, document projection,
geometry, identities, navigation, note limits, reducers, selectors, state,
validation, and their behavior tests. Local adapters connect them to Pierre and
the HTTP controller.

Med does not keep Hunk's daemon transport or publication protocol, and does not
claim compatibility with Hunk agents, extensions, or producer protocols. The
host owns source snapshots and notes; selection, filters, scroll, and
presentation stay in the browser. JJ, Sapling, terminal modes, extensions,
merge editing, and branch changes other than the Commit tab are out of scope.

## Review order

1. `src/shared/protocol.ts`: the wire contract and comparison variants.
2. `src/host/repository/` and `src/host/server.ts`: Git semantics, source
   lifetime, authentication, and limits.
3. `src/web/data/`: response guards, cache policy, projection, and note sync.
4. `src/v2/app/MedV2App.tsx`, `components/`, and `theme.stylex.ts`: layout and controls.
5. `tests/` and `scripts/`: behavior and reproducible measurements.
