# med

Workbench’s local Git review app for macOS and Omarchy Linux. Review changes, explore branches, and read code without changing your checkout.

Review commits and working changes in a continuous split or unified diff. Expand context, wrap lines, and comment on a line or range.

![Bun commit history, changed files, and a continuous split diff in Tokyo Night](docs/screenshots/bun-review-tokyo-night.png)

_Bun · Tokyo Night_

## Work across repositories

Keep repositories, branches, worktrees, and agent threads in one window. Each workspace has its own panes, files, and search scope.

![Open branch picker showing the Bun and med repositories in Vitesse Light](docs/screenshots/repositories-vitesse-light.png)

_Bun and med · Vitesse Light_

## Find and read code

Find files or search committed code with a preview. Open files in tabs, jump to symbols, and inspect line blame. Keyboard shortcuts and Vim navigation are built in. Pierre's WebAssembly highlighter colours 152 languages; anything else stays readable as plain text.

![Bun file search with matching paths and a code preview in Vitesse Dark](docs/screenshots/bun-search-vitesse-dark.png)

_Bun · Vitesse Dark_

## Review agent changes

Med opens a conversation at the latest reply. Switch threads and come back in the same window to resume reading. At the top of a long conversation, choose **Load earlier messages** to read older pages. **Jump to latest** returns to the end. The button says **New output below** when a reply arrives out of view.

For Git workspaces, the vault editor, or media diffs, open the command palette and choose **Open workspace in Classic**. Classic opens in a separate tab so the original thread and draft stay in place.

Open an agent's review link, leave line comments, then copy comments from all its repositories back to the agent. Comments appear immediately and stay attached to the captured code.

The agent can split its change into a [Guide](docs/usage/guide.md): a summary, then segments that you read one at a time, each with only its files and the agent's comments. The file list also opens a range one commit at a time. A later version opens on what is new since you last looked.

![Saved med review with a multiline comment and Copy comments controls in Rosé Pine Dawn](docs/screenshots/med-comments-rose-pine-dawn.png)

_Example saved review in med · Rosé Pine Dawn_

