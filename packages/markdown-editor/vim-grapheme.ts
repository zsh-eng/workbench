import {
  EditorSelection,
  EditorState,
  findClusterBreak,
  StateEffect,
  StateField,
  Transaction,
} from "@codemirror/state";
import { Vim, type CodeMirror, type InputStateInterface, type Pos } from "@replit/codemirror-vim";

function advance(text: string, ch: number, repeat: number, forward = true) {
  let count = 0;
  while (count < repeat && (forward ? ch < text.length : ch > 0)) {
    ch = findClusterBreak(text, ch, forward);
    count++;
  }
  return { ch, count };
}

// The 6.4 Vim adapter counts UTF-16 units. Use the same boundaries as
// CodeMirror's arrow keys and our caret. Keep Vim's own operators, counts,
// registers, repeat, and undo. x and X both use this motion.
Vim.defineMotion("moveByCharacters", (cm, { line, ch }, { forward = true, repeat }) => {
  if (!forward && ch <= 0) return;
  return { line, ch: advance(cm.getLine(line), ch, repeat, forward).ch };
});

// Replit Vim 6.4 reuses the original input object for dot. A visual edit's
// character count survives both cursor moves and repeats on shorter lines.
const visualWidths = new WeakMap<InputStateInterface, number>();

// r is a separate Vim action. Keep line endings, a single newline for
// r<Enter>, and blockwise tab expansion, counting visible characters.
Vim.defineAction("replace", (cm, { selectedCharacter: key, repeat, keepCursor }, vim) => {
  if (!key || cm.getOption("readOnly")) return;
  if (vim.visualMode) {
    if (key === "\n") {
      cm.execCommand("newlineAndIndent");
      Vim.exitVisualMode(cm, false);
      return;
    }
    const { lastEditInputState: edit, lastEditActionCommand: action } = vim;
    const { anchor, head } = cm.listSelections()[0];
    const start = cm.indexFromPos(anchor) < cm.indexFromPos(head) ? anchor : head;
    const replaceLine = (line: string) => {
      if (vim.visualBlock) line = line.replaceAll("\t", " ".repeat(cm.getOption("tabSize")));
      const { count } = advance(line, 0, line.length);
      if (
        edit &&
        action &&
        !vim.visualBlock &&
        !vim.visualLine &&
        anchor.line === head.line &&
        !Vim.getVimGlobalState_().macroModeState.isPlaying
      ) {
        // Only dot reuses this input and action. A macro can run a plain
        // r while Vim still remembers this visual edit as the last change.
        edit.prefixRepeat = String(count).split("");
        vim.lastEditActionCommand = {
          ...action,
          actionArgs: { ...action.actionArgs, keepCursor: true },
        };
      }
      return key.repeat(count);
    };
    // getSelections returns the host's line endings, including CRLF.
    cm.replaceSelections(cm.getSelections().map((text) => text.replace(/[^\r\n]+/g, replaceLine)));
    cm.setCursor(start);
    Vim.exitVisualMode(cm, false);
    return;
  }
  const from = cm.getCursor();
  const { ch, count } = advance(cm.getLine(from.line), from.ch, repeat);
  if (!count) return;
  cm.replaceRange(key === "\n" ? "" : key.repeat(count), from, { line: from.line, ch });
  if (key === "\n") cm.execCommand("newlineAndIndent");
  else cm.setCursor(from.line, keepCursor ? from.ch : from.ch + (count - 1) * key.length);
});

