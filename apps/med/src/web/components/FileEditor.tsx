import { ToolButton, tooltip } from "./ToolButton";
import { OpenInMenu } from "./OpenInMenu";
import {
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { safeSelection } from "@workbench/markdown-editor/selection";
import { EditorState, StateEffect, StateField, Transaction } from "@codemirror/state";
import {
  EditorView,
  Decoration,
  drawSelection,
  keymap,
  lineNumbers,
  gutter,
  GutterMarker,
  highlightActiveLine,
  WidgetType,
  type DecorationSet,
} from "@codemirror/view";
import {
  defaultKeymap,
  history,
  isolateHistory,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { searchKeymap } from "@codemirror/search";
import { findInFile, findPanelTheme, openFind } from "./editor-find";
import { vim, Vim, getCM } from "@replit/codemirror-vim";
import { getFiletypeFromFileName } from "@pierre/diffs";
import { resolveSyntaxTheme, HIGHLIGHTER } from "../pierre-theme";
import { MultiFileDiff } from "@pierre/diffs/react";
import { useTheme } from "../themes";
import { codeColors } from "../code-colors";
import type { EditorDraft, EditorDrafts } from "../data/editor-drafts";
import { pressCommitKey } from "../data/commit";
import type { FileRead, FileWrite } from "../../shared/local-file";
import { HttpError } from "../data/api";
import { diffSurfaceStyle } from "./diff-surface";
import type { FullFileViewProps } from "./FullFileView";
import { isBrowseFile } from "../../shared/local-file";
import { createChangeGutter } from "../data/change-gutter";
import { createBlameGutter } from "../data/blame-gutter";
import { BlameTooltips } from "./BlameTooltips";
import { createLineBlame } from "../data/line-blame";
import { LineBlame, lineBlameCSS } from "./LineBlame";
import type { MarkdownModel } from "../markdown/model";
import SyntaxWorker from "../highlighting/editor.worker?worker";
import { fileTitle } from "./QuietChrome";
import { createPortal } from "react-dom";
import { MAX_FILE_COMMENT_LINES } from "../../shared/saved-review";
import { FileCommentBox, FileCommentThread } from "./FileComments";
import { hoverName, useSymbolHover, type SymbolHoverSource } from "./SymbolHover";
import {
  CommentSlots,
  editorComments,
  placeCommentSlots,
  selectedLines,
  type CommentSlot,
} from "./editor-comments";
import "./FileEditor.css";

class CommentCell extends GutterMarker {
  toDOM() {
    const cell = document.createElement("span");
    cell.textContent = "+";
    cell.title = "Comment on this line (gc)";
    return cell;
  }
}
const commentCell = new CommentCell();
class AttributionCell extends GutterMarker {
  constructor(readonly line: number) {
    super();
  }
  eq(other: AttributionCell) {
    return this.line === other.line;
  }
  toDOM() {
    const cell = document.createElement("span");
    cell.dataset.columnNumber = String(this.line);
    return cell;
  }
}
/** Holds the line blame's anchor. A new wrapper per position moves the anchor,
 * so CodeMirror can remove an old wrapper without removing the label. */
class LineBlameWidget extends WidgetType {
  constructor(readonly anchor: HTMLElement) {
    super();
  }
  eq(other: LineBlameWidget) {
    return this.anchor === other.anchor;
  }
  toDOM() {
    const wrapper = document.createElement("span");
    wrapper.append(this.anchor);
    return wrapper;
  }
  ignoreEvent() {
    return true;
  }
}
const setLineBlame = StateEffect.define<DecorationSet>();
const lineBlameField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(setLineBlame)) value = effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
/** A range that a link cited, such as src/a.ts:8-17: its lines stay marked
 * until the cursor leaves them or the text changes. */
const setCited = StateEffect.define<{ from: number; to: number } | null>();
const cited = StateField.define<{ from: number; to: number; marks: DecorationSet } | null>({
  create: () => null,
  update(value, transaction) {
    for (const effect of transaction.effects)
      if (effect.is(setCited)) {
        if (!effect.value) return null;
        const { doc } = transaction.state;
        const marks = [];
        for (
          let at = doc.lineAt(effect.value.from).number;
          at <= doc.lineAt(effect.value.to).number;
          at++
        )
          marks.push(Decoration.line({ class: "med-cited-line" }).range(doc.line(at).from));
        return { ...effect.value, marks: Decoration.set(marks) };
      }
    if (!value || transaction.docChanged) return null;
    const head = transaction.state.selection.main.head;
    return transaction.selection && (head < value.from || head > value.to) ? null : value;
  },
  provide: (field) =>
    EditorView.decorations.from(field, (value) => value?.marks ?? Decoration.none),
});
/** Puts the cursor at a line, in the middle of the view. A cited range, from
 * `line` to `endLine`, stays marked. */
function reveal(editor: EditorView, line: number, endLine?: number) {
  const { doc } = editor.state;
  const first = doc.line(Math.max(1, Math.min(line, doc.lines)));
  const last = doc.line(Math.max(first.number, Math.min(endLine ?? line, doc.lines)));
  editor.dispatch({
    selection: { anchor: first.from },
    effects: [
      EditorView.scrollIntoView(first.from, { y: "center" }),
      setCited.of(endLine ? { from: first.from, to: last.to } : null),
    ],
  });
}
/** The gap that `zt` and `zb` leave: four lines, or half a short view. */
function edgeGap(editor: EditorView) {
  return Math.min(
    4 * editor.defaultLineHeight,
    Math.max(0, (editor.scrollDOM.clientHeight - editor.defaultLineHeight) / 2),
  );
}
// File columns use UTF-16 offsets. A stale column can now be inside
// an accented letter, surrogate pair or joined emoji.
function positionInLine(state: EditorState, number: number, column = 1) {
  const { doc } = state;
  const line = doc.line(Math.max(1, Math.min(number, doc.lines)));
  return safeSelection(doc, Math.min(line.to, line.from + Math.max(0, column - 1))).anchor;
}

/** Puts a line at the top or the bottom of the view, with the edge gap. */
function placeLine(editor: EditorView, pos: number, y: "start" | "end") {
  // CodeMirror scrolls the caret's text box, which sits inside the line box by
  // half the leading (3 px in Paper Mono), so count from the box.
  const caret = editor.coordsAtPos(pos, y === "start" ? 1 : -1);
  const block = editor.lineBlockAt(pos);
  const top = editor.documentTop + block.top;
  const inset = caret
    ? Math.max(0, y === "start" ? caret.top - top : top + block.height - caret.bottom)
    : 0;
  editor.dispatch({
    effects: EditorView.scrollIntoView(pos, { y, yMargin: edgeGap(editor) + inset }),
  });
}
/** Like Vim's `scrolloff`: a line stays where it is, unless that is within the
 * edge gap or out of view. A symbol then keeps lines around it. */
function keepOffEdges(editor: EditorView, pos: number) {
  const scroller = editor.scrollDOM;
  const block = editor.lineBlockAt(pos);
  const top = editor.documentTop + block.top - scroller.getBoundingClientRect().top;
  const gap = edgeGap(editor);
  if (top < gap) placeLine(editor, pos, "start");
  else if (top + block.height > scroller.clientHeight - gap) placeLine(editor, pos, "end");
}
const setColors = StateEffect.define<DecorationSet>();
const colors = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, transaction) {
    value = value.map(transaction.changes);
    for (const effect of transaction.effects) if (effect.is(setColors)) value = effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
/**
 * A closed editor's state, kept in its draft for the undo history: without
 * the editor's own extensions, whose closures hold the closed view and,
 * through it, the editor's DOM. Colors and the line separator stay; the
 * next editor adds the rest again.
 */
const parked = (state: EditorState) =>
  state.update({
    effects: StateEffect.reconfigure.of([
      history(),
      colors,
      EditorState.lineSeparator.of(state.lineBreak),
    ]),
  }).state;
const actions = new WeakMap<
  object,
  {
    save: () => void;
    close: () => void;
    saveAndClose: () => void;
    definition: () => void;
    scroll: (y: "start" | "end") => void;
    comment: () => void;
    hover: () => void;
  }
>();
Vim.defineAction("medDefinition", (cm) => actions.get(cm)?.definition());
Vim.mapCommand("gd", "action", "medDefinition", {}, { context: "normal" });
for (const [keys, y] of [
  ["zt", "start"],
  ["zb", "end"],
] as const) {
  Vim.defineAction(`med-${keys}`, (cm) => actions.get(cm)?.scroll(y));
  for (const context of ["normal", "visual"] as const)
    Vim.mapCommand(keys, "action", `med-${keys}`, {}, { context });
}
// `gc` comments on the cursor's line or the lines selected. It takes the
// place of Vim's operator that comments out code, which did nothing here: the
// editor has no language's comment syntax.
Vim.defineAction("medComment", (cm) => actions.get(cm)?.comment());
// `K` shows the definition of the name under the cursor, as a hover does.
Vim.defineAction("medHover", (cm) => actions.get(cm)?.hover());
Vim.mapCommand("K", "action", "medHover", {}, { context: "normal" });
for (const context of ["normal", "visual"] as const) {
  Vim.mapCommand("gc", "action", "medComment", {}, { context });
}
// `q` goes to the Commit tab, as it does outside the editor; Vim's macros,
// which `q` records, have no use here. `@` still replays a register.
Vim.defineAction("medCommit", () => pressCommitKey());
for (const context of ["normal", "visual"] as const)
  Vim.mapCommand("q", "action", "medCommit", {}, { context });
Vim.defineEx("write", "w", (cm) => actions.get(cm)?.save());
Vim.defineEx("quit", "q", (cm) => actions.get(cm)?.close());
Vim.defineEx("wq", undefined, (cm) => actions.get(cm)?.saveAndClose());

/** What another program changed in the file since the draft started: a
 * read-only diff from the draft's first text to the file on disk. */
function DiskChanges({ path, before, after }: { path: string; before: FileRead; after: FileRead }) {
  const { active } = useTheme();
  const options = useMemo(
    () => ({
      theme: active.pierreTheme,
      preferredHighlighter: HIGHLIGHTER,
      themeType: active.appearance,
      diffStyle: "unified" as const,
      overflow: "wrap" as const,
      diffIndicators: "bars" as const,
      lineDiffType: "word-alt" as const,
      hunkSeparators: "line-info" as const,
      disableFileHeader: true,
    }),
    [active],
  );
  return (
    <div className="med-editor-conflict-diff">
      <MultiFileDiff
        oldFile={{ name: path, contents: before.text ?? "", cacheKey: `disk:${before.identity}` }}
        newFile={{ name: path, contents: after.text ?? "", cacheKey: `disk:${after.identity}` }}
        options={options}
        style={diffSurfaceStyle as never}
      />
    </div>
  );
}

export default function FileEditor({
  draft,
  drafts,
  write,
  onClose,
  previewControl,
  onDocumentChange,
  onSourcePosition,
  markdownNavigation,
  context,
}: {
  draft: EditorDraft;
  drafts: EditorDrafts;
  write: FileWrite;
  onClose(): void;
  previewControl?: ReactNode;
  onDocumentChange?(text: string): void;
  onSourcePosition?(line: number, reason: "cursor" | "scroll"): void;
  markdownNavigation?: MarkdownModel;
  context: FullFileViewProps;
}) {
  const { active } = useTheme();
  const body = useRef<HTMLDivElement>(null);
  const discardOnUnmount = useRef(false);
  const restoreFocus = useRef(true);
  const view = useRef<EditorView | null>(null);
  const jumpPulse = useRef<Animation | null>(null);
  const [mode, setMode] = useState("NORMAL");
  const [confirm, setConfirm] = useState(false);
  const [syntaxError, setSyntaxError] = useState("");
  const [clipboardError, setClipboardError] = useState("");
  const latest = useRef({ write, onClose, onDocumentChange, onSourcePosition, context });
  useLayoutEffect(() => {
    latest.current = { write, onClose, onDocumentChange, onSourcePosition, context };
  });
  // Comments on the file's lines, and the box that `gc` or the + opens, under
  // their last lines. The box stays while the draft does, and its text while
  // it scrolls out of the view.
  const comments = context.comments;
  const [box, setBox] = useState<{ path: string; line: number; endLine: number } | null>(null);
  const shownBox = comments && box?.path === draft.file.path ? box : null;
  // A box out of the view is gone; its text waits here for its return.
  const [boxText, setBoxText] = useState("");
  const [slots] = useState(() => new CommentSlots());
  const slotElements = useSyncExternalStore(slots.subscribe, slots.get);
  const threads = comments?.threads;
  const wantedSlots = useMemo<CommentSlot[]>(
    () => [
      ...(threads ?? []).map((comment) => ({
        key: comment.id,
        line: comment.endLine ?? comment.line,
      })),
      ...(shownBox ? [{ key: "box", line: shownBox.endLine }] : []),
    ],
    [threads, shownBox],
  );
  const placedSlots = useRef({ wanted: wantedSlots, writing: shownBox ?? undefined });
  useLayoutEffect(() => {
    placedSlots.current = { wanted: wantedSlots, writing: shownBox ?? undefined };
    if (view.current) placeCommentSlots(view.current, slots, wantedSlots, shownBox ?? undefined);
  }, [slots, wantedSlots, shownBox]);
  const editorLines = (line: number, endLine: number) => {
    const doc = view.current?.state.doc;
    if (!doc) return [];
    const lines = [];
    for (let at = line; at <= Math.min(endLine, doc.lines); at++) lines.push(doc.line(at).text);
    return lines;
  };
  const comment = useRef((_line: number, _endLine: number) => {});
  useLayoutEffect(() => {
    comment.current = (line, endLine) => {
      if (!latest.current.context.comments) return;
      setBoxText("");
      setBox({
        path: draft.file.path,
        line,
        endLine: Math.min(endLine, line + MAX_FILE_COMMENT_LINES - 1),
      });
    };
  });
  const refocus = () => view.current?.focus();
  // A name that the pointer rests on, or `K`, shows its definition.
  const { loadHover, onOpenDefinition, file: readFile } = context;
  const hoverSource = useMemo<SymbolHoverSource | undefined>(
    () =>
      loadHover && onOpenDefinition && readFile?.kind === "text"
        ? { key: readFile.identity, load: loadHover, open: onOpenDefinition }
        : undefined,
    [loadHover, onOpenDefinition, readFile],
  );
  const symbolHover = useSymbolHover(hoverSource);
  const hoverRef = useRef(hoverSource ? symbolHover : undefined);
  useLayoutEffect(() => {
    hoverRef.current = hoverSource ? symbolHover : undefined;
  });
  const {
    loadChanges,
    stale,
    onNavigationReady,
    onFindReady,
    onSymbolPreviewReady,
    onSelectionReaderReady,
  } = context;
  // The file as Med last read it, when it is not the text that the draft
  // started from: another program changed it.
  const disk =
    !context.loading &&
    context.file?.kind === "text" &&
    context.file.path === draft.file.path &&
    context.file.identity !== draft.file.identity
      ? context.file
      : null;
  // Another program changed the file after the draft's text was read: the
  // watch found it, or the file read again differs from the draft's, as for
  // a draft that waited while its workspace was closed. A save on its way
  // changes the file too, so its answer decides.
  const changedOnDisk = !draft.saving && (stale || !!disk);
  // An unsaved draft and a changed file: the editor shows what changed on
  // disk, and you keep one of the two versions.
  const conflict = changedOnDisk && draft.dirty ? disk : null;
  // The watch only says that the file changed; read it to show the change.
  // The read does not replace an unsaved draft.
  const readDisk = stale && draft.dirty && !draft.saving;
  useLayoutEffect(() => {
    if (readDisk) latest.current.context.onRefresh?.();
  }, [readDisk]);
  const changes = useMemo(() => createChangeGutter(), []);
  const [localBlame, setLocalBlame] = useState(false);
  const [blameNotice, setBlameNotice] = useState("");
  const blameOpen = context.blameEnabled ?? localBlame;
  const attribution = useMemo(
    () =>
      createBlameGutter(
        isBrowseFile(draft.file) ? draft.file : null,
        context.loadBlame,
        !draft.dirty && !stale,
        setBlameNotice,
      ),
    [draft.file, draft.dirty, context.loadBlame, stale],
  );
  const cells = useSyncExternalStore(attribution.subscribe, attribution.getSnapshot);
  const paintGutters = useRef(() => {});
  useLayoutEffect(() => {
    paintGutters.current = () => {
      if (!view.current) return;
      changes.update(view.current.dom, "render");
      attribution.update(view.current.dom, "render");
    };
    attribution.setVisible(blameOpen);
    paintGutters.current();
  }, [attribution, changes, blameOpen]);
  useLayoutEffect(() => () => attribution.dispose(), [attribution]);
  // A draft no longer matches the committed lines, so its line blame waits for a save.
  const lineBlameShown =
    context.lineBlame !== false &&
    !blameOpen &&
    !draft.dirty &&
    !stale &&
    !mode.startsWith("VISUAL");
  const cursorBlame = useMemo(
    () =>
      createLineBlame(
        isBrowseFile(draft.file) ? draft.file : null,
        draft.dirty || stale ? undefined : context.loadBlame,
      ),
    [draft.file, draft.dirty, context.loadBlame, stale],
  );
  useLayoutEffect(() => () => cursorBlame.dispose(), [cursorBlame]);
  const cursorLine = useRef((_line: number) => {});
  useLayoutEffect(() => {
    cursorLine.current = (line) => cursorBlame.setLine(lineBlameShown ? line : null);
    const state = view.current?.state;
    cursorBlame.setLine(
      lineBlameShown && state ? state.doc.lineAt(state.selection.main.head).number : null,
    );
  }, [cursorBlame, lineBlameShown]);
  const blamedLine = useSyncExternalStore(cursorBlame.subscribe, cursorBlame.getSnapshot);
  const [lineBlameAnchor] = useState(() => {
    const anchor = document.createElement("span");
    anchor.dataset.medLineBlame = "";
    return anchor;
  });
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor) return;
    const line =
      lineBlameShown && blamedLine && blamedLine.line <= editor.state.doc.lines
        ? editor.state.doc.line(blamedLine.line)
        : null;
    editor.dispatch({
      effects: setLineBlame.of(
        line
          ? Decoration.set(
              Decoration.widget({ widget: new LineBlameWidget(lineBlameAnchor), side: 1 }).range(
                line.to,
              ),
            )
          : Decoration.none,
      ),
    });
  }, [lineBlameShown, blamedLine, lineBlameAnchor]);
  useLayoutEffect(() => {
    changes.set(undefined);
    if (!loadChanges || draft.dirty || stale) return;
    const abort = new AbortController();
    void loadChanges(draft.file, abort.signal)
      .then((result) => {
        if (!abort.signal.aborted && result.identity === draft.file.identity) changes.set(result);
      })
      .catch(() => {});
    return () => abort.abort();
  }, [changes, loadChanges, stale, draft.file, draft.dirty]);
  useLayoutEffect(() => {
    onSelectionReaderReady?.(() => {
      const state = view.current?.state;
      return state
        ? state.selection.ranges.map(({ from, to }) => state.sliceDoc(from, to)).join("\n")
        : "";
    });
    onNavigationReady?.((key, control) => {
      const editor = view.current;
      if (!editor) return;
      editor.focus();
      Vim.handleKey(getCM(editor)!, control ? `<C-${key}>` : key, "user");
    });
    onFindReady?.(() => {
      const editor = view.current;
      if (!editor) return;
      openFind(editor);
    });
    onSymbolPreviewReady?.(() => {
      const editor = view.current!;
      const selection = editor.state.selection;
      const scroll = editor.scrollDOM.scrollTop;
      const line = editor.state.doc.lineAt(selection.main.head);
      return {
        origin: { line: line.number, column: selection.main.head - line.from + 1 },
        preview(number, column) {
          const pos = positionInLine(editor.state, number, column);
          editor.dispatch({ selection: { anchor: pos } });
          keepOffEdges(editor, pos);
        },
        finish(accept) {
          if (!accept) {
            editor.dispatch({ selection });
            editor.scrollDOM.scrollTop = scroll;
          }
        },
      };
    });
    return () => {
      onSelectionReaderReady?.(null);
      onNavigationReady?.(null);
      onFindReady?.(null);
      onSymbolPreviewReady?.(null);
    };
  }, [onNavigationReady, onFindReady, onSymbolPreviewReady, onSelectionReaderReady]);
  useLayoutEffect(
    () =>
      markdownNavigation?.subscribeNavigation((line) => {
        const editor = view.current;
        if (!editor) return;
        const target = editor.state.doc.line(
          Math.max(1, Math.min(line, editor.state.doc.lines)),
        ).from;
        editor.dispatch({
          selection: { anchor: target },
          // Centering a final line can propagate the remaining scroll to ancestors.
          effects: EditorView.scrollIntoView(target, { y: "nearest" }),
        });
        editor.focus();
        jumpPulse.current?.cancel();
        editor.requestMeasure({
          read: () => editor.dom.querySelector<HTMLElement>(".cm-activeLine"),
          write: (row) => {
            if (!row || matchMedia("(prefers-reduced-motion: reduce)").matches) return;
            jumpPulse.current = row.animate(
              [
                {
                  backgroundColor: "color-mix(in srgb, var(--edit-accent) 24%, var(--edit-bg))",
                  boxShadow: "inset 2px 0 var(--edit-accent)",
                },
                { backgroundColor: "var(--edit-hover)", boxShadow: "inset 2px 0 transparent" },
              ],
              { duration: 650, easing: "cubic-bezier(0.16, 1, 0.3, 1)" },
            );
          },
        });
        latest.current.onSourcePosition?.(line, "cursor");
      }),
    [markdownNavigation],
  );
  /** Saves the draft over the file that it started from, or with `over`,
   * over that newer read of the file. */
  const save = async (over?: FileRead) => {
    if (draft.saving || !draft.dirty || !draft.state) return;
    const text = draft.state.sliceDoc();
    drafts.update(draft, { saving: true, error: null });
    drafts.notify();
    try {
      const result = await latest.current.write(over ?? draft.file, text);
      drafts.update(draft, {
        file: result,
        savedText: text,
        dirty: draft.state.sliceDoc() !== text,
      });
    } catch (error) {
      drafts.update(draft, { error: error instanceof Error ? error.message : String(error) });
      // The file changed on disk: read it, so the editor can show the change.
      if (error instanceof HttpError && error.status === 409) latest.current.context.onRefresh?.();
    } finally {
      drafts.update(draft, { saving: false });
      drafts.notify();
    }
  };
  /** Drops the draft and edits the file as it is on disk now. */
  const useDisk = (file: FileRead) => {
    const key = latest.current.context.editor?.key;
    if (!key || draft.saving) return;
    drafts.update(draft, { dirty: false, error: null });
    drafts.open(key, file, draft.line);
  };
  const callbacks = useRef({ save, close: () => {} });
  const close = () => {
    if (draft.saving) return;
    if (draft.dirty) {
      setConfirm(true);
      return;
    }
    drafts.update(draft, { editing: false });
    drafts.notify();
    latest.current.onClose();
  };
  useLayoutEffect(() => {
    callbacks.current = { save, close };
  });
  useLayoutEffect(() => {
    if (!body.current) return;
    const worker = new SyntaxWorker();
    let sequence = 0,
      stopped = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let theme: Awaited<ReturnType<typeof resolveSyntaxTheme>> | undefined;
    const schedule = (immediate = false) => {
      clearTimeout(timer);
      const id = ++sequence;
      timer = setTimeout(
        () => {
          if (!theme || stopped || !view.current) return;
          worker.postMessage({
            id,
            text: view.current.state.doc.toString(),
            language: getFiletypeFromFileName(draft.file.path),
            theme,
          });
        },
        immediate ? 0 : 100,
      );
    };
    let cursorMotionAt = 0;
    let firstInsert = false,
      joinChange = false;
    const code = codeColors(active);
    /** Where a word is on screen, for its card. */
    const wordBounds = (from: number, to: number) => () => {
      const start = view.current?.coordsAtPos(from, 1);
      const end = view.current?.coordsAtPos(to, -1);
      return start && end
        ? new DOMRect(start.left, start.top, end.right - start.left, end.bottom - start.top)
        : undefined;
    };
    const extensions = [
      editorComments(),
      // Pointer events come before the card's own, so leaving for the card keeps it.
      EditorView.domEventHandlers({
        pointermove(event, editor) {
          const hover = hoverRef.current;
          if (!hover) return false;
          const pos = editor.posAtCoords({ x: event.clientX, y: event.clientY });
          const word = pos === null ? null : editor.state.wordAt(pos);
          const bounds = word && wordBounds(word.from, word.to)();
          const name = word && hoverName(editor.state.sliceDoc(word.from, word.to));
          if (
            !word ||
            !bounds ||
            !name ||
            event.clientX < bounds.left ||
            event.clientX > bounds.right ||
            event.clientY < bounds.top ||
            event.clientY > bounds.bottom
          )
            hover.leave();
          else hover.enter(String(word.from), name, wordBounds(word.from, word.to));
          return false;
        },
        pointerleave() {
          hoverRef.current?.leave();
          return false;
        },
      }),
      EditorState.transactionFilter.of((transaction) => {
        if (
          !transaction.docChanged ||
          !transaction.isUserEvent("input") ||
          !view.current ||
          !getCM(view.current)?.state.vim?.insertMode
        )
          return transaction;
        const separate = firstInsert && !joinChange;
        firstInsert = false;
        return {
          changes: transaction.changes,
          selection: transaction.selection,
          effects: transaction.effects,
          scrollIntoView: transaction.scrollIntoView,
          annotations: [
            Transaction.userEvent.of("input.type.compose"),
            Transaction.time.of(transaction.annotation(Transaction.time) ?? Date.now()),
            ...(separate ? [isolateHistory.of("before")] : []),
          ],
        };
      }),
      vim(),
      findInFile(),
      history(),
      colors,
      cited,
      lineBlameField,
      gutter({
        class: "med-editor-attribution",
        lineMarker: (view, line) => new AttributionCell(view.state.doc.lineAt(line.from).number),
      }),
      lineNumbers(),
      ...(latest.current.context.comments
        ? [
            gutter({
              class: "med-editor-comment-gutter",
              lineMarker: () => commentCell,
              domEventHandlers: {
                mousedown(view, block, event) {
                  event.preventDefault();
                  const line = view.state.doc.lineAt(block.from).number;
                  const selected = selectedLines(view);
                  const inSelection =
                    !view.state.selection.main.empty &&
                    line >= selected.line &&
                    line <= selected.endLine;
                  if (inSelection) comment.current(selected.line, selected.endLine);
                  else comment.current(line, line);
                  return true;
                },
              },
            }),
          ]
        : []),
      drawSelection(),
      highlightActiveLine(),
      EditorState.lineSeparator.of(draft.savedText.includes("\r\n") ? "\r\n" : "\n"),
      EditorView.contentAttributes.of({
        "aria-label": `Edit ${draft.file.path}`,
        spellcheck: "false",
      }),
      keymap.of([
        {
          key: "Mod-s",
          run: () => {
            void callbacks.current.save();
            return true;
          },
        },
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        drafts.update(draft, { state: update.state });
        update.view.requestMeasure({
          key: paintGutters,
          read: () => null,
          write: () => paintGutters.current(),
        });
        if (update.selectionSet || update.docChanged) {
          cursorMotionAt = performance.now();
          const line = update.state.doc.lineAt(update.state.selection.main.head).number;
          cursorLine.current(line);
          latest.current.onSourcePosition?.(line, "cursor");
        }
        if (update.docChanged) {
          const dirty = update.state.sliceDoc() !== draft.savedText;
          if (dirty !== draft.dirty) {
            drafts.update(draft, { dirty });
            drafts.notify();
          }
          schedule();
          latest.current.onDocumentChange?.(update.state.sliceDoc());
        }
      }),
      EditorView.theme(
        {
          "&": {
            backgroundColor: active.palette.canvas,
            color: active.palette.text,
            fontSize: "12px",
          },
          ".cm-scroller": {
            fontFamily: '"Paper Mono", "SFMono-Regular", Consolas, monospace',
            lineHeight: "20px",
            overflow: "auto",
          },
          ".cm-content": { padding: "16px 0 16px" },
          ".cm-gutters": {
            backgroundColor: active.palette.canvas,
            color: active.palette.muted,
            border: "none",
          },
          // The selection layer sits beneath text. An opaque active row would
          // hide it, so the theme's line color is made translucent.
          ".cm-activeLine": { backgroundColor: code.lineHighlight },
          // The lines that a link cited, as a diff marks selected lines.
          ".med-cited-line": {
            backgroundColor: `color-mix(in srgb, ${active.palette.accent} 11%, transparent)`,
            boxShadow: `inset 2px 0 ${active.palette.accent}`,
          },
          ".cm-activeLineGutter": { backgroundColor: "transparent", color: active.palette.text },
          ".cm-cursor, .cm-dropCursor": { borderLeftColor: active.palette.text },
          // The base theme's focused rule is this specific, as in One Dark.
          "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection":
            { backgroundColor: code.selection },
          ".cm-searchMatch": { backgroundColor: code.match },
          ".cm-searchMatch.cm-searchMatch-selected": {
            backgroundColor: code.matchCurrent,
            ...(code.matchText ? { color: code.matchText } : {}),
            textDecoration: `underline 2px ${code.matchBorder}`,
            textUnderlineOffset: "3px",
          },
          ...findPanelTheme,
          "&.cm-focused": { outline: "none" },
        },
        { dark: active.appearance === "dark" },
      ),
    ];
    const state = draft.state
      ? draft.state.update({ effects: StateEffect.reconfigure.of(extensions) }).state
      : EditorState.create({ doc: draft.text ?? draft.savedText, extensions });
    const editor = new EditorView({ state, parent: body.current });
    view.current = editor;
    editor.requestMeasure({ read: () => null, write: () => paintGutters.current() });
    cursorLine.current(editor.state.doc.lineAt(editor.state.selection.main.head).number);
    // A draft from storage has its text; from now on, the editor holds it.
    drafts.update(draft, { state: editor.state, text: undefined });
    placeCommentSlots(editor, slots, placedSlots.current.wanted, placedSlots.current.writing);
    const cm = getCM(editor)!;
    actions.set(cm, {
      hover: () => {
        const word = editor.state.wordAt(editor.state.selection.main.head);
        const name = word && hoverName(editor.state.sliceDoc(word.from, word.to));
        if (word && name) hoverRef.current?.show(name, wordBounds(word.from, word.to));
      },
      comment: () => {
        const { line, endLine } = selectedLines(editor);
        if (cm.state.vim?.visualMode)
          Vim.exitVisualMode(cm as Parameters<typeof Vim.exitVisualMode>[0]);
        comment.current(line, endLine);
      },
      scroll: (y) => {
        const line = editor.state.doc.lineAt(editor.state.selection.main.head);
        placeLine(editor, y === "start" ? line.from : line.to, y);
      },
      definition: () => {
        const word = editor.state.wordAt(editor.state.selection.main.head);
        if (word) latest.current.context.onDefinition?.(editor.state.sliceDoc(word.from, word.to));
      },
      save: () => {
        void callbacks.current.save();
      },
      close: () => callbacks.current.close(),
      saveAndClose: () => {
        void callbacks.current.save().then(() => {
          if (!draft.dirty && !draft.error) callbacks.current.close();
        });
      },
    });
    // A key that waits for more, such as g, z, or a count, keeps the block
    // cursor; as in Vim, only an operator (d, c, y…) that waits for its motion
    // draws the half block, which the cursor takes from a pending status.
    cm.on("vim-keypress", () => {
      const vim = cm.state.vim as { status?: string; inputState?: { operator?: unknown } };
      if (vim && !vim.inputState?.operator) vim.status = "";
    });
    // Vim signals before executing the operator. Observe its completed yank in
    // the same input task; register 0 changes even when yanking identical text.
    cm.on("vim-command-done", () => {
      const before = Vim.getRegisterController().registers["0"];
      queueMicrotask(() => {
        const yank = Vim.getRegisterController().registers["0"];
        if (stopped || !yank || yank === before) return;
        void navigator.clipboard.writeText(yank.toString()).then(
          () => {
            if (!stopped) setClipboardError("");
          },
          () => {
            if (!stopped)
              setClipboardError(
                "Cannot copy to the clipboard. The text is still in the Vim register.",
              );
          },
        );
      });
    });
    // Reattaching a document starts a new Vim Normal-mode session.
    // oxlint-disable-next-line react/set-state-in-effect
    setMode("NORMAL");
    cm.on("vim-mode-change", (event: { mode: string }) => {
      if (event.mode === "insert") {
        firstInsert = true;
        joinChange = !!cm.curOp?.lastChange;
      }
      setMode(event.mode.toUpperCase());
    });
    const { line: wanted, endLine, revealed } = latest.current.context;
    if (wanted && revealed !== undefined && revealed !== draft.revealed) {
      // An open at a line goes there, also in a draft that was open before.
      reveal(editor, wanted, endLine);
      drafts.update(draft, { line: undefined, revealed });
    } else if (draft.line) {
      const position = positionInLine(editor.state, draft.line, draft.column);
      editor.dispatch({
        selection: { anchor: position },
        effects: EditorView.scrollIntoView(position, { y: "center" }),
      });
      drafts.update(draft, { line: undefined });
    } else editor.scrollDOM.scrollTop = draft.scrollTop;
    const manualScroll = () => {
      cursorMotionAt = 0;
    };
    let scrollMotionTimer: ReturnType<typeof setTimeout>;
    const followScroll = () => {
      // CodeMirror rebases cursor-layer coordinates while scrolling. Interpolating
      // those corrections makes the cursor lag behind its character.
      editor.dom.dataset.scrolling = "true";
      clearTimeout(scrollMotionTimer);
      scrollMotionTimer = setTimeout(() => delete editor.dom.dataset.scrolling, 100);
      // CodeMirror scrolls after moving the cursor. Keep that cursor as the anchor;
      // wheel, touch and scrollbar input instead follow the viewport.
      if (performance.now() - cursorMotionAt < 200) return;
      const height = editor.scrollDOM.getBoundingClientRect().top - editor.documentTop;
      const block = editor.lineBlockAtHeight(height);
      const fraction = Math.max(0, Math.min(1, (height - block.top) / Math.max(1, block.height)));
      latest.current.onSourcePosition?.(
        editor.state.doc.lineAt(block.from).number + fraction,
        "scroll",
      );
    };
    editor.scrollDOM.addEventListener("scroll", followScroll, { passive: true });
    for (const event of ["wheel", "touchstart", "pointerdown"])
      editor.scrollDOM.addEventListener(event, manualScroll, { passive: true });
    latest.current.onSourcePosition?.(
      editor.state.doc.lineAt(editor.state.selection.main.head).number,
      "cursor",
    );
    if (restoreFocus.current && !document.activeElement?.closest('[role="dialog"]')) editor.focus();
    if (draft.insertOnOpen) {
      Vim.handleKey(cm, "i", "user");
      drafts.update(draft, { insertOnOpen: false });
    }
    worker.onmessage = ({
      data,
    }: MessageEvent<{ id: number; styles: string[]; ranges: Uint32Array; error?: string }>) => {
      if (stopped || data.id !== sequence) return;
      if (data.error) {
        setSyntaxError("Syntax colors unavailable; editing and saving still work.");
        return;
      }
      const marks = data.styles.map((style) => Decoration.mark({ attributes: { style } }));
      const ranges = [];
      for (let i = 0; i < data.ranges.length; i += 3) {
        const [from, to, style] = data.ranges.subarray(i, i + 3);
        if (to <= editor.state.doc.length && from < to) ranges.push(marks[style].range(from, to));
      }
      editor.dispatch({ effects: setColors.of(Decoration.set(ranges, true)) });
      setSyntaxError("");
    };
    worker.onerror = () =>
      setSyntaxError("Syntax colors unavailable; editing and saving still work.");
    void resolveSyntaxTheme(active.pierreTheme)
      .then((result) => {
        if (!stopped) {
          theme = result;
          schedule(true);
        }
      })
      .catch(() => setSyntaxError("Syntax colors unavailable; editing and saving still work."));
    return () => {
      jumpPulse.current?.cancel();
      restoreFocus.current = editor.hasFocus;
      stopped = true;
      clearTimeout(timer);
      clearTimeout(scrollMotionTimer);
      worker.terminate();
      actions.delete(cm);
      drafts.update(draft, {
        state: discardOnUnmount.current ? undefined : parked(editor.state),
        scrollTop: editor.scrollDOM.scrollTop,
      });
      view.current = null;
      editor.scrollDOM.removeEventListener("scroll", followScroll);
      for (const event of ["wheel", "touchstart", "pointerdown"])
        editor.scrollDOM.removeEventListener(event, manualScroll);
      editor.destroy();
    };
  }, [draft, drafts, active, slots]);
  // Another open at a line, such as a second link to this file, goes there.
  const { line: revealLine, endLine: revealEnd, revealed } = context;
  useLayoutEffect(() => {
    const editor = view.current;
    if (!editor || !revealLine || revealed === undefined || revealed === draft.revealed) return;
    reveal(editor, revealLine, revealEnd);
    drafts.update(draft, { revealed });
    editor.focus();
  }, [draft, drafts, revealLine, revealEnd, revealed]);

  return (
    <section
      className="med-editor"
      aria-label="File editor"
      data-blame={blameOpen}
      style={
        {
          "--edit-bg": active.palette.canvas,
          "--edit-fg": active.palette.text,
          "--edit-muted": active.palette.muted,
          "--edit-border": active.palette.border,
          "--edit-accent": active.palette.accent,
          "--edit-hover": active.palette.hover,
          "--edit-green": active.palette.green,
          "--edit-red": active.palette.red,
          "--edit-working": active.appearance === "dark" ? "#7db4ff" : "#245ea8",
        } as CSSProperties
      }
    >
      <header className="med-editor-header">
        <span
          className="med-save-dot"
          data-dirty={draft.dirty}
          role="img"
          aria-label={draft.dirty ? "Unsaved changes" : "Saved"}
          {...tooltip(draft.dirty ? "Unsaved changes" : "Saved")}
          style={{ color: draft.dirty ? active.palette.warning : active.palette.muted }}
        />
        <span className="med-editor-path" title={fileTitle(draft.file.path, draft.file.size)}>
          {context.path ?? draft.file.path}
        </span>
        {context.loadBlame && (
          <ToolButton
            label={draft.dirty ? "Blame updates after saving" : "Toggle Git blame"}
            aria-label="Toggle Git blame"
            icon="history"
            active={blameOpen}
            aria-pressed={blameOpen}
            onClick={() => {
              setLocalBlame(!blameOpen);
              context.onBlameEnabledChange?.(!blameOpen);
            }}
          />
        )}
        {/* As the file's view has it, so the header keeps its shape as editing starts. */}
        {context.openIn && (
          <OpenInMenu
            actions={context.openIn.actions}
            target={context.openIn.target}
            line={() => {
              const state = view.current?.state;
              return state ? state.doc.lineAt(state.selection.main.head).number : 1;
            }}
          />
        )}
        {previewControl}
      </header>
      {draft.error && !conflict && (
        <div role="alert" className="med-editor-message">
          {draft.error}
        </div>
      )}
      {conflict ? (
        <section aria-label="Changes on disk" className="med-editor-conflict">
          <div role="status" className="med-editor-message">
            The file changed on disk after your draft started. Your draft is kept. Below is what
            changed on disk. <button onClick={() => void save(conflict)}>Keep my version</button>{" "}
            <button onClick={() => useDisk(conflict)}>Use the file on disk</button>
          </div>
          <DiskChanges path={draft.file.path} before={draft.file} after={conflict} />
        </section>
      ) : (
        changedOnDisk &&
        !draft.error && (
          <div role="status" className="med-editor-message">
            {draft.dirty ? (
              "The file changed on disk. Your draft is kept."
            ) : (
              <>
                The file changed on disk.{" "}
                <button onClick={context.onRefresh}>Refresh contents</button>
              </>
            )}
          </div>
        )
      )}
      {clipboardError && (
        <div role="alert" className="med-editor-message">
          {clipboardError}
        </div>
      )}
      {syntaxError && (
        <div role="status" className="med-editor-message">
          {syntaxError}
        </div>
      )}
      {confirm && (
        <div className="med-editor-message">
          Your draft has unsaved changes.{" "}
          <button onClick={() => setConfirm(false)}>Keep editing</button>{" "}
          <button
            onClick={() => {
              discardOnUnmount.current = true;
              drafts.update(draft, { state: undefined, dirty: false, editing: false, error: null });
              drafts.notify();
              latest.current.onClose();
            }}
          >
            Discard draft
          </button>
        </div>
      )}
      {blameOpen && blameNotice && <div className="med-editor-message">{blameNotice}</div>}
      <div ref={body} className="med-editor-body" />
      {comments &&
        [...slotElements].map(([key, element]) => {
          if (key === "box") {
            if (!shownBox) return null;
            const target = shownBox;
            return createPortal(
              <FileCommentBox
                key={`${target.line}-${target.endLine}`}
                line={target.line}
                endLine={target.endLine}
                agent={comments.agent}
                initialText={boxText}
                onTextChange={setBoxText}
                onSubmit={async (text, how) => {
                  await comments.add(
                    {
                      line: target.line,
                      endLine: target.endLine,
                      quote: editorLines(target.line, target.endLine).join("\n"),
                    },
                    text,
                    how,
                  );
                  setBox(null);
                  refocus();
                }}
                onCancel={() => {
                  setBox(null);
                  refocus();
                }}
              />,
              element,
              key,
            );
          }
          const comment = threads?.find((thread) => thread.id === key);
          if (!comment) return null;
          return createPortal(
            <FileCommentThread
              comment={comment}
              agent={comments.agent}
              unsent={comments.unsent.has(comment.id)}
              onMutate={comments.mutate}
              onSend={() => comments.send(comment.id)}
            />,
            element,
            key,
          );
        })}
      {symbolHover.element}
      <BlameTooltips cells={cells} />
      <style>{lineBlameCSS(".med-editor .cm-line", active.palette.faint)}</style>
      <LineBlame
        blame={lineBlameShown ? blamedLine : null}
        anchor={lineBlameAnchor}
        file={isBrowseFile(draft.file) ? draft.file : null}
        loadCommit={context.loadCommit}
      />
    </section>
  );
}
