# Find files and code

## Open a reference in a reply

Activate a path such as `src/tides.ts:13-15` to read the cited lines.
Escape returns to the same link and leaves your draft alone. Med checks
paths against the thread’s checkout. A missing file, an ambiguous short
name or a path outside that checkout stays text. Use the full path from
the repository root when two files have the same name.

## Look something up without leaving a draft

Press `⌘⇧K` or `⌘O` and type a file name. Add a line number to go straight
there, for example `src/tides.ts:17`. The current thread's checkout or the
repository chosen in **New** supplies the files. Select a repository or
vault in the picker to narrow the search.

- `⌘⇧F` searches file contents. Check **Working files** or the commit ID
  beside a result to see which version will open.
- `⌘⇧O` finds a symbol. In source code, arrows preview its declaration.
  Press Escape to return to your line or Enter to stay there. Choose
  **Project** for other files. From a thread or draft, project search opens
  directly. [Universal Ctags](#symbols-and-vim-navigation) supplies symbols.
- `⌘F` finds text. [Markdown](markdown.md) opens directly in the live editor.
- `⌥R` outside a text field resumes the last file search on this page.
  Escape dismisses a picker or Find first. Use Back or `⌥W` to close the
  file and return to your place. The draft stays open underneath.
- On a narrow screen, results fill the picker. Choose a row to read the
  whole file. Widen the window and the preview comes back.

## Search file contents

**Search file contents** (`⌘⇧F`) opens the workspace's **Search** tab, after
Commit in the tab row, or shows it when it is open. Selected text becomes the
query; else the tab keeps its query and selects it. The tab's label is the
query. While you type, the label changes when typing pauses, so the tabs after
it do not move with each key. Results show as you type, by file, with each
file's path and line numbers. Each match shows two lines above and below it;
matches whose lines meet share one excerpt. The lines have the file view's
syntax colors, and the query is marked in them. Med reads and highlights only
the files near the view, so a long list stays fast. **Aa** or `⌥C` matches
case: the search finds the text only as typed, so the first 200 lines are all
lines that match. The workspace keeps the choice, also after a reload. The
search does not take regular expressions. `↑` and `↓` move through the
matches, and `↵` or a click opens one at its line in a file tab; a click on a
line around a match opens the file at that line. The Search
tab stays, with its query, results, and scroll. `Esc` shows the tab that
showed before. Close the tab with its **×**, a middle click, or `⌥W`. Each
workspace has one Search tab, as in Zed, so `⌘⇧F` always goes to the same
place; a new query replaces the old one. A reload keeps the query.

The tab searches the workspace's checkout, such as a thread's worktree.
`repo:name` searches another registered repository, in its main checkout,
instead; add more to search several, or type `repo:*` for every one. A match
in another repository opens in that repository's workspace. An old search
link (`/search?q=…`) opens the Search tab with its query.

Search reads the working files of the checkout, as an editor does: tracked
files with their uncommitted changes, and untracked files that Git does not
ignore. A match opens the working file, which you can edit, at its line. Git
searches them; a checkout of 20,000 files takes about 0.4 s. A checkout with
more than 20,000 files searches its last commit in the Zoekt index instead,
when the index has that commit. Then its results leave out uncommitted
changes, open at that commit, and the tab says so. A review outside the
workspaces, such as a patch file, uses the content picker instead of the tab.

[Zoekt](https://github.com/sourcegraph/zoekt) makes search of commits and of
very large checkouts faster, and gives project symbols in checkouts of more
than 20,000 files. Setup builds pinned helpers once and needs Go
(`brew install go`) and a built Workbench checkout. In its `apps/med` folder:

```sh
node dist/cli.js --setup-search
```

After that, Med needs only the helpers in the cache: no container, service, or
Git hook. The `med` executable uses a cache that is already there. The first
content or project-symbol search starts a search service for the repository,
which indexes in the background. Med indexes up to 64 branch tips in each
repository, worktree branches first, and updates the index when commits change.
Until the index is ready, Git answers: in a checkout, from its working files.

Without the index, search says nothing about it while Git answers. Once in a
run, a Git search that takes a second or more adds a quiet line that the index
would make it faster. **Symbols in the project** at a commit, or in a
checkout of more than 20,000 files, needs the index; without it, the picker
says so, and **Symbols in this file** (`⌘⇧O`) still works.

The cache is `~/.cache/med/search`, or `$XDG_CACHE_HOME/med/search`. Set
`MED_SEARCH_CACHE` to move it, or `MED_ZOEKT_BIN` to a folder that has
`zoekt-git-index` and `med-zoekt`.

## Symbols and Vim navigation

![In-file symbol palette with a live jump in the current file](../validation/symbol-navigation.png)

**Symbols in this file** (`⌘⇧O`) starts at the symbol nearest the cursor and
ranks ties by distance. It opens beside the file, under the file's path, and
each row ends with the symbol's line. Arrow keys jump in the file; Enter keeps the position,
and Escape restores it. **Symbols in the project**, from the picker's **Project** switch or the
palette, searches the checkout's working files, with their uncommitted
changes, and has its own preview. Both keep the last query, and both work in
any view of a checkout. With no file open, `⌘⇧O` opens the project's.

Symbols come from Universal Ctags (`brew install universal-ctags`). Project
symbols need no index: Med parses the files that Git tracks or does not
ignore, up to 1 MiB each, when the picker opens. JSON and XML data give no
symbols, nor does a line of more than 20,000 bytes, as minified code has.
The first read takes about 0.5 s for the Workbench checkout (3,100 files).
Med then keeps the symbols while the checkout's file watcher sees no
change, so the results follow each key in about 30 ms
([measurements](../perf/SYMBOLS.md)). After an edit, a new or deleted file,
or a branch switch, the next search parses only the files that changed. A commit, and a checkout of more than 20,000 files, use
[Zoekt](#search-file-contents). Languages follow the installed Ctags parsers;
Ctags 6.2.1, for example, has no Zig parser, but text search still works for
Zig. Med reads `.tsx` files with Ctags' TypeScript parser, which has no
mapping for them of its own.

Vim navigation is on by default; the command palette turns it off for this
browser address. Files take focus when they open, in Normal mode:

- `h j k l`, `w b e`, `0 ^ $`, and counts such as `10j`.
- `gg`, `G`, `42G`, `:42` then Enter, `{` and `}`, and `Ctrl+D` and `Ctrl+U`.
- `f`, `F`, `t`, and `T` with `;` and `,`; `Shift+A` for the end of the line.
- `zz`, `zt`, and `zb` put the line at the middle, top, or bottom.
- `v` selects characters and `V` whole lines. Extend with motions; `o` goes to
  the other end, `y` copies, and Escape cancels. A selection can include lines
  outside the view.
- Text objects: `iw` and `aw`, `iW` and `aW`, `ip` and `ap`, quotes (`i"`,
  `a'`, backtick), and brackets (`i(`, `a[`, `i{`, `ib`, `aB`). Counts such as
  `v2i(` and repeated objects expand outward. Brackets are text pairs, not
  syntax.
- `/` and `?` open the find bar that the diff has, with `/` or `?` in place of
  its search icon. It searches live from the cursor, with Match case, Whole
  word, and Regular expression (`⌥C`, `⌥W`, `⌥R`) and a count. `↵` goes to the
  match and back to the file; `Esc` closes the bar and puts the cursor back.
  Then `n` and `N` step from the bar's query, and `*` and `#` find the word at
  the cursor, whole. `⌘F` opens the same bar without Vim's mark; there `↵` and
  `⇧↵` step.
- `gd` finds declarations of the word at the cursor, first in the file, then
  in the project index. Several candidates open a picker. Ctags does not
  resolve types or imports as a language server does.
- `K`, or the pointer resting on a name, shows a card with where the name is
  declared, the lines that declare it, and its doc comment, found as `gd`
  finds them; it shows up to three, and the card's file and line open one.
  The card stays while the pointer is on it; `Esc`, a key, or a click
  elsewhere puts it away. It reads the comment above the declaration (or a
  Python docstring under it), not types. In a diff, the pointer resting on a
  name shows the same card: for a removed line, from the old side's commit;
  otherwise from the new side.
- `''` returns to the line of the previous jump, and two backticks to its exact
  column; repeat to swap. `ma`–`mz` set marks, and `'a` or backtick-`a` go to
  them. Marks and jumps reset when the file reloads.

While a Vim pane has focus, `?` searches backward and `⌘K` still opens the
command palette.

Command-click a diff's filename, or a file in the Changes list, to open it in a
background tab. When you close the file on screen, the tab that showed before
it shows again: a file, Changes, Review, Notes, Commit, or Search, as in VS
Code and Zed. **Close all files** (`⌥⇧W`) does the same and keeps Search.
**Close other files** (`⌥⇧O`) keeps the file on screen. Right-click a file tab
for **Close**, **Close other files**, and **Close all files**.
