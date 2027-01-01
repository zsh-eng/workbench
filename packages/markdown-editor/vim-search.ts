import { RegExpCursor, SearchQuery, setSearchQuery } from "@codemirror/search";
import { RangeSetBuilder, StateEffect, type Extension } from "@codemirror/state";
import { Decoration, EditorView, ViewPlugin, WidgetType, type ViewUpdate } from "@codemirror/view";
import { Vim, CodeMirror, getCM, type Pos } from "@replit/codemirror-vim";

// Replit owns the pattern parser, search motion (counts, wrapping and
// direction), registers and command history. Previewing never moves the
// actual selection: a pending operator like d/ must keep its original range.
Vim.defineOption("incsearch", true, "boolean", ["is"]);
Vim.defineOption("ignorecase", true, "boolean", ["ic"]);
Vim.defineOption("smartcase", true, "boolean", ["scs"]);

type Draft = { query: RegExp; from: number; to: number };
export const vimSearchPreview = StateEffect.define<Draft | undefined>();
const normal = Decoration.mark({ class: "cm-searchMatch cm-vimMatch" });
const active = Decoration.mark({ class: "cm-searchMatch cm-vimMatch cm-vimCurrent" });

const point = Decoration.widget({
  widget: new (class extends WidgetType {
    toDOM() {
      const marker = document.createElement("span");
      marker.className = "cm-vimPoint";
      marker.setAttribute("aria-hidden", "true");
      return marker;
    }
  })(),
  side: 1,
});
function matches(view: EditorView, { query, from, to }: Draft) {
  const marks = new RangeSetBuilder<Decoration>();
  const doc = view.state.doc;
  // A keystroke scans only the visible lines for peer highlights. The
  // search motion above has already found the one that Enter will accept.
  let end = -1;
  let drawn = false;
  function drawCurrent() {
    if (drawn) return;
    // The Vim motion starts at the insertion point. A peer scan from the
    // beginning of the line can skip this exact hit (e.g. aa in aaaaa).
    marks.add(from, to, from === to ? point : active);
    drawn = true;
  }
  for (const range of view.visibleRanges) {
    const lo = Math.max(end, doc.lineAt(range.from).from);
    const hi = doc.lineAt(range.to).to;
    if (lo >= hi) continue;
    const cursor = new RegExpCursor(doc, query.source, { ignoreCase: query.ignoreCase }, lo, hi);
    while (!cursor.next().done) {
      const hit = cursor.value;
      if (hit.from >= from) drawCurrent();
      if (hit.from < hit.to && (hit.to <= from || hit.from >= to))
        marks.add(hit.from, hit.to, normal);
    }
    end = hi;
  }
  drawCurrent();
  return marks.finish();
}

const theme = EditorView.theme({
  // Never fade the whole word again when one more character arrives.
  "&.cm-editor .cm-content .cm-vimMatch": {
    backgroundColor: "var(--editor-match, color-mix(in srgb, #e7b53f 29%, transparent))",
    borderRadius: "2px",
    outline: "none",
    boxShadow: "none",
    transition: "none",
  },
  "&.cm-editor .cm-content .cm-vimCurrent": {
    backgroundColor: "var(--editor-current-match, color-mix(in srgb,#f0b22b 63%, transparent))",
  },
  ".cm-vimPoint": {
    boxShadow: "0 0 0 1.5px var(--editor-current-match,#dc9220)",
    display: "inline",
    color: "transparent",
  },
  ".cm-vim-query": {
    display: "flex",
    alignItems: "center",
    minWidth: "0",
    lineHeight: "24px",
    gap: "6px",
    fontSize: "13px",
  },
  ".cm-vim-query > span:first-child": { alignItems: "center", gap: "4px", minWidth: "0" },
  "&.cm-editor .cm-vim-query input[type=text]": {
    font: "inherit",
    minWidth: "0",
    color: "inherit",
    outline: "none",
    boxShadow: "none",
    background: "transparent",
    border: "none",
    padding: "0",
    margin: "0",
    borderRadius: "0",
  },
  ".cm-vim-query > span:last-child": { display: "none" },
  ".cm-vim-query [role=status]": {
    color: "var(--muted,currentColor)",
    fontSize: "12px",
    fontFamily: "var(--sans,system-ui)",
    whiteSpace: "nowrap",
  },
  "@media (forced-colors: active)": {
    "&.cm-editor .cm-content .cm-vimMatch": { outline: "1px solid Highlight" },
    "&.cm-editor .cm-content .cm-vimCurrent": {
      backgroundColor: "Highlight",
      color: "HighlightText",
    },
  },
});

