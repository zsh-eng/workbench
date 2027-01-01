# Med v2

The clean-slate Med window. [PROGRESS.md](PROGRESS.md) has the roadmap; this
file has the rules for code in this folder.

## Layers

| Folder        | Holds                                                            | May import                     |
| ------------- | ---------------------------------------------------------------- | ------------------------------ |
| `behaviors/`  | Pure state machines and reducers. No React, no DOM.              | nothing in `v2`                |
| `theme/`      | Tokens, the theme scope, shared style maps, the icon adapter.    | `behaviors/` types             |
| `effects/`    | The few named effect hooks, and ref callbacks for focus.         | nothing in `v2`                |
| `primitives/` | Components that draw one thing from props. No fetch, no stores.  | the three above                |
| `design/`     | The `/design` workbench: every primitive on fixtures.            | all of the above               |
| `app/`        | The `/v2` window: host data (`@/web/data`, `@/shared`) to props. | all of the above, `@/web/data` |

The window adapts shared code in these places.

- `app/` connects host data and the shared readers to the window.
- `theme/icons.tsx` supplies the shared icons.
- `theme/keys.ts` uses the same chord spelling, key names, and platform
  detection as the file viewer. `theme/diagram.tsx` gives the shared Mermaid
  figure its local theme. It works in a nested design preview too.
- `behaviors/reply-quote.ts` uses the shared pure inline quote format.
- `behaviors/markdown.ts` is the adapter of Med's one Markdown parser, Pierre
  Words (`@/web/markdown/words`), which is pure.
- `behaviors/markdown-comments.ts`, `behaviors/diff-lines.ts` and
  `behaviors/review-file.ts` give v2 the pure code of `@/shared` that the
  host uses too, to write a review's file (`host/review-files.ts`): the
  comment format, the reads of a diff, and the review file's writer.
- `theme/code.ts` names the shared Pierre themes and its highlighter
  (`@/web/pierre-theme`), and reads a code block's tokens with it, so code
  has the same colours in both.

Write `@/…` (it is `src/…`) for every import: `@/v2/primitives/controls`.
The linter refuses `../`.

`app/pages/dashboards/` uses the shared charts, time picker, and History.
`app/FileWindow.tsx` shares its file and symbol pickers and read-only
`FullFileView`. Opening the reader leaves the underlying page mounted.
Keep the picker in the window's initial module graph. The very first key
after `⌘⇧K` must go to search. Re-read the selected file on every acceptance.
`app/use-theme-mode.ts` keeps the document and portalled controls in the
same palette. The thread adapter uses `useStreamedReplies` to
keep text visible until the saved reply arrives. `app/ComposerModel.tsx`
uses the same `ModelPicker` and `ChoiceSelect` as the file tools. Keep agent
choices scoped to the preset on New and to the current session on a reply.

### Reply and delivery state

- Keep typing local to `ReplyComposer`. `behaviors/reply-box.ts` serializes
  sends per thread. `app/reply-drafts.ts` restores the tab's text, references,
  image IDs and unconfirmed sends. The window never sends on reload.
- `effects/use-prompt-images.ts` stores an attachment once. New drafts use
  local storage and replies use session storage. Reuse the same ID until
  removal or acknowledgment. A missing attachment must block submission.
- `app/use-follow-ups.ts` keeps a bounded copy of queued attachments in the
  sending window. The transcript and send menu refer to the same message
  ID. Keep that ID and the original timing through an ambiguous retry.
- Agent questions use the permission channel. Preserve a reply in progress
  when answering, skipping or moving between questions. Setting writes
  follow the session across navigation. Do not re-enable Send on an old
  permission snapshot after a mode change.

### Loading and layout

`src/web/main.tsx` starts the selected window module alongside authorization
and first-run checks. Repository file links open in the main window. Only
`/files` and `/file/<absolute path>` load the standalone file entry.
Both entries lazy-load `LiveMarkdown` from the same shared editor.
No private page mounts before authorization.