// A Vim change deletes immediately, but the user can pause before typing.
// Only the first local insertion at that same caret continues the deletion.
// Any intervening edit (including an import), selection or mode switch ends it.
const changeCaret = StateEffect.define<number>();
export const vimChangeHistory = StateField.define<number | undefined>({
  create: () => undefined,
  update(at, tr) {
    for (const effect of tr.effects) if (effect.is(changeCaret)) return effect.value;
    return tr.docChanged || tr.selection || tr.reconfigured ? undefined : at;
  },
  provide: (field) =>
    EditorState.transactionFilter.of((tr) => {
      const at = tr.startState.field(field);
      if (at === undefined || !tr.docChanged) return tr;
      const input = tr.annotation(Transaction.userEvent);
      if (
        (input !== "input.type" && input !== "input.type.compose.start") ||
        tr.annotation(Transaction.addToHistory) === false ||
        tr.annotation(Transaction.remote)
      )
        return tr;
      let insertion = true;
      tr.changes.iterChangedRanges((from, to) => {
        if (from !== at || to !== at) insertion = false;
      });
      // Like Replit's own multi-part edits, continue the history event
      // without changing the editor's ordinary 500 ms typing interval.
      return insertion ? [{ userEvent: "input.type.compose" }, tr] : tr;
    }),
});