const prompts = new WeakMap<EditorView, { cancel: () => void; rebase: () => void }>();
export const vimSearch: Extension = ViewPlugin.fromClass(
  class {
    decorations = Decoration.none;
    private current?: Draft;
    update(update: ViewUpdate) {
      let redraw = update.viewportChanged;
      // A second pane or a sync update may change the motion under the
      // operator. Cancel just the operator. Closing the focused prompt
      // would reinterpret the next letters of a search as Normal keys.
      if (update.docChanged) {
        const prompt = prompts.get(update.view);
        if (prompt) queueMicrotask(prompt.rebase);
      }
      if (update.docChanged && this.current) {
        this.current = undefined;
        redraw = true;
      }
      for (const transaction of update.transactions) {
        for (const effect of transaction.effects) {
          // The adapter clears its decorations on a separate Cmd-F query.
          // Invalidate its cached overlay too, so n/N can put it back.
          if (effect.is(setSearchQuery) && !("forVim" in effect.value && effect.value.forVim)) {
            getCM(update.view)?.state.vim?.searchState_?.setOverlay(null);
          }
          if (effect.is(vimSearchPreview)) {
            this.current = effect.value;
            redraw = true;
          }
        }
      }
      if (redraw)
        this.decorations = this.current ? matches(update.view, this.current) : Decoration.none;
    }
  },
  { decorations: (p) => p.decorations, provide: () => theme },
);

type KeyHandler = (event: KeyboardEvent, text: string, close: (value?: string) => void) => void;
type Prompt = {
  prefix: string;
  onClose: (value: string) => void;
  onDismiss: () => void;
  onDocumentChange: () => void;
  onInput?: (event: Event, text: string) => void;
  onKeyUp: KeyHandler;
  onKeyDown: KeyHandler;
};

// Use the same dialect as the CM6 search cursor for the preview, operator
// and repeat. In particular a bare { is searchable while \q is incomplete.
// \c and \C override smartcase. An escaped backslash stays literal.
function compile(pattern: string, insensitive: boolean) {
  const source = pattern.replace(/\\(?:[pPu]\{[^}]*\}|.)|{\d+(?:,\d*)?}|[{}]/g, (part) => {
    if (part === "\\c" || part === "\\C") {
      insensitive = part === "\\c";
      return "";
    }
    return part === "{" || part === "}" ? "\\" + part : part;
  });
  if (!source) throw new SyntaxError("Empty pattern");
  return new RegExp(source, insensitive ? "imu" : "mu");
}

// Replit keeps the current query as a RegExp. Preserve the host's actual
// SearchQuery alongside it. Literal normalization and language-specific
// word boundaries cannot be represented by adding \b to a JS expression.
const hostQueries = new WeakMap<RegExp, SearchQuery>();

type Hit = { from: number; to: number; match?: string[] };