Render available data immediately. For a pending operation, disable its
duplicate action immediately too. Use `LoadingText` for pending labels. It reserves the text and shows a gleam after 300 ms, with static text for reduced motion or forced colors. Keep the final geometry from the first frame. `ActionLabel`
lays both labels in the same space. Preserve usable content on refresh and
surface any error immediately. The small-diff reader shows patch text while
syntax loads. A text selection holds the plain reader until released.
Find highlights its match on the plain lines and again after syntax arrives.

## Styles

All styles are StyleX. The linter refuses `style` and `className` on an
element in this folder.

- Theme values come from `tokens` in `theme/tokens.stylex.ts`; radii, curves
  and type families from `radius`, `ease`, `font` there. Do not write a colour
  that a token has.
- For nested corners use `max(0, outer radius − inset)`. Measure the inset
  from the outer border edge to the inner fill, including borders and padding.
  A shadow adds no layout inset. Scale the outer radius once and derive the
  inner one from the same spacing value used for layout.
- `ThemeScope` is the root of a surface and sets the theme. Scopes nest.
- `Button`, `IconButton`, `FloatingPill` (`primitives/controls.tsx`) are the
  buttons. `xstyle` changes one for one place.
- `text.mono`, `text.num`, `text.truncate`, `motion.pulse` (`theme/shared.ts`)
  are the shared treatments.
- A component that takes styles from its caller names the prop `xstyle`
  (`StyleXStyles`) and applies it last: `stylex.props(styles.base, xstyle)`.
- `const styles = stylex.create({…})` goes at the end of the file. Name a
  style for its role (`header`, `rowSelected`), not its look.
- State is a conditional style, not an attribute selector:
  `stylex.props(styles.row, selected && styles.rowSelected)`.
- A child that follows its ancestor's hover or focus uses a named marker from
  `theme/markers.stylex.ts`, one per component: `sidebarRow` on the ancestor
  and `[stylex.when.ancestor(":hover", sidebarRow)]` in the child's style.
  Do not use `stylex.defaultMarker()`: nested components would share it.
- A control says what it is in the window's tooltip, not the browser's:
  `IconButton` shows its `title` (or its `aria-label`) and its `keys`; other
  elements take `{...tooltip("Name")}` from `primitives/Tooltip.tsx`. Do not
  set a native `title` on a control: it is slow, and both would show.
