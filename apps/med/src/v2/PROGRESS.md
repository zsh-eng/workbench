# Med v2 Clean-Slate Progress & Roadmap

Rules for code in this folder are in [README.md](README.md). This file is the state and the plan.

North star: replicate original Med's discreet 1:1 visual design and tactile UX on top of clean, pure headless behaviors (`apps/med/src/v2/behaviors/`) and two crafted themes (Codex Light & Codex Dark). Cut unnecessary features (Superagent, legacy foreground CLI modes, bottom status rail, folder-grouped threads, redundant chrome) while improving core flows (Token Input, streaming scroll preservation, GitHub PR view, Obsidian notes, extensible palettes, and provider-agnostic dashboards).

---

## Done

### Infrastructure & Daemon Performance

- [x] **Fast `med restart` (<150 ms on Bun)** via prebound HTTP bootstrap, lock-safe handoff, and socket drain (`40a47b6f`).
- [x] **Frontend Restart button** wired cleanly through `/api/service/restart` with zero `ECONNRESET` (`40a47b6f`).
- [x] **Isolated `/design` workbench route** lazy-loaded with zero background API requests or console errors (`4429ef98`).

### Layer 1: Pure Headless Behaviors (`apps/med/src/v2/behaviors/`, zero React/DOM)

- [x] `sidebar-list.ts` — Flat `Pinned` + `Recent` ordering, pinning, reordering, and keyboard selection.
- [x] `token-input.ts` — Hybrid text + atomic token segments (`@`, `#`, `/`), idempotent trigger toggle/swap (no `@@@`), single-press Backspace deletion, unified `Cmd+A` select-all across tokens + text, and full `Cmd+Z` / `Cmd+Shift+Z` undo/redo history.
- [x] `stream-store.ts` — the shape of a thread for the thread view: turns and blocks. The app builds it from the host's snapshot.
- [x] `scroll-anchor.ts` — Strict non-auto-pinning viewport state machine + backward-first `Cmd+F` search.
- [x] `comments.ts` — Strictly separated Local Agent Comments and connector-gated GitHub PR Review Comments.
- [x] `markdown.ts` — The adapter of Med's Markdown parser, Pierre Words: blocks with a signature and a key, and headings.
- [x] `turn-work.ts` — The fold of a finished turn's work ("Worked for 24 min · 8 tool calls"), durations, relative time, and the rule that a notice is never the reply.
- [x] `pull-request.ts`, `dashboard.ts` — what the pull request page and a dashboard draw. (The connector and registry interfaces that nothing implemented are gone; see the overnight list.)
- [x] Unit test suite in `apps/med/tests/v2/behaviors.test.ts` (20/20 passing; includes the turn fold, timing, and the daemon adapter).

### Layer 2: Theme and primitives (`theme/`, `primitives/`, `design/`)

- [x] **StyleX only (2026-12-05).** `theme/v2.css` is deleted. Tokens are `theme/tokens.stylex.ts` (`defineVars` + `createTheme` for Med Dark and Med Light; `font`, `radius`, `ease` constants). `ThemeScope` is the root of a surface. The linter refuses `style`, `className`, and `../` imports in this folder.
- [x] **1:1 values.** The two themes are classic Med's Codex Dark and Codex Light, value for value, with the system sans and 1.4× corners. The numbers came from a computed-style probe of classic Med on the demo world, not from the eye.
- [x] **Controls** (`primitives/controls.tsx`): `Button`, `IconButton`, `FloatingPill`.
- [x] **Icon adapter** (`theme/icons.tsx`) on classic Med's `Icon.tsx`. Bespoke icons are deferred.
- [x] **`/design`**: one page of primitives on fixtures: controls, colour ramp, type, motion curves, Token Input, sidebar, comments, three diff modes, prose and Pele diagrams, dashboard, pull request.
- [x] **Comments** (`CommentCards.tsx`, `comments/frame.tsx`): flat stack, foldable threads, resolved ones collapsed; agent notes and GitHub comments stay separate.
- [x] **Diffs** (`DiffViewer.tsx`): guided review, branch or working diff, commit diff. An empty summary, an empty narrative, and a one-step strip do not draw.
- [x] **Token Input** (`TokenInput.tsx`): multiline message box with one "+", Send and a separate Stop while the agent works.
- [x] **Sidebar** (`SidebarList.tsx`, `SidebarViews.tsx`): flat list, pointer lift-up drag, row menu, Notifications and Archived views.
- [x] **Command palette** (`CommandPalette.tsx`, model in `behaviors/palette.ts`): classic Med's palette, value for value (640px, 54px search band, one hairline, 36px rows, section labels, glyph shortcuts, bold matches, foot fade). One list; a row can open another list in place (the notes scope), and Backspace in an empty query goes back.
- [x] **Thread** (`SessionThreadView.tsx`): 812px column, right-aligned user bubble, folded work row, 14.5px prose, turn actions with relative time, recap strip (`4 files +59 −2`, `Review ⌥↵`, `Reply`).

### Layer 3: The `/v2` window (`app/`)

