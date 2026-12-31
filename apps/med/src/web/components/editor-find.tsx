import {
  closeSearchPanel,
  getSearchQuery,
  openSearchPanel,
  search,
  SearchQuery,
  setSearchQuery,
} from "@codemirror/search";
import { EditorView, keymap } from "@codemirror/view";
import { cancelVimSearch, getCM, rememberVimSearch, Vim } from "@workbench/markdown-editor";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { FindBar, type FindCount, type FindOptions } from "./FindBar";

// Find in a file: ⌘F, and Vim's / and ?, open the find bar that the diff
// has (FindBar). It is CodeMirror's own search panel, drawn by FindBar, so
// CodeMirror keeps the query, finds, and highlights; Vim's n and N go on from
// the bar's query, and * and # find the word under the cursor.

/** How the bar last opened, by ⌘F or by Vim's / or ?, and where the cursor was. */
interface Opened {
  mark?: "/" | "?";
  origin: number;
  scroll?: ReturnType<typeof EditorView.prototype.scrollSnapshot>;
  doc?: EditorView["state"]["doc"];
  autoCase?: boolean;
  previous?: SearchQuery;
}

const openedBy = new WeakMap<EditorView, Opened>();
const openedOf = (view: EditorView) => {
  let opened = openedBy.get(view);
  if (!opened) openedBy.set(view, (opened = { origin: view.state.selection.main.head }));
  return opened;
};

/** Where the matches are: the one at the cursor, of how many. */
function countOf(view: EditorView): FindCount | null {
  const query = getSearchQuery(view.state);
  if (!query.search) return null;
  if (!query.valid) return { error: "Not a valid pattern" };
  const { from, to } = view.state.selection.main;
  let total = 0;
  let current = 0;
  const cursor = query.getCursor(view.state);
  for (let next = cursor.next(); !next.done && total < 1000; next = cursor.next()) {
    total++;
    // The cursor on a match's start, as Vim leaves it, or the match selected.
    if (next.value.from === from && (next.value.to === to || from === to)) current = total;
  }
  return { current, total };
}

/**
 * Moves the cursor to the start of the next match, or the previous one, and
 * wraps around. A cursor, not a selection: a selection would put Vim in
 * Visual mode, where n and N are Vim's own.
 */
export function jump(view: EditorView, back: boolean, from = view.state.selection.main.head) {
  const query = getSearchQuery(view.state);
  if (!query.search || !query.valid) return;
  let first: number | undefined, last: number | undefined, target: number | undefined;
  const cursor = query.getCursor(view.state);
  // The bar caps its count for very frequent matches. Motions must be
  // able to reach every occurrence, including those beyond the counter.
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    const start = next.value.from;
    first ??= start;
    last = start;
    if (back) {
      if (start < from) target = start;
      else if (target !== undefined) break;
    } else if (start > from) {
      target = start;
      break;
    }
  }
  target ??= back ? last : first;
  if (target !== undefined)
    view.dispatch({
      selection: { anchor: target },
      effects: EditorView.scrollIntoView(target, { y: "center" }),
    });
}

