# Workbench Markdown editor

The editor used in Damai, Papers and Med is a set of CodeMirror 6 extensions.
Bring your own document, persistence, syntax theme and application commands.
The editor owns cursor motion, operator feedback, grapheme boundaries, Vim
search and the optional Markdown display helpers.

```ts
import { EditorView } from "@codemirror/view";
import { history } from "@codemirror/commands";
import { search } from "@codemirror/search";
import { editorSelection, vimEditing, watchVim } from "@workbench/markdown-editor";
import { markdownLanguage } from "@workbench/markdown-editor/language";

const view = new EditorView({
  parent: document.body,
  doc: "# First note\n\nA quiet place to write.",
  extensions: [markdownLanguage, history(), search(), vimEditing(), editorSelection],
});
const stop = watchVim(view, (mode) => {
  view.dom.dataset.mode = mode;
});

function closeEditor() {
  stop?.();
  view.destroy();
}
```

Use `watchVim` after mounting the view and after enabling the Vim keymap.
Detach the previous watcher before reconfiguring or destroying the view.
Pass `{ groupChanges: false }` to `vimEditing` if the host already groups
an entire insert session for undo. A touchscreen editor can omit both the
Vim keymap and `editorSelection` to use the system caret and selection handles.

## Styling

Set `--editor-caret`, `--editor-on-caret`, `--editor-selection`, `--editor-yank`,
`--editor-match` and `--editor-current-match` on the editor or a parent.
The caret moves with a short ease-out, snaps on scroll and respects reduced
motion. The `/selection` helpers keep externally supplied ranges on character
boundaries. The `/syntax` helpers decorate visible Markdown without replacing
the document.

For rendered tables, import `@workbench/markdown-editor/tables.css`. Call
`fitTable(table, wrapper)` from `@workbench/markdown-editor/tables` once
after constructing a table in a `.md-table-scroll` wrapper. The wrapper
adapts to the available width using container units. A live pipe table
can use `tableEditOffset(source, event.target)` for an Element inside it.
Add the returned UTF-16 offset to the widget's current position, obtained
from CodeMirror on click. Missing cells open the corresponding source row.
The [reader](../markdown-reader/README.md) supplies the preview content.

## Applying a whole-note edit

The `@workbench/markdown-editor/reconcile` entry point has no editor or
browser dependencies. Damai and Papers use it when a script supplies a
new string without a list of changes. Pass a disposable Loro text and
its exact current value. Commit only after the result matches the
requested value, and discard the draft if comparison fails. Both
offsets and lengths use UTF-16. Repeated passages can have several
equivalent matches. When an editor already knows which ranges changed,
use those ranges instead.

## Private distribution

From the Workbench root run `bun run heavy bun run --cwd packages/markdown-editor archive`.
The installable ESM archive is written under `packages/markdown-editor/dist`.
Install the archive and the matching CodeMirror and Lezer peers in the host.
The monorepo uses the source entry points for local development. The ESM
distribution bundles the patched Replit Vim adapter and parser and includes
their license notices. It leaves CodeMirror external so extensions and their
host share the same state and view instances.