// Provide CM5's bidirectional cursor over the same ordered hits as the bar.
// Vim still performs the wrap, count, jump, selection and operator itself.
function searchCursor(
  cm: CodeMirror,
  query: SearchQuery,
  pos: Pos,
): ReturnType<CodeMirror["getSearchCursor"]> {
  // Replit wraps backward with new Pos(lastLine) and no column.
  const start = pos.ch == null ? cm.cm6.state.doc.length + 1 : cm.indexFromPos(pos);
  let hit: Hit | undefined;
  let empty = false;
  let forward: Iterator<Hit> | undefined;
  let previousBack: boolean | undefined;
  function match() {
    return hit ? (hit.match ?? [cm.cm6.state.sliceDoc(hit.from, hit.to)]) : null;
  }
  function find(back = false) {
    const state = cm.cm6.state;
    // gn/gN probe in the opposite direction, then reverse the same cursor.
    // Ordinary N can land on the start of a containing match. On reversal
    // gn must still include that match, even if it was the first in the file.
    const reversed = previousBack !== undefined && back !== previousBack;
    previousBack = back;
    if (reversed && !back && hit && hit.from < start && start < hit.to) return match();
    // gN probing past the final hit must be able to select it at its start.
    const limit = hit
      ? back
        ? hit.from
        : hit.to + Number(empty)
      : start + Number(reversed && back);
    hit = undefined;
    const cursor = back ? query.getCursor(state) : (forward ?? query.getCursor(state));
    forward = back ? undefined : cursor;
    for (let next = cursor.next(); !next.done; next = cursor.next()) {
      if (back) {
        if (next.value.from >= limit) break;
        hit = next.value;
      } else if (next.value.from >= limit) {
        hit = next.value;
        break;
      }
    }
    if (!hit) forward = undefined;
    // A substitute can remove a match completely. Advance an extra unit
    // only if the original hit was zero-width.
    empty = !!hit && hit.from === hit.to;
    return match();
  }
  return {
    find,
    findNext: () => find(),
    findPrevious: () => find(true),
    from: () => hit && cm.posFromIndex(hit.from),
    to: () => hit && cm.posFromIndex(hit.to),
    get match() {
      return match();
    },
    replace(text) {
      if (!hit) return;
      cm.replaceRange(text, cm.posFromIndex(hit.from), cm.posFromIndex(hit.to));
      hit.to = hit.from + cm.cm6.state.toText(text).length;
      forward = undefined;
    },
  };
}

export function cancelVimSearch(view: EditorView) {
  prompts.get(view)?.cancel();
}

