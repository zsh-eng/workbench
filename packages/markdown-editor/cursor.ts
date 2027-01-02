import {
  findClusterBreak,
  StateEffect,
  StateField,
  type Extension,
  type Range,
} from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
  type PluginValue,
} from "@codemirror/view";
import { getCM, vim } from "@replit/codemirror-vim";
import { vimSearch, watchSearch } from "./vim-search";
import { vimChangeHistory, watchGraphemes } from "./vim-grapheme";

// CodeMirror and Vim draw separate cursor layers. Match the specificity of
// CodeMirror's *focused* selection rule as well as its inactive one. Without
// this, only the inactive editor gets the app's selection colour.
const caretTheme = EditorView.theme({
  "&.cm-editor.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, &.cm-editor .cm-selectionBackground":
    {
      backgroundColor:
        "var(--editor-selection, color-mix(in srgb, var(--accent, Highlight) 22%, transparent))",
    },
  ".cm-cursor": { border: "none", borderRadius: "999px", width: "2px", marginLeft: "-1px" },
  ".cm-cursor, .cm-vimCursorLayer .cm-fat-cursor": {
    backgroundColor: "var(--editor-caret, var(--accent, CanvasText))",
    transformOrigin: "left center",
  },
  ".yank-flash": {
    backgroundColor:
      "var(--editor-yank, color-mix(in srgb, var(--accent, Highlight) 21%, transparent))",
    borderRadius: "3px",
  },
  "@media (prefers-reduced-motion: no-preference)": {
    ".yank-flash": { animation: "cm-editor-yank 245ms var(--ease, ease-out) forwards" },
  },
  "@keyframes cm-editor-yank": {
    "0%": {},
    "32%": {
      backgroundColor:
        "var(--editor-yank, color-mix(in srgb, var(--accent, Highlight) 21%, transparent))",
    },
    "100%": { backgroundColor: "transparent" },
  },
  // A normal-mode block stays visible while waiting for the next command.
  "&.cm-editor.cm-focused > .cm-scroller > .cm-vimCursorLayer": { animation: "none !important" },
  ".cm-vimCursorLayer .cm-fat-cursor": { borderRadius: 0, overflow: "clip", minWidth: ".2em" },
  "&:not(.cm-focused) .cm-fat-cursor": { visibility: "hidden" },
  "@media (forced-colors: active)": {
    ".cm-vimCursorLayer .cm-fat-cursor": { outline: "2px solid CanvasText" },
    ".cm-cursor": { borderLeft: "2px solid CanvasText" },
  },
});

// Keep typing shorter than a typical repeat interval between letters.
// Match jumps get a longer arrival without changing key response time.
const typingMs = 48;
const motionMs = 65;
const matchMs = 105;

type Position = { x: number; y: number; width: number; block: boolean };

// Vim's overlay copies one code point, dropping italic, combining marks and
// variation selectors. Fit the full cluster to the range the browser painted.
// Keep all reads in CodeMirror's measure phase, including the scroll origin.
function measureCaret(view: EditorView) {
  if (!view.hasFocus) return;
  const { scrollDOM, state } = view;
  const block = scrollDOM.classList.contains("cm-vimMode");
  const scale = view.scaleX;
  const origin = scrollDOM.getBoundingClientRect().left - scrollDOM.scrollLeft * scale;
  const dpr = window.devicePixelRatio;
  const pixel = (v: number) => Math.round(v * dpr) / dpr;
  const start = (x: number) => (pixel(origin + x * scale) - origin) / scale;
  const thin = Math.max(2, Math.round(1.5 * dpr * scale)) / (dpr * scale);
  if (!block) return { block, start, width: thin };

  const range = state.selection.main;
  let pos = range.head;
  // For forward visual selections Vim uses the last selected character.
  if (pos > range.anchor && state.sliceDoc(pos, pos + 1) !== "\n") pos--;
  const line = state.doc.lineAt(pos);
  const i = pos - line.from;
  if (i < line.length && line.text[i] !== "\t") {
    const at = findClusterBreak(line.text, i + 1, false);
    const end = findClusterBreak(line.text, at);
    const rect = view.coordsForChar(line.from + at);
    if (rect && rect.right > rect.left) {
      const { node } = view.domAtPos(line.from + at);
      const font = node instanceof HTMLElement ? node : node.parentElement;
      return {
        block,
        start,
        width: Math.max(2, pixel(rect.right) - pixel(rect.left)) / scale,
        x: (pixel(rect.left) - origin) / scale,
        glyph: line.text.slice(at, end),
        italic: font ? getComputedStyle(font).fontStyle : "",
      };
    }
  }
  return { block, start, width: Math.max(thin * 2, view.defaultCharacterWidth * 0.65) };
}

