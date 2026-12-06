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

Only `app/`, `theme/icons.tsx`, `theme/code.ts`, `behaviors/markdown.ts` and
`behaviors/review-file.ts` import from outside `v2`. `behaviors/markdown.ts`
is the adapter of Med's one Markdown parser, Pierre Words
(`@/web/markdown/words`), which is pure. `theme/code.ts` names classic's
Pierre themes and its highlighter (`@/web/pierre-theme`), so code has the
same colours in both. `behaviors/review-file.ts` reads a saved review's guide
(`@/shared`), which is pure; it moves to `@/shared` when the host writes
review files.

## Markdown

`MarkdownSurface` draws all Markdown: a thread's messages, a review's prose,
a pull request's description, a note. It draws what classic Med draws.

- `behaviors/markdown.ts` parses (`parseMarkdown`): blocks, each with a
  `signature` (what it draws) and a `key` (which block it is), and headings.
- `primitives/markdown/nodes.tsx` draws a block's nodes, one StyleX style for
  each tag. Add a tag there; do not write HTML into the page.
- A block is drawn again only when its signature changes. So a block takes
  plain values, never a callback: a link says what it opens in a `data-md-*`
  attribute and the surface's one click handler opens it.
- A block's key is its tag and its number among the blocks of that tag. A
  reply that streams keeps the key of the block that grows.
- What the user typed is plain text unless it holds Markdown
  (`promptMarkdown`), as in classic Med.
- `behaviors/markdown-comments.ts` reads and writes comments that a Markdown
  file holds. `DocumentView` (`primitives/markdown/`) draws such a file as a
  page: the contents beside it, each thread beside the block of its words.
  `behaviors/document-page.ts` is its model (rows, outline, threads).
- A comment starts from selected words: the margin shows a Comment line, or
  why the words cannot hold one. `behaviors/selection-comment.ts` finds the
  words in the file by asking the parser (it reads the one block with a
  probe character in it), adds the mark, and reads the block again: the edit
  stands only if the block is the same but for the mark, and the mark is on
  the selected words at the selected place.
- What the page draws from something else than its words (a formula, a
  diagram, a code block's language) has `data-md-skip`: a selection does not
  count it as words.
- `DocumentView` places a thread with floats: the text is one column of
  floats and the threads are another, so a thread is level with its block,
  or under the thread before it. Nothing is measured, so it needs no effect,
  and the text keeps its rhythm when a thread opens. A row's space is its
  `padding-top`, and a row's element has no margin of its own (`flush`).
- A review is a Markdown file too (`behaviors/review-file.ts`): prose, and
  `diff` code blocks that name files, one path a line. `DocumentView` with
  `diffs` draws the diffs of those files in the block's place
  (`primitives/markdown/DiffBlock.tsx`). A comment on a line of a diff is a
  comment on the block, with `path:line` at the start of its thread.
- Pierre draws every diff of that page (`primitives/code/DiffLines.tsx`,
  with the workers of `CodeWorkers`), in classic's Codex theme of the scope
  (`useScopeTheme`). Give it the same `file`, annotations and callback while
  they say the same: it draws again for a new object. A part that React
  draws inside a Pierre diff (a thread under a line) is in a slot that Pierre
  makes after the commit, so it takes the focus with `focusWhenShown`.
- A file's diff is drawn when the reader comes near it (`useNearView`), and
  a long one when the reader opens it.
- `Formula` is the one place with `dangerouslySetInnerHTML`: KaTeX's markup.

## Imports

Write `@/…` (it is `src/…`) for every import: `@/v2/primitives/controls`.
The linter refuses `../`.

One place mounts classic components: the Dashboards page
(`app/pages/dashboards/`) draws its panels with classic's charts, time picker
and History menu until v2 has its own ([PROGRESS.md](PROGRESS.md), Pages from
classic Med). For them, `app/use-dashboards.ts` imports classic's theme
controller (`@/web/themes`).

## Styles

All styles are StyleX. The linter refuses `style` and `className` on an
element in this folder.

- Theme values come from `tokens` in `theme/tokens.stylex.ts`; radii, curves
  and type families from `radius`, `ease`, `font` there. Do not write a colour
  that a token has.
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

`src/v2` has 31 effects, in 17 `use-*.ts` modules. Keep the number low.

## Lint

`.oxlintrc.json` has one block for `src/v2` and `tests/v2`. It adds the
`promise`, `unicorn` and `oxc` plugins to the app's five, and makes these
errors. (`import` is on for the whole app because `import/no-cycle` needs
the module graph; `import/default` is off, for classic's 10 findings.)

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

```sh
bun run typecheck
bunx oxlint src/v2 tests/v2 && bunx oxfmt --check src/v2 tests/v2
bunx vitest run --project unit tests/v2
bun run v2:build                       # into .test-artifacts/v2/dist
bun run v2:dev                         # the window from source, hot reload, on your own Med data (port 6442)
bun run v2:serve                       # the window on the demo world, to look at by hand (port 6440)
bun run v2:check                       # 147 browser checks of the window on the demo world
bun run v2:shots --out <dir>           # every view, both themes, on the demo world
bun run v2:shots --compare <a> <b>     # pixel differences between two runs
```

`v2:build` does not touch `dist`, which the everyday Med service serves.