// The regular adapter closes via a blur timer and refocuses the old pane.
// Keep the standard Vim panel and command/history handlers, owning just
// this prompt's lifecycle so a pending d/ cannot follow focus across panes.
export function watchSearch(cm: CodeMirror) {
  const view = cm.cm6;
  const { getSearchCursor, addOverlay } = cm;
  cm.getSearchCursor = function (pattern, pos) {
    const query = hostQueries.get(pattern);
    if (query) return searchCursor(cm, query, pos);
    // The adapter's legacy brace escaping breaks valid \p{L} and \u{...}.
    if (/\\[pPu]\{/.test(pattern.source))
      return searchCursor(
        cm,
        new SearchQuery({
          search: pattern.source,
          regexp: true,
          caseSensitive: !pattern.ignoreCase,
        }),
        pos,
      );
    return getSearchCursor.call(this, pattern, pos);
  };
  cm.addOverlay = function (overlay) {
    const query = hostQueries.get(overlay.query);
    if (!query) return addOverlay.call(this, overlay);
    // Match Replit's overlay lifecycle without changing the bar's options.
    this.cm6Query = Object.assign(new SearchQuery(query), { forVim: true });
    view.dispatch({ effects: setSearchQuery.of(this.cm6Query) });
    return this.cm6Query;
  };
  let origin: ReturnType<typeof view.scrollSnapshot> | undefined;
  let status: HTMLElement | undefined;
  let stopped = false;
  const show = (text?: string, query?: RegExp, hit?: [Pos, Pos]) => {
    if (stopped) return;
    const current =
      query && hit
        ? { query, from: cm.indexFromPos(hit[0]), to: cm.indexFromPos(hit[1]) }
        : undefined;
    const message = text && !current ? (query ? "No match" : "Incomplete pattern") : "";
    if (status && status.textContent !== message) status.textContent = message;
    const effect = vimSearchPreview.of(current);
    const target = current
      ? EditorView.scrollIntoView(current.from, { y: "nearest", yMargin: 36 })
      : origin;
    view.dispatch({ effects: target ? [effect, target] : effect });
  };
  const open = (box: HTMLElement, opts: Prompt) => {
    prompts.get(view)?.cancel();
    cm.state.currentNotificationClose?.();
    const input = box.querySelector("input")!;
    const mark = opts.prefix;
    let doc = view.state.doc;
    const scope = new AbortController();
    const { signal } = scope;
    origin = view.scrollSnapshot();
    status = undefined;
    box.classList.add("cm-vim-query");
    input.setAttribute("aria-label", mark === "/" ? "Search forward" : "Search backward");
    input.autocomplete = "off";
    status = document.createElement("span");
    status.setAttribute("role", "status");
    box.insertBefore(status, box.lastElementChild);

    const dialog = document.createElement("div");
    dialog.style.flex = "1";
    dialog.append(box);
    cm.state.dialog = dialog;
    CodeMirror.signal(cm, "dialog");

    function end(reason: "accept" | "escape" | "blur") {
      if (signal.aborted) return;
      scope.abort();
      prompts.delete(view);
      if (stopped || !cm.state.vim) return;
      const focused = document.activeElement === input;
      if (cm.state.dialog === dialog) {
        cm.state.dialog = null;
        CodeMirror.signal(cm, "dialog");
      }
      if (reason === "blur") opts.onDismiss();
      const clear = vimSearchPreview.of(undefined);
      // A pending scrollIntoView survives an ordinary scrollTop assignment.
      // Replace that queued target too, even if Escape arrived before layout.
      view.dispatch({
        effects: reason !== "accept" && origin && view.state.doc === doc ? [clear, origin] : clear,
      });
      if (reason === "accept") opts.onClose(input.value);
      if (reason !== "blur" || focused) cm.focus();
      status = origin = undefined;
    }
    const cancel = () => end("blur");
    const close = (text?: string) => {
      if (text === undefined) end("escape");
      else input.value = text;
    };
    const rebase = () => {
      if (signal.aborted || stopped || !cm.state.vim || view.state.doc === doc) return;
      doc = view.state.doc;
      origin = view.scrollSnapshot();
      opts.onDocumentChange();
    };
    prompts.set(view, { cancel, rebase });
    input.addEventListener("blur", cancel, { signal });
    input.addEventListener("input", (e) => opts.onInput?.(e, input.value), { signal });
    input.addEventListener("compositionend", (e) => opts.onInput?.(e, input.value), { signal });
    input.addEventListener(
      "keyup",
      (e) => {
        if (!e.isComposing) opts.onKeyUp(e, input.value, close);
      },
      { signal },
    );
    input.addEventListener(
      "keydown",
      (e) => {
        if (e.isComposing || e.keyCode === 229) return;
        rebase();
        opts.onKeyDown(e, input.value, close);
        if (!signal.aborted && e.key === "Enter") {
          CodeMirror.e_stop(e);
          end("accept");
        }
      },
      { signal },
    );
    input.focus({ preventScroll: true });
  };
  const api = { show, compile, open };
  const state: typeof cm.state & { searchPreview?: typeof api } = cm.state;
  state.searchPreview = api;
  return () => {
    stopped = true;
    prompts.get(view)?.cancel();
    cm.getSearchCursor = getSearchCursor;
    cm.addOverlay = addOverlay;
    delete state.searchPreview;
  };
}

// Host find bars can have their own presentation and query options. Commit
// the accepted pattern once so n, N, dn and cN run the same Vim motion.
export function rememberVimSearch(view: EditorView, query: SearchQuery, backwards = false) {
  const cm = getCM(view);
  if (!cm?.state.vim || !query.valid) return;
  // The global flag distinguishes a host query from a subsequent native
  // search with identical source. Replit compares both source and flags.
  const source = query.regexp ? query.search : query.search.replace(/[.*+?^$}{()|[\]\\]/g, "\\$&");
  const pattern = new RegExp(source, query.caseSensitive ? "gmu" : "gimu");
  hostQueries.set(pattern, query);
  const global = Vim.getVimGlobalState_();
  global.query = pattern;
  global.isReversed = backwards;
  global.registerController.getRegister("/").setText(pattern.source);
  global.searchHistoryController.pushInput(pattern.source);
  global.searchHistoryController.reset();
}