- [x] **Runs on host data**: thread list, session stream, archived, notifications, vault notes, new thread, working changes, guided review, usage, the Usage and Settings pages. `daemon-adapter.ts` is the one place that maps host types to primitive props.
- [x] **Split into modules (2026-12-05).** `MedV2App.tsx` is the composition root. Parts: `LeftSidebar`, `WorkspaceBar`, `ThreadWorkspace`, `EmptyWorkspace`, `ComposerBanner`, `NoteView`, `pages/NewThreadPage`, `FileWindow`, `panels/*`, and one `use-*.ts` hook for each data flow.
- [x] **Shell parity with classic**: 272px sidebar with 32px rows (unread is a dot, not bold), 36px bar with repo and branch, panel toggle group, 300px rail with flat `Thread` / `Agent` / `Reviews` / `Spend` / `Context` sections, and no bottom status rail.
- [x] **Tooling**: `bun run v2:build` (into `.test-artifacts/v2/dist`, never `dist`), `bun run v2:shots` (every view, both themes, on the demo world; `--compare` for pixel differences), `scripts/v2/tour.mjs --record` (the update video).

---

## Everyday navigation

- [x] `/new` and `/new/<id>`. The sidebar and command palette can reopen
      independent local drafts. The task, screenshots, repository, worktree
      choice, agent and model settings survive reload with browser storage.
- [x] Reply drafts and unconfirmed delivery IDs survive reload in the same
      tab. Images and references can be recalled from the queue while the
      sending window has the originals. Review comment recovery remains
      separate.
- [x] A question card accepts numbered choices, several selections or a
      typed answer separately from the reply. The model picker can report
      live effort changes and deferred updates. Permission mode changes
      stay pending across thread switches.
- [x] The send menu lists queued follow-ups and shows the configured keys.
      Settings changes reach open threads through the existing live stream.
- [x] Installed title bar, fullscreen, narrow screens and resizing. CSS uses
      the overlay rectangle. The native buttons and Med's hit areas stay separate.
- [x] Keyboard guide and command palette. [Keyboard shortcuts](../../docs/usage/keyboard.md)
      lists the commands available in this window and in Classic separately.
- [x] Read files and vault notes, search working files, jump to a symbol,
      and return to a draft. Classic still owns editable file tabs and Commit.
- [x] Mermaid uses the shared lightbox and copy actions in both readers.
- [x] Replies wrap and preserve line breaks. Follow-ups wait for the prior
      acknowledgment, independently of whether the agent is working. Retrying
      an unchanged, unconfirmed submission reuses its ID. During submission
      an unsent reply stays separate from the next draft. Delivery failures
      after acceptance appear in the thread as **Not sent**.
