# Workbench Markdown reader

Use the reader to display content and the [editor](../markdown-editor/README.md)
to change it. A live editor keeps its CodeMirror document, selection and
undo history when it replaces a table with a preview. A streamed reply
does not need an editor instance. Import only the entry used by the host.

| Input                                              | Entry under `@workbench/markdown-reader` | Result                                                                                                                                                 |
| -------------------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Streamed replies, reviews and source-linked files  | `/words`                                 | `wordsTree` builds a source-aware tree for React or a worker. `isUnclosedFence` identifies the unfinished code block.                                  |
| Articles, notes and imported HTML                  | `/document`                              | `renderDocument` requires the host's sanitizer and returns a document fragment.                                                                        |
| Headings, OCR validation and link checks           | `/document`                              | `documentTokens` returns the block tokens and optionally visits nested tokens. `linksTo` checks note links outside code.                               |
| A live table or note excerpt with local navigation | `/local`                                 | `localTable` and `localExcerpt` create DOM without activating raw links, image sources or event attributes. The host supplies text and link callbacks. |

## Reading and editing

The [Words engine](../markdown-words/README.md) retains source lines for
comment placement and find. Med uses the same implementation throughout
a stream and after it completes. Cards in Spaced use the lower-level engine
directly, with raw HTML disabled.

Document and local previews share Marked. Notes keep hard breaks and TeX.
Articles use ordinary GFM. A print or import workflow can use the same
lexer without asking a browser to render the result.

Import `@workbench/markdown-reader/marks.css` for keycaps, superscripts and
subscripts. The selectors apply only to generated elements marked with
`data-md-mark`. Hosts can supply `--md-key-font`, `--md-key-ink` and
`--md-key-line`. Use the [shared table layout](../markdown-editor/tables.ts)
for numeric alignment, widths, pinned labels and click-to-source offsets.

## HTML and assets

- Treat Marked output and imported HTML as untrusted. The same sanitizer
  must run for both. [Papers](../../apps/papers/src/reader/content.ts)
  removes fetchable attributes before sanitizing and reattaches approved
  images from the library.
- [Damai](../../apps/damai/src/editor/rich/render.ts) supplies local
  reference and wiki link behavior. A preview never grants a network
  permission. A code example stays text.
- Words reconstructs a limited set of nodes from escaped markup. Med
  checks link targets and applies the pull request image policy separately.

Run `bun run --cwd packages/markdown-reader test` from the repository root.
The shared example checks the same values, emphasis, line breaks, alignment,
keyboard labels and code across all three reading paths. App browser tests
also exercise source editing, selections, scrolling and offline behavior.