export function watchGraphemes(cm: CodeMirror) {
  const { setCursor, setSelections, replaceRange, overWriteSelection } = cm;
  const same = (a: Pos, b: Pos) => a.line === b.line && a.ch === b.ch;
  function edge(pos: Pos, right = false) {
    if (pos.ch <= 0) return pos;
    const line = cm.getLine(pos.line);
    if (pos.ch >= line.length) return pos;
    const start = findClusterBreak(line, pos.ch + 1, false);
    return pos.ch === start
      ? pos
      : { line: pos.line, ch: right ? findClusterBreak(line, start) : start };
  }

  // A change command deletes, places its insert caret, then types. The
  // internal caret placement must not split a single change into two undos.
  function placeForChange(pos: Pos) {
    if (!cm.curOp?.isVimOp || !cm.curOp.lastChange || !cm.state.vim?.insertMode) return false;
    const at = cm.indexFromPos(pos);
    const change =
      cm.state.vim.lastEditInputState?.operator === "change" && cm.curOp.$changeStart === at;
    cm.cm6.dispatch({
      selection: EditorSelection.create([EditorSelection.cursor(at, 1)]),
      effects: change ? changeCaret.of(at) : undefined,
      annotations: Transaction.addToHistory.of(false),
    });
    return true;
  }

  // CodeMirror has already placed the caret after the pasted text when
  // Vim's native paste handler advances one extra unit to start insert mode.
  const input = cm.getInputField();
  let paste: Event | undefined;
  const beginPaste = (event: Event) => {
    paste = event;
  };
  const endPaste = () => {
    paste = undefined;
  };
  input.addEventListener("paste", beginPaste, true);
  input.addEventListener("paste", endPaste);

  // The adapter signals a completed key sequence just before evaluating
  // its operator. Dot adds the saved UTF-16 distance to the new cursor.
  // Translate the original width here, before Vim creates either range.
  const prepareRepeat = () => {
    const edit = cm.state.vim?.lastEditInputState;
    const saved = edit?.operatorArgs?.lastSel;
    if (!edit || !saved || !Vim.getVimGlobalState_().macroModeState.isPlaying) return;
    const width = visualWidths.get(edit);
    if (!width) return;
    const anchor = cm.getCursor("anchor");
    const { ch } = advance(cm.getLine(anchor.line), anchor.ch, width - 1);
    saved.anchor = anchor;
    saved.head = { line: anchor.line, ch };
  };
  cm.on("vim-command-done", prepareRepeat);

  // Escape after inserting an emoji, $ and vertical motion can land
  // inside the last glyph. Vim stores the *start* of the active block.
  cm.setCursor = function (line: number | Pos, ch: number = 0) {
    if (paste?.eventPhase === Event.AT_TARGET && !this.curOp && !this.state.vim?.insertMode) return;
    const at = edge(typeof line === "number" ? { line, ch } : line);
    if (!placeForChange(at)) setCursor.call(this, at);
  };
  cm.setSelections = function (ranges, primary) {
    const vim = this.state.vim;
    if (vim?.visualMode) {
      vim.sel.anchor = edge(vim.sel.anchor);
      vim.sel.head = edge(vim.sel.head);
    }
    // Vim passes these same ranges to its operator after setting the
    // selection. Expand both ends so copy, deletion and the register agree.
    for (const range of ranges) {
      const { anchor, head } = range;
      if (same(anchor, head)) {
        range.anchor = range.head = edge(anchor, vim?.insertMode);
      } else {
        const backward =
          anchor.line > head.line || (anchor.line === head.line && anchor.ch > head.ch);
        range.anchor = edge(anchor, backward);
        range.head = edge(head, !backward);
      }
    }
    const first = ranges[0];
    const edit = vim?.lastEditInputState;
    const saved = edit?.operatorArgs?.lastSel;
    if (
      edit &&
      saved &&
      !saved.visualLine &&
      !saved.visualBlock &&
      saved.anchor.line === saved.head.line &&
      first.anchor.line === first.head.line &&
      !visualWidths.has(edit)
    ) {
      // Use the expanded, exclusive range. substring clips at line end and
      // orders the endpoints of a backwards selection.
      const span = cm.getLine(first.anchor.line).substring(first.anchor.ch, first.head.ch);
      visualWidths.set(edit, advance(span, 0, span.length).count);
    }
    if (ranges.length === 1 && same(first.anchor, first.head) && placeForChange(first.head)) return;
    setSelections.call(this, ranges, primary);
  };
  cm.replaceRange = function (text, from, to, source) {
    // p inserts at column + 1 and then reuses that position for the
    // cursor. Never let that split a surrogate pair on its way to storage.
    if (!to || same(from, to)) {
      from.ch = edge(from, true).ch;
      replaceRange.call(this, text, from, from, source);
    } else {
      replaceRange.call(this, text, edge(from), edge(to, true), source);
    }
  };
  // In R, Replit Vim treats every unmatched one-character key as text,
  // including Mod-z and Mod-v. Let Vim try its bindings (Ctrl-w, Ctrl-[)
  // and leave unmatched shortcuts for CodeMirror and the browser. Option
  // and AltGr (often reported as Ctrl+Alt) still produce ordinary text.
  const plugin: {
    handleKey(event: KeyboardEvent, view: CodeMirror["cm6"]): boolean | undefined;
  } = cm.state.vimPlugin;
  const handleKey = plugin.handleKey;
  plugin.handleKey = function (event, view) {
    const vim = cm.state.vim;
    const shortcut =
      event.metaKey || (event.ctrlKey && !event.altKey && !event.getModifierState("AltGraph"));
    if (!cm.state.overwrite || !vim?.insertMode || !shortcut || event.key.length !== 1)
      return handleKey.call(this, event, view);
    cm.state.overwrite = false;
    try {
      return handleKey.call(this, event, view);
    } finally {
      if (vim === cm.state.vim && vim.insertMode) cm.state.overwrite = true;
    }
  };
  // The adapter's R path selects a single UTF-16 unit and unconditionally
  // joins its change to the last composition. One ordinary input transaction
  // keeps the previous edit intact when undoing a run of replacements.
  cm.overWriteSelection = function (text) {
    const { state } = this.cm6;
    if (state.readOnly) return;
    this.cm6.dispatch(
      state.changeByRange(({ from, to }) => {
        if (from === to) {
          const line = state.doc.lineAt(from);
          to = line.from + findClusterBreak(line.text, from - line.from);
        }
        return {
          changes: { from, to, insert: text },
          range: EditorSelection.cursor(from + text.length),
        };
      }),
      { userEvent: "input.type", scrollIntoView: true },
    );
  };
  return () => {
    cm.off("vim-command-done", prepareRepeat);
    input.removeEventListener("paste", beginPaste, true);
    input.removeEventListener("paste", endPaste);
    plugin.handleKey = handleKey;
    cm.overWriteSelection = overWriteSelection;
    cm.setCursor = setCursor;
    cm.setSelections = setSelections;
    cm.replaceRange = replaceRange;
  };
}