export const cursor: ViewPlugin<PluginValue & { refresh(): void }> = ViewPlugin.fromClass(
  class {
    private destroyed = false;
    private motion = matchMedia("(prefers-reduced-motion: reduce)");
    private flight?: Animation;
    private movingBlock?: HTMLElement;
    private previous?: Position;
    private dx = 0;
    private dy = 0;
    private dw = 0;
    private duration = 0;
    private until = 0;
    private matchFrom?: number;
    private followsScroll = false;
    private ease(duration: number, match = false) {
      // A key can be consumed without moving the selection. Don't animate
      // an unrelated reflow if that happens.
      this.matchFrom = match ? this.view.state.selection.main.head : undefined;
      this.duration = duration;
      this.until = performance.now() + 130;
    }
    private settle = (event?: Event) => {
      if (event && event.target !== this.flight) return;
      this.movingBlock?.style.removeProperty("--editor-on-caret");
      this.movingBlock = undefined;
      this.flight = undefined;
      this.followsScroll = false;
    };
    private cancel = () => {
      this.duration = 0;
      this.matchFrom = undefined;
      if (this.flight?.playState !== "finished") this.flight?.cancel();
      this.settle();
    };
    // Typing at a wrap and jumping to a match can scroll the viewport.
    // The transform lives in document coordinates. Keep it during reveal,
    // but cancel immediately on wheel or pointer input.
    private scroll = () => {
      if (!this.followsScroll && this.matchFrom === undefined && this.duration !== typingMs)
        this.cancel();
    };
    private key = (event: KeyboardEvent) => {
      if (event.isComposing || event.ctrlKey || event.metaKey || this.motion.matches)
        return this.cancel();
      const key = event.key;
      const block = this.view.scrollDOM.classList.contains("cm-vimMode");
      // Shift can prefix the next motion while the previous one is still
      // moving. Keep its transform until the next key picks it up.
      if (block && key === "Shift") return;
      if (block && (key === "n" || key === "N")) return this.ease(matchMs, true);
      // A Vim motion can end with any printable key (e.g. the target of
      // f or t). Let the measured displacement decide whether to animate.
      if (
        key.startsWith("Arrow") ||
        (block ? key.length === 1 || key === "Enter" || key === "Backspace" : key === "Escape")
      )
        this.ease(motionMs);
      else if (!block && (key.length === 1 || key === "Backspace" || key === "Enter"))
        this.ease(typingMs);
      else this.cancel();
    };
    // A Vim key can schedule another draw after the measure queue was
    // ordered. Paint after both layers have written their final coordinates,
    // in the same frame and without reading layout a second time.
    private measure = {
      read: measureCaret,
      write: (m: ReturnType<typeof measureCaret>) =>
        queueMicrotask(() => {
          if (!this.destroyed) this.paint(m);
        }),
    };
    private paint(m: ReturnType<typeof measureCaret>) {
      const { view } = this;
      if (!m || !view.hasFocus) {
        this.previous = undefined;
        return this.cancel();
      }
      const { block, width } = m;
      const selector = block ? ".cm-fat-cursor.cm-cursor-primary" : ".cm-cursor.cm-cursor-primary";
      const el = view.scrollDOM.querySelector<HTMLElement>(selector);
      if (!el || view.state.selection.ranges.length !== 1) {
        this.previous = undefined;
        return this.cancel();
      }
      const left = parseFloat(el.style.left);
      const x = m.x ?? m.start(left - (block ? 0 : width / 2));
      const y = parseFloat(el.style.top);
      if (!Number.isFinite(x + y + width)) return this.cancel();
      el.style.width = width + "px";
      el.style.marginLeft = x - left + "px";
      if (block) {
        const vim = getCM(view)?.state;
        el.style.color = vim?.overwrite ? "transparent" : "var(--editor-on-caret, Canvas)";
        el.style.fontStyle = m.italic ?? "";
        if (m.glyph && el.textContent !== m.glyph) el.textContent = m.glyph;
      }
      const before = this.previous;
      const duration = this.duration;
      const match =
        block && this.matchFrom !== undefined && this.matchFrom !== view.state.selection.main.head;
      this.previous = { x, y, width, block };
      if (!before || this.motion.matches || view.composing) return this.cancel();
      if (x === before.x && y === before.y && block === before.block && width === before.width)
        return;
      // Interrupt held-key repeats at the actual eased position.
      const remaining = 1 - (this.flight?.effect?.getComputedTiming().progress ?? 1);
      this.cancel();
      if (!duration || performance.now() > this.until) return;
      const dx = before.x - x,
        dy = before.y - y;
      if (!match && (Math.abs(dy) > 82 || (Math.abs(dy) <= 4 && Math.abs(dx) > 175))) return;
      this.dx = dx + this.dx * remaining;
      this.dy = dy + this.dy * remaining;
      this.followsScroll = match || duration === typingMs;
      if (match) {
        // A wrapped or offscreen search can cover thousands of lines.
        // Show the direction without flying across the entire document.
        const fraction = Math.min(1, 96 / Math.hypot(this.dx, this.dy));
        this.dx *= fraction;
        this.dy *= fraction;
      } else if (Math.abs(dy) > 4 && Math.abs(dx) > 85) {
        // A line wrap should step vertically, not sweep across the page.
        this.dx = 0;
      } else if (!block && duration === typingMs && dy === 0) {
        // Never accumulate more than one keystroke of lag during a burst.
        this.dx = Math.sign(this.dx) * Math.min(Math.abs(this.dx), Math.abs(dx));
      }
      // The insert bar is thin from its very first frame.
      this.dw = block ? before.width - width + this.dw * remaining : 0;
      const from =
        "translate(" + this.dx + "px," + this.dy + "px) scaleX(" + (1 + this.dw / width) + ")";
      // Only composite transform and opacity. Animating text colour here
      // forces a repaint on every frame. Hide the copied letter for the
      // flight so the glyph under the translucent block stays stationary.
      if (block) {
        this.movingBlock = el;
        el.style.setProperty("--editor-on-caret", "transparent");
      }
      this.flight = el.animate(
        [
          { transform: from, opacity: block ? 0.5 : 1 },
          { transform: "translate(0,0) scaleX(1)", opacity: block ? 0.68 : 1 },
        ],
        { duration, easing: "ease-out" },
      );
      this.flight.addEventListener("finish", this.settle);
      this.flight.addEventListener("cancel", this.settle);
    }
    constructor(private view: EditorView) {
      view.dom.addEventListener("keydown", this.key, true);
      view.dom.addEventListener("pointerdown", this.cancel, true);
      view.dom.addEventListener("compositionstart", this.cancel, true);
      view.scrollDOM.addEventListener("scroll", this.scroll, { passive: true });
      view.scrollDOM.addEventListener("wheel", this.cancel, { passive: true });
      this.motion.addEventListener("change", this.cancel);
      this.refresh();
    }
    refresh() {
      this.view.requestMeasure(this.measure);
    }
    update(update: ViewUpdate) {
      if (update.focusChanged || update.view.composing) this.cancel();
      else if (
        update.transactions.some(
          (tr) => tr.isUserEvent("input.type") && !tr.isUserEvent("input.type.compose"),
        )
      ) {
        this.ease(typingMs);
      }
      if (
        update.selectionSet ||
        update.docChanged ||
        update.focusChanged ||
        update.geometryChanged ||
        update.viewportChanged ||
        update.transactions.some((tr) => tr.reconfigured)
      )
        this.refresh();
    }
    destroy() {
      this.destroyed = true;
      this.view.dom.removeEventListener("keydown", this.key, true);
      this.view.dom.removeEventListener("pointerdown", this.cancel, true);
      this.view.dom.removeEventListener("compositionstart", this.cancel, true);
      this.view.scrollDOM.removeEventListener("scroll", this.scroll);
      this.view.scrollDOM.removeEventListener("wheel", this.cancel);
      this.motion.removeEventListener("change", this.cancel);
      this.cancel();
    }
  },
  { provide: () => caretTheme },
);