- A value known only at run time (a drag position, a measured width, a
  fixture's colour) is a dynamic style: `at: (x: number) => ({ left: x })`.
- StyleX takes longhands: `paddingBlock`/`paddingInline`, `borderWidth` +
  `borderStyle` + `borderColor`, `backgroundColor`, `transitionProperty` +
  `transitionDuration` + `transitionTimingFunction`. `flex: "1"` is a string.
- Later wins: a plain value in a later style replaces every state of that
  property in an earlier one (its `:hover` too). It wins per property name:
  a later `padding` does not replace an earlier `paddingInline`, so override
  with the key that the base style used.

## Effects

A component in this folder has no `useEffect`, `useLayoutEffect` or
`useInsertionEffect`: the linter refuses the import outside a `use-*.ts`
module. An effect syncs React with something that React does not own (the
host, a timer, the scroll box, a window listener). For all other work, use
one of these, in this order:

1. **Derive it in render.** A value that follows props or state is an
   expression, or `useMemo` when it costs.
2. **Do it in the event handler** that caused it: start the timer where the
   value is set (`useExpiringState`), scroll where the key is handled.
3. **Follow a prop in render** when state must change with it: keep the last
   value in state and compare (`useSidebarList`, `useThreadHistory`,
   `useThreadFold` in `primitives/comments/frame.tsx`). No frame shows the stale state.
4. **Use a ref callback** for work that lasts as long as an element: focus
   (`effects/focus.ts`), an observer on the node (return its cleanup).
5. **Use a named hook** from `effects/`: `useWindowEvent`, `useDocumentEvent`,
   `useUnmount`, `useExpiringState`, `useLatest`.
6. **Write a `use-*.ts` module** for a new sync. Its comment names the outside
   system. `useEffectEvent` reads the latest props, so the dependencies stay
   honest; a dependency that is only a trigger gets a
   `// oxlint-disable-next-line react/exhaustive-effect-dependencies -- reason`.

Keep the number of effects low. Check each new subscription for cleanup
on a fast thread switch or a hidden workspace.

## Lint

`vite.config.ts` has one block for `src/v2` and `tests/v2`. It adds the
`promise`, `unicorn` and `oxc` plugins to the app's five, and makes these
errors. (`import` is on for the whole app because `import/no-cycle` needs
the module graph; `import/default` is off, for existing findings.)

- Effects: the import ban above, `react/set-state-in-effect`,
  `react/no-deriving-state-in-effects`, `react/exhaustive-deps`,
  `react/exhaustive-effect-dependencies`.
- The rules of React: `react/rules-of-hooks`, `react/refs` (no ref read or
  write in render), `react/purity`, `react/immutability`,
  `react/set-state-in-render`, `react/static-components`,
  `react/no-unstable-nested-components`, `react/memo-dependencies`.
- Structure: `import/no-relative-parent-imports`, `import/no-cycle`,
  `import/no-duplicates`, `typescript/consistent-type-imports`,
  `promise/catch-or-return`, `react/button-has-type`,
  `react/jsx-no-useless-fragment`, `stylex/no-unused` (no style that nothing
  applies), and no `style` or `className`.

The folder has zero warnings. A rule is turned off for one line only, with
the reason after `--`.

## Checks

Run these from the workbench root. Pick a free port for each worktree.

```sh
bun run --cwd apps/med typecheck
bun run --cwd apps/med lint
bun run --cwd apps/med format:check
bun run heavy bun run --cwd apps/med test:unit tests/v2
bun run heavy bun run --cwd apps/med v2:build
bun run heavy bun run --cwd apps/med v2:check --list
bun run heavy bun run --cwd apps/med v2:check --port 6443
bun run heavy bun run --cwd apps/med v2:check --port 6443 --only files
bun run --cwd apps/med v2:serve --port 6440
```

Use `--only` while iterating, then run the full suite. When adding a
keyboard action, try it from a real editor with a selection, follow
the action through to the result, and check where Escape leaves focus.
Keep the [shortcut guide](../../docs/usage/keyboard.md) and the in-app `?`
list in step with what actually works.

| Group                       | What to exercise                                                                         |
| --------------------------- | ---------------------------------------------------------------------------------------- |
| `newThread`, `recovery`     | Leave an unfinished task, switch threads, return to the draft or recover a comment.      |
| `replies`, `replyDrafts`    | Switch threads during an outage, reload, retry and recover the next draft.               |
| `pictures`                  | Paste, drop, preview and remove images, including slow reads and denied storage.         |
| `questions`                 | Answer with numbers and text. Check the answer and reply on a short screen.              |
| `newModel`, `agentSettings` | Change effort, cycle modes, wait for receipts and switch threads during a change.        |
| `followUps`                 | Swap delivery keys and recall a message while typing, offline or reading earlier turns.  |
| `stability`                 | Hold syntax and note writes, switch reviews, refuse saves and check delayed feedback.    |
| `continuity`                | Send while reading, open a fold, find hidden text and step across a history boundary.    |
| `window`, `columns`         | Hide the installed title bar, resize a split, cross the phone breakpoint and restore it. |
| `keyboard`, `focus`         | Try a command in and out of text, dismiss one layer at a time and check focus.           |
| `files`                     | Open a file by shortcut or reference, preview a symbol and return to the selection.      |
| `diagrams`                  | Expand, turn, copy, and dismiss a diagram. Check incomplete and invalid fences too.      |

`v2:serve` keeps the demo host running until you stop it. It uses a
temporary checkout, browser address, vault, and fake agents. Use that
environment for interaction tests and captures. `v2:dev` reads real data.

`v2:build` does not touch `dist`, which the everyday Med service serves.
