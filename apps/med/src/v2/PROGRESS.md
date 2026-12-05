# Med v2 Clean-Slate Progress & Roadmap

North star: replicate original Med's discreet 1:1 visual design and tactile UX on top of clean, pure headless behaviors (`apps/med/src/v2/behaviors/`) and two crafted themes (Codex Light & Codex Dark). Cut unnecessary features (Superagent, legacy foreground CLI modes, bottom status rail, folder-grouped threads, redundant chrome) while improving core flows (Token Input, streaming scroll preservation, GitHub PR view, Obsidian notes, extensible palettes, and provider-agnostic dashboards).

---

## Done

### Infrastructure & Daemon Performance

- [x] **Fast `med restart` (<150 ms on Bun)** via prebound HTTP bootstrap, lock-safe handoff, and socket drain (`40a47b6f`).
- [x] **Frontend Restart button** wired cleanly through `/api/service/restart` with zero `ECONNRESET` (`40a47b6f`).
- [x] **Isolated `/design` workbench route** lazy-loaded with zero background API requests or console errors (`4429ef98`).

### Layer 1: Pure Headless Behaviors (`apps/med/src/v2/behaviors/`, zero React/DOM)

- [x] `workspace-shell.ts` — Deterministic Workspace FSM guaranteeing right-sidebar/panel toggles never reset active `repoId` or `branch`, and session-attached reviews open inside the active workspace.
- [x] `sidebar-list.ts` — Flat `Pinned` + `Recent` ordering, pinning, reordering, and keyboard selection.
- [x] `token-input.ts` — Hybrid text + atomic token segments (`@`, `#`, `/`), idempotent trigger toggle/swap (no `@@@`), single-press Backspace deletion, unified `Cmd+A` select-all across tokens + text, and full `Cmd+Z` / `Cmd+Shift+Z` undo/redo history.
- [x] `stream-store.ts` — Pure normalized Turn/Block store with in-place review card upserts.
- [x] `scroll-anchor.ts` — Strict non-auto-pinning viewport state machine + backward-first `Cmd+F` search.
- [x] `comments.ts` — Strictly separated Local Agent Comments and connector-gated GitHub PR Review Comments.
- [x] `connectors.ts` — Multi-host `gh` CLI (`GH_HOST`), provider-agnostic Dashboard spec, Obsidian note source, and Palette plugin contracts.
- [x] Unit test suite in `apps/med/tests/v2/behaviors.test.ts` (11/11 passing).

### Layer 2: Crafted Primitives & `/design` Workbench (`apps/med/src/v2/primitives/`, `apps/med/src/v2/design/`)

- [x] **Codex Light & Dark token contract** (`v2.css`, `tokens.ts`) using Med's translucent text-mixed hairlines (`color-mix(in srgb, var(--v2-text) 8% / 14% / 5% / 9%)`), layered shadows, tactile press (`scale(0.97)`), and `--ease-out` / `--ease-in-out` / `--ease-press` curves. Purged purple chrome.
- [x] **Pierre icon adapter** (`theme/icons.tsx`) reusing Med's crisp `Icon.tsx` while deferring custom high-res icons.
- [x] **Editorial Bento `/design` (`Elements` tab)** — Controls, 8-band seamless color ramp, `Aa` typography specimen, interactive animated bezier motion curves, Token Input, Sidebar, Agent vs. GitHub Comments, 3-mode Diffs, Prose & live Pele Mermaid diagrams, and Dashboard.
- [x] **Discreet, foldable, Slack-style comments** (`CommentCards.tsx`) — Flat chronological message stack (no reply indentation), inline filenames hidden unless `showLocation` is enabled (aggregate Comments list), no redundant hostname clutter, foldable threads, and auto-collapsed resolved comments.
- [x] **Three explicit diff modes** (`DiffViewer.tsx`) — Guided Review, Branch/Working Diff, and Commit Diff with Codex syntax tinting and hover-revealed `+` comment affordance.
- [x] **Token Input composer** (`TokenInput.tsx`) — 1-press Backspace, `Cmd+A` select-all with synchronous Copy/Cut/Paste, `Cmd+Z` undo/redo, idempotent `@`/`#`/`/` toggles, and explicit Stop button (Escape never aborts streaming).

---

## Current Pass (1:1 Original Med Parity)