const yank = StateEffect.define<DecorationSet>();
export const yanked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects) if (effect.is(yank)) return effect.value;
    return value;
  },
  // Install and remove the decoration field with the Vim keymap.
  provide: (field) => EditorView.decorations.from(field),
});

export function vimEditing({ groupChanges = true } = {}): Extension {
  return [vim(), yanked, vimSearch, groupChanges ? vimChangeHistory : []];
}

export function watchVim(view: EditorView, mode: (value: string) => void) {
  const cm = getCM(view);
  mode(cm ? "normal" : "");
  if (!cm) return;
  const stopGraphemes = watchGraphemes(cm);
  const stopSearch = watchSearch(cm);
  const change = (e: { mode: string }) => {
    mode(e.mode);
    view.plugin(cursor)?.refresh();
  };
  const key = () => {
    // The adapter derives half-height from its status text. A pending key
    // changes neither the editing mode nor the glyph. The command itself
    // lives in inputState, so clearing this presentation hint is safe.
    if (cm.state.vim) cm.state.vim.status = "";
    view.plugin(cursor)?.refresh();
  };
  cm.on("vim-keypress", key);
  cm.on("vim-mode-change", change);
  let timer: number | undefined;
  let stopped = false;
  // In Replit Vim a normal or visual yank notifies with the exact temporary
  // selection still active. Ex :yank reads a line range instead. Keep that
  // range only during the current command, on this editor instance.
  const notify = cm.openNotification;
  const range = cm.getRange;
  let ex: { from: number; to: number } | undefined;
  cm.getRange = function (a, b) {
    if (a.ch === 0 && b.ch === 0 && b.line > a.line) {
      ex = { from: this.indexFromPos(a), to: this.indexFromPos(b) };
      queueMicrotask(() => {
        ex = undefined;
      });
    }
    return range.call(this, a, b);
  };
  cm.openNotification = function (node, options) {
    if (!/^\d+ lines? yanked(?: into ".*)?$/.test(node.textContent ?? ""))
      return notify.call(this, node, options);
    const { doc, selection } = view.state;
    const ranges = ex && selection.main.empty ? [ex] : selection.ranges;
    const visible: Range<Decoration>[] = [];
    for (const { from, to } of ranges) {
      const first = doc.lineAt(from),
        last = doc.lineAt(Math.max(from, to - 1));
      if (from === first.from && to >= last.to) {
        // Don't decorate an entire book when yanking to the end.
        for (const part of view.visibleRanges) {
          if (part.to < from || part.from > to) continue;
          const end = Math.min(doc.lineAt(part.to).number, last.number);
          for (let i = Math.max(first.number, doc.lineAt(part.from).number); i <= end; i++)
            visible.push(Decoration.line({ class: "yank-flash" }).range(doc.line(i).from));
        }
      } else if (to > from) visible.push(Decoration.mark({ class: "yank-flash" }).range(from, to));
    }
    queueMicrotask(() => {
      if (stopped || view.state.doc !== doc) return;
      clearTimeout(timer);
      view.dispatch({ effects: yank.of(Decoration.set(visible, true)) });
      timer = window.setTimeout(() => {
        if (!stopped) view.dispatch({ effects: yank.of(Decoration.none) });
      }, 260);
    });
    return () => {};
  };
  return () => {
    stopped = true;
    clearTimeout(timer);
    stopGraphemes();
    stopSearch();
    cm.openNotification = notify;
    cm.getRange = range;
    cm.off("vim-keypress", key);
    cm.off("vim-mode-change", change);
  };
}
