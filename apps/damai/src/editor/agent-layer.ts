import {
  Compartment,
  EditorSelection,
  StateField,
  StateEffect,
  Transaction,
} from "@codemirror/state";
import { EditorView, layer, RectangleMarker, type ViewUpdate } from "@codemirror/view";
import { mapMark, type AgentMark } from "./agent-positions";

const replace = StateEffect.define<readonly AgentMark[]>();
const positions = StateField.define<readonly AgentMark[]>({
  create: () => [],
  update(items, tr) {
    for (const effect of tr.effects) if (effect.is(replace)) return effect.value;
    return tr.docChanged && items.length ? items.map((item) => mapMark(item, tr.changes)) : items;
  },
});

const ready = new Compartment();
// In private notebooks an empty compartment costs no decorations, no
// layers and no per-keystroke measurement. Install only on first sight.
export const agentLayers = ready.of([]);
export function publish(view: EditorView, items: readonly AgentMark[]) {
  const old = view.state.field(positions, false);
  if (!old && !items.length) return;
  const effects: StateEffect<unknown>[] = [];
  if (!items.length) effects.push(ready.reconfigure([]));
  else if (old) effects.push(replace.of(items));
  else effects.push(ready.reconfigure([positions.init(() => items), visuals]));
  const joining = items.find((agent) => !old?.some((other) => other.session === agent.session));
  if (joining)
    effects.push(
      EditorView.announce.of(
        joining.label + (joining.kind === "edit" ? " edited this note" : " is here"),
      ),
    );
  view.dispatch({ effects, annotations: Transaction.addToHistory.of(false) });
}

export function retainAgents(view: EditorView, sessions: ReadonlySet<string>) {
  const visible = view.state.field(positions, false);
  if (!visible) return;
  const keep = visible.filter((agent) => sessions.has(agent.session));
  if (keep.length !== visible.length) publish(view, keep);
}

const colors = ["#087466", "#3566a3", "#b5522d", "#91621b", "#b43f57"];
function tone(session: string) {
  let hash = 0;
  for (const char of session) hash = (hash * 31 + char.charCodeAt(0)) >>> 0;
  return " dm-peer-" + (hash % colors.length);
}

class Caret extends RectangleMarker {
  constructor(
    private agent: AgentMark,
    box: RectangleMarker,
    flip: boolean,
    below: boolean,
    private motion: boolean,
  ) {
    super(
      "dm-agent-caret" +
        tone(agent.session) +
        (flip ? " dm-left" : "") +
        (below ? " dm-below" : ""),
      box.left,
      box.top,
      null,
      box.height,
    );
  }
  override eq(other: Caret) {
    return (
      this.agent.session === other.agent.session &&
      this.agent.label === other.agent.label &&
      super.eq(other)
    );
  }
  private reveal(label: HTMLElement) {
    for (const animation of label.getAnimations()) animation.cancel();
    label.animate([{ opacity: 1 }, { opacity: 0 }], {
      delay: 1800,
      duration: matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 120,
      fill: "forwards",
    });
  }
  override draw() {
    const el = super.draw(),
      label = el.ownerDocument.createElement("span");
    label.textContent = this.agent.label;
    el.append(label);
    // A collaborator's name must never sit over prose indefinitely.
    this.reveal(label);
    return el;
  }
  override update(el: HTMLElement, old: Caret) {
    if (
      old.agent.session !== this.agent.session ||
      old.agent.label !== this.agent.label ||
      !super.update(el, old)
    )
      return false;
    const dx = old.left - this.left;
    const moved =
      old.agent.report !== this.agent.report &&
      (old.agent.anchor !== this.agent.anchor || old.agent.head !== this.agent.head);
    if (moved && el.firstChild instanceof HTMLElement) this.reveal(el.firstChild);
    for (const animation of el.getAnimations()) animation.cancel();
    // Animate nearby reports only. Reflow, user typing, scroll and larger
    // jumps land immediately without an extra easing pass.
    if (
      this.motion &&
      moved &&
      old.top === this.top &&
      Math.abs(dx) > 1 &&
      Math.abs(dx) < 96 &&
      !matchMedia("(prefers-reduced-motion: reduce)").matches
    ) {
      el.animate([{ transform: "translateX(" + dx + "px)" }, { transform: "none" }], {
        duration: 65,
        easing: "cubic-bezier(.2,.75,.22,1)",
      });
    }
    return true;
  }
}
const changes = (u: ViewUpdate) =>
  u.viewportChanged ||
  u.geometryChanged ||
  u.startState.field(positions, false) !== u.state.field(positions, false);
const theme = EditorView.baseTheme({
  ...Object.fromEntries(colors.map((color, i) => [".dm-peer-" + i, { "--peer": color }])),
  ".dm-agent-span": {
    backgroundColor: "color-mix(in srgb, var(--peer) 17%, transparent)",
    borderRadius: "2px",
  },
  ".dm-agent-caret": { width: "2px", borderRadius: "1px", backgroundColor: "var(--peer)" },
  ".dm-agent-caret span": {
    position: "absolute",
    bottom: "calc(100% - 1px)",
    left: "0",
    padding: "2px 6px",
    maxWidth: "112px",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
    borderRadius: "5px 5px 5px 0",
    font: "500 11px/15px var(--sans)",
    letterSpacing: "normal",
    color: "#fff",
    backgroundColor: "var(--peer)",
  },
  ".dm-agent-caret.dm-left span": { left: "auto", right: "0", borderRadius: "5px 5px 0 5px" },
  ".dm-agent-caret.dm-below span": {
    top: "calc(100% - 1px)",
    bottom: "auto",
    borderRadius: "0 5px 5px 5px",
  },
  ".dm-agent-caret.dm-left.dm-below span": { borderRadius: "5px 0 5px 5px" },
  "@media (forced-colors: active)": {
    ".dm-agent-caret": { backgroundColor: "Highlight" },
    ".dm-agent-caret span": { backgroundColor: "Highlight", color: "HighlightText" },
    ".dm-agent-span": { outline: "1px dashed Highlight" },
  },
});

const visuals = [
  theme,
  layer({
    above: false,
    update: changes,
    markers(view) {
      const marks: RectangleMarker[] = [];
      const { from, to } = view.viewport;
      for (const { session, anchor, head } of view.state.field(positions)) {
        const a = Math.max(from, Math.min(anchor, head)),
          b = Math.min(to, Math.max(anchor, head));
        if (a < b)
          marks.push(
            ...RectangleMarker.forRange(
              view,
              "dm-agent-span" + tone(session),
              EditorSelection.range(a, b),
            ),
          );
      }
      return marks;
    },
  }),
  layer({
    above: true,
    update: changes,
    markers(view) {
      const marks: Caret[] = [];
      const scroller = view.scrollDOM;
      for (const agent of view.state.field(positions)) {
        if (agent.head < view.viewport.from || agent.head > view.viewport.to) continue;
        const [box] = RectangleMarker.forRange(view, "", EditorSelection.cursor(agent.head));
        if (!box) continue;
        marks.push(
          new Caret(
            agent,
            box,
            box.left - scroller.scrollLeft > scroller.clientWidth - 136,
            box.top - scroller.scrollTop < 23,
            agent.kind === "cursor",
          ),
        );
      }
      return marks;
    },
  }),
];
