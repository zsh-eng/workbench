import { StateEffect, StateField, type Range } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view";
import { getCM } from "@replit/codemirror-vim";

// CodeMirror and Vim position their own primary caret in a measure pass.
// Watch just that caret for one input. Its inline coordinates are already
// in scroller space. This avoids measuring the text, moving a copied glyph,
// and replaying a motion on a later reflow, theme change or scroll.
export const cursor = ViewPlugin.fromClass(
  class {
    private motion = matchMedia("(prefers-reduced-motion: reduce)");
    private pending?: MutationObserver;
    private flight?: Animation;
    private dx = 0;
    private dy = 0;
    private expiry?: number;
    private clear = () => {
      this.pending?.disconnect();
      this.pending = undefined;
      clearTimeout(this.expiry);
    };
    private cancel = () => {
      this.clear();
      this.flight?.cancel();
      this.flight = undefined;
    };
    private key = (event: KeyboardEvent) => {
      const { view } = this;
      const vim = getCM(view)?.state.vim;
      const block = vim && !vim.insertMode;
      const step = event.key.startsWith("Arrow") || (block && /^[hjklwbWeEB0$^]$/.test(event.key));
      const typing = !block && (event.key.length === 1 || event.key === "Backspace");
      if (
        (!step && !typing) ||
        event.isComposing ||
        event.ctrlKey ||
        event.metaKey ||
        this.motion.matches ||
        view.state.selection.ranges.length !== 1
      ) {
        this.cancel();
        return;
      }
      const selector = block
        ? ".cm-fat-cursor.cm-cursor-primary"
        : ".cm-cursor-primary:not(.cm-fat-cursor)";
      const el = view.dom.querySelector<HTMLElement>(selector);
      if (!el) return;
      this.clear();
      const left = parseFloat(el.style.left),
        top = parseFloat(el.style.top);
      this.pending = new MutationObserver(() => {
        const x = left - parseFloat(el.style.left);
        const y = top - parseFloat(el.style.top);
        if (!x && !y) return;
        this.clear();
        // A held key can retarget a moving caret. Continue from its painted
        // location. Skip large jumps and the return at the end of a line.
        const remaining = 1 - (this.flight?.effect?.getComputedTiming().progress ?? 1);
        this.flight?.cancel();
        if (
          !view.hasFocus ||
          view.composing ||
          this.motion.matches ||
          !Number.isFinite(x + y) ||
          Math.abs(x) > 175 ||
          Math.abs(y) > 82 ||
          (Math.abs(y) > 4 && Math.abs(x) > 85)
        )
          return;
        const snap = (n: number) => Math.round(n * devicePixelRatio) / devicePixelRatio;
        this.dx = snap(x + this.dx * remaining);
        this.dy = snap(y + this.dy * remaining);
        const from = "translate(" + this.dx + "px, " + this.dy + "px)";
        this.flight = el.animate([{ transform: from }, { transform: "translate(0, 0)" }], {
          duration: typing ? 48 : 65,
          easing: "cubic-bezier(.2,.75,.22,1)",
        });
      });
      this.pending.observe(el, { attributes: true, attributeFilter: ["style"] });
      this.expiry = window.setTimeout(this.clear, 120);
    };
    constructor(private view: EditorView) {
      view.dom.addEventListener("keydown", this.key, true);
      view.dom.addEventListener("pointerdown", this.cancel, true);
      view.dom.addEventListener("compositionstart", this.cancel, true);
      view.scrollDOM.addEventListener("scroll", this.cancel, { passive: true });
      this.motion.addEventListener("change", this.cancel);
    }
    update(update: ViewUpdate) {
      if (
        update.focusChanged ||
        update.view.composing ||
        (update.geometryChanged && !update.docChanged && !update.selectionSet)
      )
        this.cancel();
    }
    destroy() {
      this.view.dom.removeEventListener("keydown", this.key, true);
      this.view.dom.removeEventListener("pointerdown", this.cancel, true);
      this.view.dom.removeEventListener("compositionstart", this.cancel, true);
      this.view.scrollDOM.removeEventListener("scroll", this.cancel);
      this.motion.removeEventListener("change", this.cancel);
      this.cancel();
    }
  },
);

const yank = StateEffect.define<DecorationSet>();
export const yanked = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    if (tr.docChanged) return Decoration.none;
    for (const effect of tr.effects) if (effect.is(yank)) return effect.value;
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});

export function watchVim(view: EditorView, mode: (value: string) => void) {
  const cm = getCM(view);
  mode(cm ? "normal" : "");
  if (!cm) return;
  const change = (e: { mode: string }) => mode(e.mode);
  const key = () => {
    // Same convention as Med. Only a pending operator is a half block.
    // Counts, z and g are prefixes, so leave the glyph at its full height.
    const state = cm.state.vim;
    if (state && !state.inputState?.operator) state.status = "";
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
    cm.openNotification = notify;
    cm.getRange = range;
    cm.off("vim-keypress", key);
    cm.off("vim-mode-change", change);
  };
}