- [x] Commit unrelated completed edits in `packages/elements` (`9ae93f42`) and `apps/reader` (`b9ffda35`).
- [x] **1:1 Pointer Lift-Up Drag-and-Drop in `SidebarList.tsx`** — Replaced HTML5 drag-and-drop with original Med's pointer lift-up card (`position: fixed` floating row tracking pointer), empty landing slot (`v2-sidebar-slot`), smooth FLIP glide (`element.animate translateY`), and smooth settle animation into its landing slot on drop (plus `Escape` cancel and keyboard focus sync).
- [x] **Removed bottom status rail** completely from the v2 app shell (`FlowsTab.tsx`).
- [x] **1:1 Med App Shell layout parity (`FlowsTab.tsx`)**:
  - Full-height Left Sidebar (`panel`): top sidebar-toggle + back/forward arrows, `+ New` and `Notifications` links (no Superagent), flat `Pinned` + `Recent` list, and bottom utility links (`Archived`, `Pull requests`, `Dashboards`, `Notes`, `Settings`).
  - Top Workspace Bar (`44px`): quiet `repo` + `branch` header on left (no clunky `<select>` boxes), quiet icon strip + right-sidebar toggle on right.
  - Center Thread Column: clean prose, review dock strip above the composer (`3 files  +142 −28` + `Review ⌥↵` + `Reply`), and minimalist Med composer.
  - Right Inspector Sidebar: clean `Thread` / `Agent` / `Reviews` / `Spend` overview panel alongside `Review`, `Changes`, `PR`, `Comments`, `Dashboard`, and `Notes` panels.

---

## Next Steps (Path to Shipping v2)

### Phase 1 — Finish 1:1 UI & Interaction Parity in `/design`

- [ ] Port Med's full **Right Inspector overview** (`Thread`, `Agent`, `Reviews` list with unread dots/dates, `Spend` breakdown) and verify panel switching (`Inspector ↔ Review ↔ Changes ↔ PR ↔ Comments ↔ Dashboard ↔ Notes`).
- [ ] Port Med's **turn actions & quote-reply** UX (copy turn, reply/quote passage, fork thread) and **Review dock** (`Review ⌥↵` shortcut).
- [ ] Add `SessionMenu` (`...` hover menu with single-key shortcuts `P` Pin, `U` Unread, `R` Rename, `A` Archive, `D` Delete).
- [ ] Add **Notifications** & **Archived** views inside the left sidebar flow.
- [ ] Refine **GitHub PR** view (`Overview`, `Timeline` with grouped commits + review verdicts + CI check logs, `Files`, `Commits`) to 1:1 Med restraint.

### Phase 2 — Real Daemon & Transport Wiring

- [ ] Connect `stream-store.ts` to Med's live ACP session event stream (Claude, Codex, Pi) with zero duplicate windows and reliable session-attached review updates.
- [ ] Connect `workspace-shell.ts` to real Git repositories, worktrees, and branches via host HTTP/WS API.
- [ ] Connect `comments.ts` local notes to Med's local store and remote PR comments to multi-host `gh` CLI (`GH_HOST` for Enterprise domains).
- [ ] Wire virtualized list layer on top of `SessionThreadView` for 500+ turn transcripts without scroll jitter.

### Phase 3 — Extensible Plugins, Obsidian & Dashboards

- [ ] Implement custom **Palette Plugin** loader (YAML / user-configured commands + built-in **Obsidian Notes** palette and normal folder viewer).
- [ ] Implement provider-agnostic **Dashboard Connector** (user-authored script/data loader + cache contract, zero Grafana lock-in).
- [ ] Define **Agent Behavior RPC / CLI** surface so agents attach reviews, post updates, and trigger UI behaviors cleanly without legacy foreground CLI modes.

### Phase 4 — Cutover & Deferred Polish

- [ ] Replace legacy `App.tsx` / `Workspaces.tsx` / `SessionThread.tsx` with `v2` shell; remove Superagent and unused theme/legacy code.
- [ ] Full Playwright e2e regression suite + performance traces (60/120 fps scroll, sidebar lift-drag, `<150 ms` restart).
- [ ] **Deferred Icon Craft Pass**: Design bespoke high-resolution icons (authored at 24–32px and optically scaled down to 14–16px) to replace the current Pierre icon adapter (`apps/med/src/v2/theme/icons.tsx`).