/** The bar as CodeMirror's search panel. */
function findPanel(view: EditorView) {
  const dom = document.createElement("div");
  dom.className = "med-find-panel";
  const root = createRoot(dom);
  const opened = openedOf(view);
  // Cmd-F may start with a selection and return to the editor by click.
  // In either case there need not have been an input or submit event.
  dom.addEventListener("focusout", (event) => {
    if (!opened.mark && event.relatedTarget === view.contentDOM)
      rememberVimSearch(view, getSearchQuery(view.state));
  });
  const render = () => {
    const query = getSearchQuery(view.state);
    const set = (change: Partial<FindOptions> & { search?: string }) => {
      const query = getSearchQuery(view.state);
      const text = change.search ?? query.search;
      const local = getCM(view)?.state.vim?.options;
      const option = (name: "ignorecase" | "smartcase" | "incsearch") =>
        Boolean(local?.[name]?.value ?? Vim.getOption(name));
      const sensitive = opened.autoCase
        ? !option("ignorecase") || (option("smartcase") && text !== text.toLowerCase())
        : query.caseSensitive;
      const next = new SearchQuery({
        search: text,
        literal: true,
        caseSensitive: !!sensitive,
        wholeWord: query.wholeWord,
        regexp: query.regexp,
        ...change,
      });
      view.dispatch({ effects: setSearchQuery.of(next) });
      if (!opened.mark || option("incsearch"))
        jump(view, back, opened.mark ? opened.origin : opened.origin - 1);
    };
    const back = opened.mark === "?";
    const close = () => {
      closeSearchPanel(view);
      view.focus();
    };
    root.render(
      <FindBar
        query={query.search}
        // As you type, the cursor goes to the first match from where the
        // search started, as Vim's incsearch does.
        onQuery={(search) => set({ search })}
        options={{
          caseSensitive: query.caseSensitive,
          wholeWord: query.wholeWord,
          regexp: query.regexp,
        }}
        onOptions={(options) => {
          if (options.caseSensitive !== query.caseSensitive) opened.autoCase = false;
          set(options);
        }}
        count={countOf(view)}
        onNext={() => jump(view, back)}
        onPrevious={() => jump(view, !back)}
        // In Vim, Enter goes to the match and back to the file.
        onSubmit={
          opened.mark
            ? () => {
                const next = getSearchQuery(view.state);
                if (!next.valid) return;
                jump(view, back, opened.origin);
                rememberVimSearch(view, next, back);
                close();
              }
            : undefined
        }
        onClose={() => {
          // Vim's Escape leaves the cursor where the search started.
          if (opened.mark) {
            const scroll = opened.doc === view.state.doc ? opened.scroll : undefined;
            view.dispatch({
              selection: { anchor: Math.min(opened.origin, view.state.doc.length) },
              effects: [
                ...(opened.previous ? [setSearchQuery.of(opened.previous)] : []),
                ...(scroll ? [scroll] : []),
              ],
            });
          } else rememberVimSearch(view, getSearchQuery(view.state));
          close();
        }}
        placeholder="Find in file"
        mark={opened.mark}
      />,
    );
  };
  return {
    dom,
    top: true,
    // CodeMirror focuses the field as the panel mounts, so the bar renders
    // at once; the query shows selected, to type over.
    mount: () => {
      flushSync(render);
      dom.querySelector("input")?.select();
    },
    update: render,
    destroy: () => setTimeout(() => root.unmount()),
  };
}

/** Opens the bar: by ⌘F, or by Vim's / or ? with an empty query, as Vim's prompt starts. */
export function openFind(view: EditorView, mark?: "/" | "?") {
  // Closing d/ on blur from inside CM's panel mount would dispatch recursively.
  cancelVimSearch(view);
  const opened = openedOf(view);
  opened.mark = mark;
  const cm = getCM(view);
  if (cm?.state.vim?.inputState.operator) Vim.handleKey(cm, "<Esc>", "user");
  opened.origin = view.state.selection.main.head;
  opened.doc = view.state.doc;
  opened.scroll = view.scrollSnapshot();
  opened.previous = getSearchQuery(view.state);
  opened.autoCase = !!mark;
  closeSearchPanel(view);
  if (mark) {
    const query = getSearchQuery(view.state);
    view.dispatch({
      effects: setSearchQuery.of(
        new SearchQuery({
          search: "",
          caseSensitive: false,
          wholeWord: query.wholeWord,
          regexp: query.regexp,
        }),
      ),
    });
  }
  openSearchPanel(view);
}

// Keep the bar's keyboard workflow for ordinary searches. Replit handles
// operators and every repeat, so they all see the same committed pattern.
let mapped = false;
function mapVim() {
  if (mapped) return;
  mapped = true;
  Vim.defineAction("medFindForward", (cm) => openFind(cm.cm6, "/"));
  Vim.defineAction("medFindBack", (cm) => openFind(cm.cm6, "?"));
  Vim.mapCommand("/", "action", "medFindForward", {}, { context: "normal" });
  Vim.mapCommand("?", "action", "medFindBack", {}, { context: "normal" });
}

/** The find bar for an editor: CodeMirror's search with FindBar as its panel,
 * ⌘F to open it, and Vim's search keys. Put it before the search keymap. */
export function findInFile() {
  mapVim();
  return [
    search({ top: true, createPanel: findPanel }),
    keymap.of([{ key: "Mod-f", run: (view) => (openFind(view), true) }]),
  ];
}

/** The editor theme's part for the bar: it floats at the top right, over the
 * code, as in the diff. */
export const findPanelTheme = {
  ".cm-panels": { backgroundColor: "transparent", border: "none" },
  ".cm-panels-top": { borderBottom: "none", height: 0, overflow: "visible" },
};