- [x] The [browser checks](README.md#checks) exercise these flows on a
      disposable demo host. `continuity` sends to a fake inbox only.

## Known gaps

### Parity with classic Med

- [ ] Pull request detail page in the window (`PullRequestView.tsx` exists as a primitive in `/design` only). The `Pull requests` rail section in `InspectorPanel` is wired (2026-12-15).
- [x] Dashboards in the window, with classic's charts (see "Pages from classic Med").
- [x] `Archive all` on the `Recent` header (`behaviors/sidebar-list.ts`, `primitives/SidebarList.tsx`, `app/LeftSidebar.tsx`, 2026-12-15): archives idle recent threads while keeping pinned, working, and needs-input sessions.
- [x] File links in thread Markdown resolve in the current checkout, with line ranges. Classic's live `Working…` row is in `SessionThreadView` (`primitives/thread/WorkRow.tsx`, 2026-12-15).
- [x] Repo and branch in the bar are interactive buttons (`app/WorkspaceBar.tsx`, 2026-12-15): copy path/branch, new thread in repo, open Changes, and jump to PRs.
- [ ] The review and changes diff is narrow in the 440px side panel; classic gives it the main column.
- [x] Conversation Find opens matching work and tool detail, highlights the line, and can return to a match outside the virtual window.
- [x] Recorded local Chromium traces with Agent Kit on a demo transcript of 500 exchanges. Checked keyboard input, switching back to a diagram and wheel scrolling across virtual windows. Hardware timings are diagnostic, not release thresholds.

### Not verified

- [ ] The row menu shortcuts, quote-reply, and fork against a live agent (the demo world has finished sessions only).
- [ ] Sidebar lift-drag after the StyleX move, by hand or by trace.

### Drift

- [x] `/design` Core Flows had its own copy of the shell with old metrics. It is removed (2026-12-06): the `/v2` window on the demo world shows the flows, and `/design` is the page of primitives.
- [x] `stylex.defaultMarker()` was the hover marker of more than one nested component. Each has a named marker now (`theme/markers.stylex.ts`, 2026-12-06), so an outer hover cannot show an inner child.

### Data flow (fixed 2026-12-05, except one host gap)

The split exposed 16 faults in the hooks. 14 are fixed, one was not a fault (usage reads during a stream are already limited to one each 4 s, as in classic), and one is open. Each fix is a pure rule in `behaviors/` with tests in `tests/v2/data-flow.test.ts`, and checked in a browser on the demo world:

- **Review notes** (`use-guided-review.ts`, `behaviors/revision-chain.ts`): review, notes and drafts are keyed by review id; writes go one at a time with the revision of the answer before; on a 409 the hook reads the notes and sends the comment once more.
- **Navigation** (`behaviors/main-mode.ts`, `behaviors/thread-history.ts`): a late note answer does not replace the view; Back and Forward have no lock and skip threads that left the list; no other thread stands in while the selected one is not in the list yet.
- **Refetches** (`use-refresh.ts`, `behaviors/refresh.ts`, `behaviors/vault-notes.ts`): comment notifications at most each 10 s; one seen mark for each thread change; vaults read in parallel and again on focus; the working diff reads again on a thread change or focus; Archived reads only when it opens.
- **State**: read marks of notifications are stored (`med:notification-reads:v1`); the theme is stored in the event, not in a state updater; slash commands live in the thread's workspace; ⌘K always opens on the commands.

Open:

- [ ] **Resolve of a review note is not saved.** The host's note mutations are `add`, `edit` and `remove` only (`src/shared/protocol.ts`), so a resolve lasts until the next read. It needs a host call.
- [ ] No test runs a hook: the pure rules have tests, and the hooks were exercised in a browser by a scratch script. A Playwright e2e in the repository is the next step.

### Lint and effects (2026-12-05)

- `src/v2` and `tests/v2` pass oxlint with zero warnings. The rules are in [README.md](README.md), Lint.
- A component has no effect: the linter refuses the import outside a `use-*.ts` module. 39 effects became 16, in 11 hook modules (`effects/`, `app/use-*.ts`, `primitives/thread/use-thread-scroll.ts`, `primitives/use-pele-diagram.ts`, `design/use-playhead.ts`).
- The selection that waits for a new thread's row is in the sidebar reducer (`awaitedId`), not in a ref of the window.
- Classic `src/web` is not under these rules. With `unicorn`, `promise`, `oxc` and `import` on for the whole app it has about 80 more findings (for example `unicorn/no-invalid-fetch-options`, `unicorn/no-thenable`); it has 10 warnings today.

### Overnight 2026-12-05 to 12-06 (the user's brief: clean, composable, performant, discreet; remove what is not necessary; commit along the way)

No new features. Each item ends with the checks in [README.md](README.md), a fresh review, and a commit on local `main` (paths in `apps/med` only, no push).

Gate: the user asked that this work starts only when the session "Reader logo design explorations" and its subagents are quiet. Until item 1 is checked, look at that session first (`get_session`: not running, no activity for 10 minutes).

- [x] 1. The work so far is committed (`535d7fb4`, `ec013d25`).
- [x] 2. The browser checks are in the repository: `bun run v2:check` (`scripts/v2/validate.mjs`), 56 checks in two groups on the demo world. The demo stage no longer starts a real agent when a Claude Code session runs it (`MED_SHELL_ENVIRONMENT=0` in `scripts/explorations/stage.mjs`).
- [x] 3. Dead code is out: the connector and registry interfaces and `ghCommandEnv` (nothing implemented or called them), the sidebar reducer's old drag model, repo grouping and `move-selection` (the list drags and moves by itself), two stream events, six icon names, one curve, `formatTokens`, the undo and redo probes. `stylex/no-unused` is now an error; it found no unused style.
- [x] 4. The three large primitives are split into parts with one job each; no file of theirs is over 440 lines. `SessionThreadView.tsx` composes `thread/` (turn item, work rows, review card, recap, find bar, `useVirtualTurns`, `useTurnFolds`). `SidebarList.tsx` composes `sidebar/` (row, row menu, fields, status dot, `useLiftDrag`). `DiffViewer.tsx` re-exports `diff/` (one file's hunks, the three views, the highlighter) and the types in `behaviors/diff.ts`. Screenshots are identical.
- [x] 5. `/design` Core Flows is removed, not rebuilt: it was a fixture copy of the window (1,270 lines, old metrics), and the real window on the demo world (`v2:check`, `v2:shots`, `tour.mjs`) shows the same flows on real data paths. With it went `behaviors/workspace-shell.ts`, the stream reducer (the app builds the thread from the host's snapshot) and four fixtures. The pull request page, which the window does not have yet, is now a cell on the Elements page. To get the tab back: `git show 26fcf1f3:apps/med/src/v2/design/FlowsTab.tsx`.
- [x] 6. A thread row has a stable ref (`thread/TurnItem.tsx`, `TurnRow`): the size observer takes a row once when it mounts. Counted on the demo thread of 4 rows: 24 registrations on open before, 4 after; 16 for two fold toggles before, 0 after. No timing was measured.
- [x] A fresh review of the three overnight commits found no Important fault; its two nits on the design page's pull request cell are fixed (`9ecf3cf6`).

Candidates for the next window, in order. Each is a cleanup, not a feature:

- [x] The two comment cards share one frame (`primitives/comments/frame.tsx`: the folded line, the open card with its messages and tools, the reply line, the fold state). `CommentCards.tsx` is 286 lines and says only what differs between a note for the agent and a GitHub thread. The window's screenshots are identical. (Morning of 12-06.)
- [x] One named marker per component (`theme/markers.stylex.ts`); `stylex.defaultMarker()` is not used.
- [ ] A long-thread fixture for `v2:check`, so that the virtual window has a browser check.
- [ ] The row of a sidebar drag is not the same DOM element after the drop (seen in a check, also before the split). It has no visible fault; find why before relying on it. A first look (12-06) did not find the cause: while a row is lifted, `SidebarRow` returns an empty slot `div` with the same key, which React should keep as one element. Examine the check itself first, then a move between the Pinned and Recent shelves (a new parent makes a new element).

### Design feedback, 2026-12-06 (the user's notes on the window and the pull request page)

- [x] Tooltips: one fast tooltip for the window (`primitives/Tooltip.tsx`, `use-tooltip.ts`): 150 ms rest, at once after another one and on keyboard focus. Every icon button shows its name; no control has a native `title`.
- [x] The sidebar toggle has classic Med's animated icon (`primitives/SidebarToggle.tsx`); its glyph starts where the rows' icons do.
- [x] The sidebar's footer is classic Med's: Archived, Pull requests, Dashboards, Usage, Settings. Notes and Commands are not there (⌘K, the bar's palette button and the Notes panel have them). The pages after Archived open in the window ("Pages from classic Med").
- [x] The way back from Archived and Notifications is a full-width row.
- [x] An open resolved thread keeps its folded line as its head: the same wide line folds it again.
- [x] The pull request page has one left edge (title, tabs, description, timeline dots, comment field) and the timeline's text one step in. The description and the timeline's reviews are plain text, not cards. A force-push shows its words.
- [x] `bun run v2:dev` runs the window from source on the real Med data; `bun run v2:serve` on the demo world.
- [x] The open panel has classic's Expand control (the bar, ⌘E): Review, Changes or Notes takes the whole workspace and the thread stays mounted, out of view. The inspector stays beside the thread.

### Pages from classic Med (2026-12-06)

The four pages of the footer are in the window. They moved in this order: Usage, Settings, Dashboards, Pull requests. A moved page has classic's content, behaviour and data, drawn with v2's primitives; v2 does not mount classic's page component. One exception: a dashboard's charts and its time picker are classic's until v2 has its own (below).

Decisions, for all four pages:

- **The page is a main mode.** `MainMode` has `{ kind: "page", page }` (`behaviors/main-mode.ts`). The page takes the main column beside the sidebar; the thread stays mounted under it, out of view, as under a note. The bar shows `Back to thread` and no panel controls. The footer row of the open page is pressed (`aria-current="page"`); a press on it gives the thread back, as Archived does. A thread's row, Back, and Forward also show the thread. A thread out of view (under a note, a page, or an expanded panel) is not marked seen, and takes no keys (⌘F, ⌥↩); it gets them back when it shows.
- **A page has an address under `/v2`.** `/v2/usage`, `/v2/settings`, `/v2/dashboards`, `/v2/pulls`. A reload keeps the page, and the browser's Back and Forward go between a page and the thread (`app/use-page-address.ts`, the one effect that syncs the address). A page may keep more in its own address: Usage keeps the range in the query (`/v2/usage?range=week`), as classic's `/usage` does. `pageOfPath` knows only the pages that moved, so an address of a page that has not moved opens the thread.
- **Shared parts.** `primitives/Page.tsx` is classic's page column and heading, value for value (720px column, 56px top, 26px title, 36px between sections). A count after a title is type, not a pill.

- [x] **Usage** (`app/pages/UsagePage.tsx`, `behaviors/usage.ts`, `primitives/usage/`, `primitives/Segmented.tsx`). The range control with Custom days, the total, requests, tokens and cache share, the stacked chart by day or month with its readout, the tokens by kind, the Agents and Models tables with share lines, and the notes on prices. Data from classic's `useUsageReport` and `useAgentPresets`. Not the same: the four token figures are type in four columns, not filled tiles; an exact count shows in the window's tooltip, not the browser's. Checks: `v2:check --only pages`; unit tests in `tests/v2/pages.test.ts`.
- [x] **Settings** (`app/pages/settings/`, `app/use-settings-page.ts`, `primitives/settings/SettingsParts.tsx`). Appearance, Code, Open in (code hosts, Sourcegraph, editors, other links), Files and sessions, Sources (pull base branches, Open at login where the host has it), Agents (autocompact), Grafana (sites, Check, Remove, Connect), and the settings file. The same settings and the same file as classic: the page keeps the stored settings and the settings file the same while it shows (`startSettingsFile`, on a stream of its own: the host's live stream does not carry `/api/settings/events`). The sections that read the file, Open in among them, wait for this visit's first read of it: a write built from an older read would undo another change. Not the same:
  - Appearance sets the window's theme, Med Light or Med Dark (`med:v2-theme`, as the bar's button does). It has no System mode and no choice of light and dark theme: the window has one theme of each. Classic's theme keys in the file stay as they are.
  - No diff preview under Code: v2's diff has one layout and no wrap or text size, and classic's preview is Pierre's diff, which the window does not mount.
  - The window's own views do not read the Code and Files settings yet; they act on classic Med and the host, as before.
  - A choice is the browser's own `<select>` list under classic's trigger, not classic's menu. The rows are lines on the page, not a filled card. Open Sources opens classic Med's Sources page (the window has none). No section addresses (`/settings/open-in`): nothing in the window links to a section.
  - Not pressed in a check: Open at login, Grafana's Connect and Check, and Open Sources, which act outside the demo world. The demo world's host keeps its settings file in its own state folder (`<world>/state/settings.json`), which the first check asserts.
- [x] **Dashboards** (`app/pages/dashboards/`, `app/use-dashboards.ts`, `behaviors/dashboard-grid.ts`). The list by where each file lives, read again every 10 s; a dashboard at `/v2/dashboards/<id>?var-station=Brest&from=now-6h&to=now&view=Stations`, its file read again every 2 s, with its inputs, time range, views as tabs, panels on twelve columns (fewer on a narrow window), Read every panel again, History, Show the file, and the problems in the file. An input and the range are steps that Back undoes; a view replaces the address; a drag across a chart's time zooms the page. The page tells the host what it shows (`med dashboard`) and keeps History, as classic does. The demo world has two dashboards whose panels read rows written in the file (`scripts/explorations/world-pages.mjs`), so no check reaches Grafana or the network.
  - **Exception: the charts are classic's until v2 has its own.** The panels are classic's `ChartBlock` (with `ChartZoom`, `SharedCursor`, `OnBoard`), and the time picker and the History menu are classic's `TimeRangePicker` and `InputHistory`, imported from `@/web/components`. The v2 part is the page: the list, the heading, the inputs, the tabs, the grid, the file. `use-theme-mode.ts` aligns the document theme with the window so panels and their menus share the same palette. Their tooltips are the window's: both use `data-tooltip`. A text panel is v2's `MarkdownSurface`. The charts read the Grafana sites and chart sources from the settings file, so the page keeps the file's stream while it shows, as Settings does.
  - Not the same: a choice of more than two options is the browser's own list, without classic's search field (the list takes typed letters). No Ask the Superagent bar: the window has no Superagent, and the bar would start an agent. A chart's Connect Grafana opens the window's Settings (`/v2/settings/grafana`) at its top: classic's component opens classic's address, which the window takes as its own (`app/use-page-address.ts`), and the window's Settings does not scroll to a section. `med dashboard open` does not change the page: the window does not listen to the host's window events (`/api/windows`), so the command opens the dashboard in classic Med, and History does not record "agent". `med dashboard` still says that the page shows the dashboard. No dashboard beside a thread (classic's pane), and no dashboard link cards in a reply.
  - Not checked on the demo world, whose panels read rows: the drag that zooms the page (only a linked chart's time follows the picker), a live dashboard, a Grafana or chart source panel, and what `med dashboard` says the page shows. `v2:check --only pages` checks the list and its read again (a new file), a dashboard's panels, an input with Back, History, the time picker, a view, the file and its read again (an edit draws), a reload, classic's address of Settings and Back from it, a tiny and a narrow grid, classic's theme on the root and back, and that no request of the page leaves the host.
- [x] **Pull requests** (`app/pages/pulls/`, `app/use-pull-inbox.ts`, `behaviors/pull-inbox.ts`). What waits on you, then yours, as the host's gh reads GitHub: a review's state, why a row waits on you, where it is and its stack, who wrote it and when, its checks and conflicts, its size. The host's last list shows at once; a fresh one comes when it is a minute old, every two minutes while the window shows, and when it shows again. Refresh, and Your repositories or All of GitHub. The keys are classic's: ↑ ↓ and j k move, Enter or Space opens, ⌘↵ starts an agent that reviews it, ⌥↵ shows it on GitHub; the list keeps the focus when a row is clicked. A row opens the pull request as the host's pull job does in classic (a worktree, the checkout, its review), and the window shows the review's thread once its list has it: with an agent, the thread of the agent's session that took the review (`threadOfOpenedReview`). Until then the row says what the job does, or why it failed.
  - The demo world has a gh of its own, first on its PATH (`scripts/explorations/world-pages.mjs`): it answers the searches, `gh pr view` and `gh pr checkout` from fixtures and the world's own commits, refuses the rest, and logs each call with whether it answered to `<world>/gh.log`. The host has no gh sign-in (an empty `GH_CONFIG_DIR`, empty tokens), so a gh later on PATH could not read GitHub. The world's tide has a GitHub remote that nothing fetches.
  - Not the same: classic opens a row as a workspace that lists the job's steps; the window has no pull workspace, so the row shows the running step and the thread opens when the review is saved. A page that is left while a row opens forgets the job: the host finishes it and the thread is in the list, but the window does not open it or say why it failed. The scope is the browser's own list, and the rows are lines, not a card. The page with a pull request's comments (`primitives/PullRequestView.tsx` on fixtures) is not in the window yet.
  - Not checked: ⌘↵ (it starts an agent, the world's fake one; `threadOfOpenedReview` has unit tests), ⌥↵ (it opens github.com), and the timed reads (a minute, two minutes, on show again). `v2:check --only pages` checks that the host's gh is the world's, the list and its order, a row's marks, ↓ j k, Refresh, All of GitHub, Enter that opens the review's thread, a narrow window, and that the world's gh answered each call.

---

## Next steps

### Phase 1 — Correctness of what is there

- [x] Fix the data flow faults (2026-12-05).
- [x] Clear the lint debt in `src/v2`: zero warnings, and effects only in hook modules (2026-12-05).
- [ ] A host call that saves the resolve of a review note.
- [ ] Playwright e2e for the window on the demo world: select a thread, Back and Forward, open the fold, open the review, add two quick notes, archive, ⌘K and its scopes, themes.

### Phase 2 — Parity

- [ ] Pull request detail page in the window (rail section is done; `PullRequestView.tsx` needs live `gh` data wiring).
- [x] Review and changes take the main column on request (Expand, ⌘E). Not yet by themselves when the panel is too narrow.
- [ ] File-link chips in prose (`Archive all`, `Working…` row, and repo/branch bar menus are done).
- [ ] Verify the row menu, quote-reply, and fork with a live agent.
- [ ] Virtualized list on `SessionThreadView` for 500+ turns; trace scroll and thread switch.

### Phase 3 — Extensible plugins, Obsidian, dashboards

- [ ] Palette plugin loader (user commands; Obsidian Notes is built in today).
- [ ] Provider-agnostic dashboard connector (user script or data loader with a cache contract).
- [ ] Agent behaviour RPC / CLI so agents attach reviews and post updates without the legacy foreground modes. The `review-card` block is kept in `stream-store.ts` for that hand-off; the window does not make one up.

### Phase 4 — Cutover

- [x] Replace `/` with the v2 window (`src/web/main.tsx`), adding native `UpdateNotice` + auto-reload restart, in-window `Sources` page (`/sources`), `/review/<id>` deep-link resolution, custom `*.palette.yaml` support in `⌘K`, and `/v2/*` alias normalization (`2026-12-15`). `/classic` stays available as an opt-in fallback route while Dashboards shares classic's chart renderer.
- [x] Full `v2:check` browser suite (`flows`, `focus`, `pages`) running against canonical root routes (`/`).
- [ ] Icon craft pass: bespoke icons to replace the adapter in `theme/icons.tsx` (deferred).

## Markdown, 2026-12-06

v2 drew Markdown with a parser of its own: three heading levels, flat lists,
bold, code, wiki links. It now draws what classic Med draws, from the same
parser (Pierre Words, on the page's thread: 0.1 ms for a message, 12 ms for
55 KB).

- [x] Tables, task lists, nested and numbered lists, links, images,
      strikethrough, footnotes, folds, math (KaTeX, loaded with the first
      formula), Mermaid diagrams. `tests/v2/markdown.test.ts`.
- [x] A block that did not change is not drawn again (signature and key).
      The key is the block's tag and its number, so the block that grows in a
      reply that streams stays mounted.
- [x] What the user typed is plain text, with its line breaks and its
      `<tags>`, unless it holds Markdown (classic's `hasPromptMarkdown`).
- [ ] Code blocks have no syntax colours. They wait for Pierre, which will
      draw all code in v2.
- [ ] A `chart` block shows its source. Classic draws it with `ChartBlock`.
- [ ] A web link is a plain link. Classic's replies draw it with its site's icon.
- [x] A note's images: `NoteView` passes `vaultDocument` from `LocalRead.path`
      (`app/use-note-file.ts`, 2026-12-15), so vault images resolve.
- [ ] A relative link is text. `onFileLink` is the prop; no place gives it yet.
- [x] Comments in the file, the model (`behaviors/markdown-comments.ts`,
      `tests/v2/markdown-comments.test.ts`): a mark is `[words][^c1]`, a
      comment on a block is its id after the block, a thread is a footnote
      definition. Read, add, reply, resolve and remove are text to text.
      `parseMarkdown(text, { comments: true })` gives the marks as `mark`
      elements and the threads apart from the blocks.
- [x] Comments in the file, the page (`primitives/markdown/DocumentView.tsx`,
      `behaviors/document-page.ts`, `tests/v2/document-page.test.ts`, checks in
      `scripts/v2/validate-document.mjs`). The marked words, the threads in the
      margin (closed: type; open: a card with a reply line; resolved: one
      line), the open thread under its block in a narrow place, and the
      contents list with the current section and the comments. It is on the
      design page (Elements, "Document with comments"). The design is on the
      Claude Design canvas "Med documents and comments".
  - Not the same as the canvas: the words of a resolved thread have a dotted
    line under them and no tint, until the thread is open. The canvas draws
    the first paragraph larger; Markdown does not say which paragraph is a
    lead, so the page draws it as the others.
- [x] A comment from selected words (`behaviors/selection-comment.ts`,
      `tests/v2/selection-comment.test.ts`): a Comment line in the margin
      beside the block, then a card with the words and a line to write. The
      page tries the comment when the words are selected, and says why when
      the file cannot hold it (half of a link, half of inline code, a code
      block, a formula, two paragraphs). On three real files, 2,040 sampled
      selections gave no wrong edit; a trial takes 3 to 9 ms, 53 ms at most.
      The selection is the pointer's: the keys cannot select text of the page.
  - Not done: a selection that the pointer ends outside the page is not
    read. A comment that is not sent is lost when the file changes and its
    block moves to another line.
- [x] A review as one Markdown file (`behaviors/review-file.ts`,
      `behaviors/diff-lines.ts`, `tests/v2/review-file.test.ts`, checks in
      `scripts/v2/validate-review-file.mjs`). The file has fields at its start
      (`repo`, `base`, `head`), prose, and `diff` code blocks that name files.
      `writeReviewFile` writes one from a saved review's guide and its changed
      files: a block for each segment, the guide's comments as threads on
      lines, and the files that no segment names at the end. `DocumentView`
      with `diffs` draws each block as the diffs of its files, with Pierre
      (`primitives/code/`): a thread on a line is under its line, the control
      beside a line's number starts a comment, and the contents list has each
      section's files. It is on the design page (Elements, "Review file").
  - Smart about drawing again: a file's diff is drawn when the reader comes
    near it; a diff with more than 600 lines starts closed; a new comment
    changes the file's text, and Pierre changes nothing in the other diffs
    (a check counts the changes in another diff's shadow root: 0); a row of
    diffs is named by its files, so a first comment on it does not mount it
    again.
  - A thread of a diff that is closed or not drawn yet opens from the
    contents list: the open thread makes its diff show. A closed file's path
    says how many comments are in it.
  - The page's layout is floats, not CSS anchors: a row of diffs takes the
    margin too, and `clear` puts it under the threads above it. The document
    card is the same to the pixel as it was with anchors (16 rows measured).
  - The fields at the start of a file are read only by a page of a file
    (`parseMarkdown(text, { fields: true })`); other Markdown draws them as
    classic does.
  - Not done: the unchanged
    lines between two hunks do not open: that needs the files' full text
    (`loadDiffFiles`). A `diff` block that holds a patch is drawn as code. A
    segment's area is not in the file. The keys cannot start a comment on a line: Pierre shows
    its control for the pointer only. A guide's comment that names a moved file by its
    old path has its place in its words, not on the line.
  - Not checked in a browser: the space above the comments whose words are
    gone (56px, inside the part now), which no fixture has.
- [x] A code block of Markdown has the colours of Pierre's highlighter
      (`theme/code.ts`, `primitives/markdown/use-code-tokens.ts`), as
      classic's Markdown: tokens as spans in the page, not a shadow root, so
      a selection, a comment and find read the same words. The grammar of a
      language loads with its first block; after that a block has its colours
      in its first frame, also while it streams. `text` and code of more
      than 200 000 characters stay plain.
- [x] The Changes panel and a commit's diff draw their lines with Pierre
      (`primitives/diff/HunkBlock.tsx` with `diff`, `DiffViews.tsx`,
      `app/use-working-changes.ts`; checks in
      `scripts/v2/validate-changes-panel.mjs`). Each hunk shows, with the
      lines between them folded; v2's own lines showed the hunks as one, under
      the first hunk's header.
  - The working diff is read again each few seconds while an agent works.
    `diffsOfPatchAfter` (`behaviors/diff-lines.ts`) keeps the object of each
    file whose part of the patch is the same, so that file is not parsed
    again and Pierre does not draw it again: a check counts 0 changes in the
    open file's lines when another file changes.
  - In the panel beside a thread the list of files is over the lines (five
    files high at most, then it scrolls); expanded, it is beside them. Before,
    the list took half of the panel and the lines had 170px.
  - The design page's sample files have no patch: `patchOfFiles`
    (`behaviors/diff.ts`) makes one for Pierre.
  - The list of files reads a path with a space (Git ends it with a tab) and
    a quoted path (a name that is not ASCII) as Pierre does; before, the
    first had the tab in its name and the second was not in the list.
  - Not seen in a browser: a binary file, a change of mode only, and a file
    that only moved. Pierre has them with no hunk: a header with nothing
    under it is what the code gives.
- [x] Pierre draws every diff. The guide of a review and a pull request's
      files had v2's own lines, because their comment cards were between
      the lines. The cards are Pierre's annotations now
      (`primitives/diff/HunkBlock.tsx`, `behaviors/diff-comments.ts`, which
      the review file's `DiffBlock` uses too). v2's own line renderer and
      its highlighter (`primitives/diff/highlight.tsx`) are removed.
  - The control beside a line's number starts a note, on one line or on the
    lines that the reader drags over, also on a line that the change
    removed (`side: "old"`). Before, only a line of the new file took one.
  - A card whose line the diff does not show is under the file's lines.
    Before, it did not show.
  - An answer in a card draws none of the lines again (a check counts 0
    changes), because the list of annotations is the same object while it
    says the same.
  - The control has a name and a tooltip ("Add a note for the agent",
    "Comment on this line" in a review file). Pierre makes it with no name:
    `DiffLines` names it on the pointer's way to it. A `pointerover` between
    two elements of one shadow root does not leave the root, so the window's
    tooltip follows pointer moves while the pointer is in one
    (`primitives/use-tooltip.ts`).
  - Checks: `scripts/v2/validate-diff-comments.mjs` (the guide on the demo
    world, the pull request's files on the design page).
  - Not done: the file view. Not checked: the light theme and a narrow
    panel by eye, a pending note while another note comes in by hand, and a
    trace of a large review in the guide.
- [x] Find in the page, ⌘F (`behaviors/document-find.ts`,
      `effects/use-document-find.ts`, `primitives/markdown/DocumentFind.tsx`,
      checks in `scripts/v2/validate-document-find.mjs`). One find for the
      whole page, as on the canvas's Find board: the prose, the lines of the
      diffs, and the threads' words, with one count and one order. Enter and
      ⌘G go to the next match, Shift+Enter and ⇧⌘G to the one before, Escape
      closes. Aa, ab and .* are match case, whole word and regular
      expression, as classic's find reads them.
  - Code that is not drawn is found too: the matches in diffs and in threads
    are counted from their text, and the prose's where it is drawn. A step
    to a match in a closed or far file opens the file and draws it; a step
    to a match in a closed thread opens the thread, and the focus stays in
    the bar.
  - The matches are painted with the CSS Custom Highlight API, which changes
    no element: Pierre draws nothing again, and the rules for its shadow root
    go in with its CSS. Pierre says when it has drawn a file, and the page
    paints again then.
  - The contents list is the list of matches while find has a query: each
    section and each file says how many it has.
  - The page takes ⌘F when the reader pressed in it last, or when it is
    alone in the window (the expanded Review panel). Beside a thread, the
    thread's own find takes ⌘F when the reader pressed in the thread last.
    The keys are the page's only when the focus is in it or on nothing, and
    not under a dialog. Escape gives the focus back to where it was.
    Find starts from the first row in view, and the page moves only when the
    reader types or steps: a new text of the file moves nothing, and it ends
    a move that waits for code to be drawn (so does a wait of 4 s).
  - In a new text of the file the reader stays on their match, by what it is
    in (a row's prose, a line of a file, a thread), not by its number: an
    agent's paragraph with the words before it makes "3 of 7" into "4 of 8".
    A file opens for a match only on the reader's move, once: the reader
    can close it, and it stays closed when the page draws again. A move that
    found nothing is kept as such: a match that a later text has opens no
    file.
  - Each block of the prose is one text: a match can cross bold text or a
    link, and the end of a line of a paragraph is a space. A line break
    (`<br>`) and a part that find leaves out end the text. All the matches
    are counted; the first 2000 are painted. Two pages on one screen each
    keep their own ranges in the two highlights.
  - A pattern that the Unicode rules refuse (`foo\-bar`, `a{`) is read by
    the old rules. A pattern that takes very long has no guard, as classic.
  - Not done: replace; a match across two blocks; the matches in a formula
    or a diagram; a narrow page has no list of matches. A thread's words
    are counted from their Markdown, so a match in a link's address counts
    and has no paint. A row's prose is known by the row's number: when an
    agent puts a block before it, the reader's match can be another one
    (the page does not move for it). Not measured: with find open, a new
    text or a thread that opens is two commits, and each walks the page's
    drawn text; each file that Pierre draws walks the drawn lines of all.
    Take a trace on a large review before a claim about speed.
- [x] Vault notes as document pages (`app/NoteView.tsx`, `app/use-note-file.ts`,
      checks in `scripts/v2/validate-note-file.mjs`, 2026-12-15). An Obsidian note
      in `/v2` opens in `DocumentView` with `⌘F` find, `vaultDocument` image
      resolution, `[[wikilinks]]`, live 3 s disk polling for external agent edits,
      and conflict-safe footnote comment writes through `POST /api/local-files/write`
      (re-reading and replaying `DocumentEdit` on 409 or `file-not-open` after a
      host restart).
- [ ] Comments in the file, what is left: a comment on a block, remove a
      comment, the Contents control of a narrow page, a way to select
      words with the keys, and opening a repository Markdown file in `/v2` as
      this page.

## Review files, as built (2026-12-07)

A real review has its file, and the Review panel of `/v2` shows it.

- **Where.** `<state>/review-files/r_<id>.md` (`host/review-files.ts`). The
  saved review's record (`host/saved-reviews.ts`) is not changed.
- **Who writes it.** The host, when the file is first asked for:
  `writeReviewFile` (`shared/review-file.ts`) from the newest guide, the
  changed files of the review's first own comparison, and the comments that
  the review has as notes. The notes go in once: after that the file is the
  place of the review's comments for v2.
- **A new hand-off.** One file for a review. When the review has a new
  version, the host writes the file again from the new guide and keeps the
  threads that a person wrote, answered or resolved. A kept thread whose
  file is not in a block has no mark, and shows with the comments whose
  words are gone.
- **How the window reads it.** `GET /api/reviews/:id/file` gives the text, a
  hash of it, its path, the comparison and the version. `app/use-review-file.ts`
  asks again each 2 s with `?known=<hash>` and gets no text when it has not
  changed: an agent edits the file on the disk, and no event tells the host.
  The diffs come from `/api/reviews/:id/targets/:target/review`, read once
  for a version, through `diffsOfPatch`.
- **How the window writes it.** `POST /api/reviews/:id/file` with the new
  text and the hash that the edit was made on. The host refuses an old hash
  (409). `DocumentView` gives each edit as a function too, with the text
  that it was made on (`behaviors/document-edit.ts`): when the host's text is
  another one, the hook makes the edit again on it, so both writers' lines
  stay. A reply and a thread's state go to the thread with the same id and
  the same first message; a new comment goes on its block where the block
  is now, when its lines are the same. Edits are written one at a time, and
  the page shows an edit at once.
- **How an agent writes it.** A plain edit of the file. "Send to Claude" in
  the panel sends the thread's agent the file's path and three sentences on
  the format.
- **The panel.** One line over the review: File or Guide, and the send
  control. File is the default and is the window's choice, not a thread's.
  Beside the thread the file is the narrow page; expanded (⌘E) it is the
  full page with the contents list when there is room. Guide is classic's
  view, with classic's notes: a comment written there after the file exists
  is not in the file.
- **Checks.** `tests/integration/review-file.test.ts` (the host),
  `tests/v2/document-edit.test.ts` (the edits, made again), and nine browser
  checks on the demo world (`scripts/v2/validate-review-panel.mjs`): the
  file opens and is on the disk, the narrow page, a line comment is in the
  file, an agent's edit of the file shows with no reload, a reply and a new
  comment on an old text get a 409 and are made again, the expanded layout,
  the way to the guide and back, and Send (the world's fake Claude gets the
  message).

The Med skill (`skills/med/SKILL.md`) says how an agent answers in a review
file; the send message says it too, for an agent that does not have the skill.

- **The page stays.** The file's page stays mounted, out of view, when
  another panel shows or the panel closes (`app/ThreadWorkspace.tsx`): its
  scroll position, its open thread and its find stay. Out of view, and under
  a note or a page that covers the thread, the host is not asked for a new
  text; back in view, the page shows what an agent wrote meanwhile. The diffs
  of a new version of the review load under the last version's, so the page
  keeps its height.
- **A write goes again.** When the host does not answer a write (it starts
  again), the write waits and goes again, three times in about 5 s, before
  the reader gets a notice.
- A thread with no review says so in the File view, as the Guide does.

Not done:

- The file of a review that is deleted or archived stays in `review-files/`.
- A review with more than one repository shows its first own comparison only.
- The patch is read on the main thread (`diffsOfPatch`); classic has a
  worker for a large one.
- The file's page is made again for another thread, and when the reader
  goes to the Guide and back. Its place is kept as a number of pixels: when
  the panel has another width on the way back (closed from the expanded
  page), the same number is another paragraph.
- Classic does not read the file. The Guide view and classic write notes
  that the file does not get. The next step is one store: either the guide
  view goes from v2, or classic reads the file too.
- File Send waits for outstanding writes, including across thread changes.
  It still does not identify which comments are new since the last send.
- After a failed submission, Guide keeps the field or moves the text to
  the review's recovery list on leaving it. File keeps a separate copy
  beside any newer draft. This is window memory only. Reloading loses the
  copy. See [review changes](../../docs/usage/review-changes.md#in-a-thread).
- After an edit that was made again, the focus goes to the id that the
  thread had on the page, which can be another thread's.
- Not measured: what the page costs while an agent's answer streams. The
  page is behind a `memo` with the file's parts as props, so the thread's
  renders do not make it again; take a trace before a claim about speed.