med runs in your browser with a local server. Working files can be edited in Vim mode, with an unsaved dot and conflict-checked saves. Commit snapshots and saved reviews remain read-only. The [Commit tab](docs/usage/edit-files.md#commit-and-push) (`q`) stages files, commits them, and pushes the branch; a commit runs the repository's Git hooks. Otherwise med does not switch branches or run code from the repository. See [editing](docs/usage/edit-files.md). Normal review notes stay on the local host for the session. Saved agent reviews keep captured source and comments across restarts.

## Get started

Install Med for macOS 13 or newer on Apple Silicon:

```sh
curl -fsSL https://raw.githubusercontent.com/zsh-eng/workbench/main/apps/med/install.sh | sh
med add /path/to/repository
med web
med skills install
```

The executable includes the runtime and offline docs. `med skills install`
teaches Claude Code and Codex to hand off reviews in Med. See
[installation](docs/INSTALL.md) for the manual download, checksums, and optional
tools.

### Build from source

From the Workbench root, with Bun, Git, and Node **22.12 or newer** installed:

```sh
bun install --frozen-lockfile
bun run build:med
bun run med /path/to/repository
```

The command opens the app in your browser. Keep the terminal open; press `Ctrl+C` to stop it. med is the private `@workbench/med` app in this monorepo.

Pass several repository paths to open them in one app:

```sh
node apps/med/dist/cli.js /path/to/frontend /path/to/backend
```

The same foreground mode opens a patch, two files, or a file workspace without
a repository. Do not run it on the port of a managed `med web` server.

```sh
node apps/med/dist/cli.js --patch change.patch
git diff | node apps/med/dist/cli.js --patch -
node apps/med/dist/cli.js --files old.ts new.ts
node apps/med/dist/cli.js --editor
```

Use the branch switcher at the top of the sidebar (`⌘⇧G` / `Ctrl+Shift+G`) to select a branch or worktree, or to add and remove repositories for the current session. Branch tabs appear once two branches are open. Run `med pr checkout <number>` in a repository to check out a pull request with `gh` and review it. Removing a repository from med does not delete its files or branches.

### Agent review links

The local server uses port **6330** by default. A server of another state folder (`--state-dir` or `MED_STATE_DIR`) takes a free port unless `--port` or `MED_PORT` names one. With med already running, an agent can create a review from exact start and end commits:

```sh
node apps/med/dist/cli.js review create --title "Agent changes" \
  --repo /path/to/repository --base <start-commit> --head <end-commit>
```

The command prints a named link such as **Review · Agent changes**. It opens the saved document across the window. **Copy review link** copies the short address. Use **Restore the thread** or `Esc` to return to the conversation. See [saved reviews](docs/usage/saved-reviews.md) for first-time browser access. Use `--working` instead of `--base` and `--head` to capture current working changes.

In Classic, the review bar has **Copy comments** and **Clear** side by side; beside an agent's thread, they are in the review's **⋯** menu. A checkmark confirms a successful copy. The bar shows the review title, the compared branch, and whole-review totals when the review has more than one comparison. Hover the title for the save time and repository.

To compare a feature branch with its base branch, use `--base main --head HEAD --merge-base` (or `develop`, `origin/main`, or another local Git ref): it compares their common ancestor with the branch, as a pull request does. When the base has commits that the branch lacks, Med uses the merge base by itself; `--no-merge-base` compares the two tips. See [branch comparisons](docs/AGENT_INTEGRATION.md#compare-with-a-base-branch). Saved links capture exact commits. Create a new link after a merge or new commits.

See [agent integration](docs/AGENT_INTEGRATION.md) for multi-repository manifests, repository selection, and suggested `AGENTS.md` guidance. Confirm that guidance with the user before adding it to their instructions.

### Optional search tools

- **Universal Ctags** enables symbol search. Install it with `brew install universal-ctags` on macOS or `sudo pacman -S ctags` on Omarchy.
- **Zoekt** adds indexed branch search and is required for project symbol search. With Go installed, run `node apps/med/dist/cli.js --setup-search` once.

Content search reads a checkout's **working files**, with uncommitted changes and untracked files that Git does not ignore, and opens them for editing. A checkout of more than 20,000 files searches its last commit in the Zoekt index, when the index has it. Symbol language support depends on the installed Ctags parsers.

## Useful shortcuts

On Linux, use `Ctrl` in place of `⌘`.

| Action                     | Shortcut |
| -------------------------- | -------- |
| Command palette            | `⌘K`     |
| Find a file                | `⌘⇧K`    |
| Search file contents       | `⌘⇧F`    |
| Symbols in this file       | `⌘O`     |
| Symbols in the project     | `⌘⇧O`    |
| All commands and shortcuts | `?`      |

Vim navigation is enabled by default; the command palette can toggle it. In a focused Vim file view, `?` searches backward; use `⌘K` to open commands.

See the [usage guide](docs/USAGE.md) for all shortcuts, search setup, and limits.

## Libraries and tools

| Project                                                            | Use in med                                             |
| ------------------------------------------------------------------ | ------------------------------------------------------ |
| [Pierre Diffs and Trees](https://github.com/pierrecomputer/pierre) | Code and diff rendering, syntax highlighting; trees    |
| [Base UI](https://base-ui.com/)                                    | UI controls and dialogs                                |
| [Universal Ctags](https://github.com/universal-ctags/ctags)        | Symbol extraction                                      |
| [Zoekt](https://github.com/sourcegraph/zoekt)                      | Indexed search across committed branches               |
| [React](https://react.dev/) and [StyleX](https://stylexjs.com/)    | UI components and styles                               |
| [Chokidar](https://github.com/paulmillr/chokidar)                  | Watch repository changes                               |
| [Zod](https://zod.dev/)                                            | Validate messages between the browser and local server |
| [Geist](upstream/GEIST.md), [Paper Mono](upstream/PAPER-MONO.md)   | Locally loaded fonts                                   |

Build and test tools: TypeScript, Vite, Vitest, Playwright, Oxlint, and Oxfmt. See [package.json](package.json) for the full list and pinned versions.

### Design and source references

- **[Zed](https://zed.dev/)** — a reference for selected UI designs, including theme preview, confirm, and dismiss behavior. See [theme provenance](upstream/THEMES.md).
- **[snacks.nvim](https://github.com/folke/snacks.nvim)** — a reference for the file picker and code preview.
- **Hunk** — adapted review logic and tests. See [source provenance](upstream/HUNK.md) and the original [MIT notice](upstream/HUNK-LICENSE).
- **[pulls.review](https://pulls.review/)** — the Guide's grouping rules, areas, and coverage check, adapted for agents. See [provenance](upstream/PULLS-REVIEW.md) and the original [MIT notice](upstream/PULLS-REVIEW-LICENSE).

## Development

Install dependencies from the Workbench root. Use the root `bun.lock`; do not create an app lockfile. Run app-specific checks with `bun run check:med`.

For the current window, also run the [browser checks](src/v2/README.md#checks)
against the demo host. It uses a temporary repository and fake agents.

```sh
bun run dev:med /path/to/repository
```

Open the Vite URL with the `#token=…` fragment printed by the API host. Vite
proxies API requests to that host; production builds need no proxy.

Open `/elements` to inspect
Med's components on fixed sample data: palette, type, icons, controls, review
parts, code color states, and a brief. It previews any theme without saving it,
outlines or inspects elements, runs the Commit tab on a pretend repository,
replays a recorded agent session, and runs the Session pane with a scripted
agent. `/screens`, in a dev server, shows whole windows the same way. In the
browser console, `medRenderDiagnostics.download()` saves the last render
events of the open page.

To run the login service from Workbench's latest `main` on macOS, run
`bun scripts/track-main.ts install`. It builds `main` in a separate worktree
under `~/.local/share/med`, installs that executable as the login service, and
rebuilds and restarts when `main` moves. A failed build keeps the previous
executable; `~/.local/share/med/update.log` has the details. `uninstall`
removes the watcher, the service, and the build.

To check the packaged launch path, run `npm pack`, then
`bunx --package ./med-diff-0.1.0.tgz med-diff /path/to/repository`. The legacy
JavaScript CLI uses Node, also through `bunx`.

See the [architecture](ARCHITECTURE.md), [test design and commands](docs/TESTING.md), and [limits and validation reports](docs/usage/limits.md).

Open files outside Git with `med open /absolute/path/file --line 42`, or use
**Open standalone file** in the command palette. Drop text files for read-only
previews. Full-file views show added, deleted, and working changes in the gutter.
See [file workspace usage](docs/usage/edit-files.md#standalone-files-and-dropped-previews).

### Read and edit Markdown

Markdown files open rendered. Select **Edit source** or press `⌘⇧V` to edit the
source in Vim in the same place, and again to read it; each view opens where
the other one was. GFM, math, Mermaid, code colors, images, and a table of
contents on the left of a wide pane are included. Try the
[reading queue design note](docs/examples/reading-queue.md).

![A Markdown design note rendered to read, with its contents, in Graphite Light](docs/validation/markdown-preview-light.png)

### Repositories and Obsidian vaults

```sh
med add /path/to/repo
med add /path/to/vault
med web
```

Register once. Med restores your sources and watches changes in one background
server. Vaults support note navigation, backlinks, wiki links, image embeds, and
notes that open rendered, with the Vim editor a keystroke away. `med stop` stops the server.

Build a self-contained executable with `bun run build:executable` from `apps/med`.
Browser assets and offline guides are included. Git and optional search helpers
remain separate. See [setup and vault commands](docs/VAULTS.md).

Run `med docs agents`, `med docs usage`, `med docs vaults`, or `med docs reference` for offline guides.
