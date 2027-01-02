import { useMemo, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { StateField, type EditorState } from "@codemirror/state";
import { Decoration, EditorView, WidgetType, type DecorationSet } from "@codemirror/view";
import { vimSearchPreview } from "@workbench/markdown-editor";
import { header, showProperties } from "./header";
import { parseFrontmatter, type Frontmatter } from "./frontmatter";
import { Properties } from "./Properties";
import type { Entry } from "../vault/types";
import type { Controller } from "../shell/controller";

export function InspectorProperties({
  c,
  entry,
  text,
  children,
}: {
  c: Controller;
  entry: Entry;
  text: string;
  children: (structured: boolean) => ReactNode;
}) {
  const meta = useMemo(() => parseFrontmatter(text), [text]);
  const view = () => {
    const current = c.views.get(c.w.state.layout.focused);
    return current?.file === entry.id ? current.view : undefined;
  };
  return (
    <>
      {meta && (
        <Properties key={entry.id} meta={meta} view={view} side readOnly={c.settings.reading} />
      )}
      {children(!!meta)}
    </>
  );
}

const roots = new WeakMap<HTMLElement, { root: Root; resize: ResizeObserver }>();
class Metadata extends WidgetType {
  constructor(
    readonly meta: Frontmatter,
    readonly reading: boolean,
  ) {
    super();
  }
  eq(other: Metadata) {
    return other.meta === this.meta && other.reading === this.reading;
  }
  toDOM(view: EditorView) {
    const host = document.createElement("div");
    const root = createRoot(host);
    const resize = new ResizeObserver(() => view.requestMeasure());
    resize.observe(host);
    roots.set(host, { root, resize });
    this.updateDOM(host, view);
    return host;
  }
  updateDOM(host: HTMLElement, view: EditorView) {
    const record = roots.get(host);
    if (!record) return false;
    record.root.render(<Properties view={() => view} meta={this.meta} readOnly={this.reading} />);
    return true;
  }
  destroy(host: HTMLElement) {
    const record = roots.get(host);
    if (!record) return;
    record.resize.disconnect();
    roots.delete(host);
    queueMicrotask(() => record.root.unmount());
  }
}
class HiddenHeader extends WidgetType {
  toDOM() {
    const el = document.createElement("div");
    el.style.height = "0";
    return el;
  }
  get estimatedHeight() {
    return 0;
  }
}
function decorations(state: EditorState, meta: Frontmatter | null, raw: boolean) {
  if (!meta || raw || !state.facet(showProperties)) return Decoration.none;
  const { doc } = state;
  // Keep an actual Markdown heading editable in its original position.
  // In notes without a heading the property block occupies the YAML itself.
  const line = doc.lineAt(meta.to).number;
  let title = 0;
  for (let i = line + 1; i <= Math.min(doc.lines, line + 3); i++) {
    const next = doc.line(i);
    if (next.length > 2048) break;
    if (/^#\s+\S/.test(next.text)) title = next.to;
    if (next.text.trim()) break;
  }
  const widget = new Metadata(meta, state.readOnly);
  const veil = Decoration.replace({
    block: true,
    widget: title ? new HiddenHeader() : widget,
  }).range(0, meta.to);
  return Decoration.set(
    title ? [veil, Decoration.widget({ block: true, side: 1, widget }).range(title)] : [veil],
  );
}
type Preview = { meta: Frontmatter | null; hit?: number; raw: boolean; marks: DecorationSet };
function preview(state: EditorState, meta: Frontmatter | null, hit?: number): Preview {
  const raw =
    !!meta &&
    (hit !== undefined ? hit <= meta.to : state.selection.ranges.some((r) => r.from <= meta.to));
  return { meta, hit, raw, marks: decorations(state, meta, raw) };
}
export const propertyPreview = StateField.define<Preview>({
  create(state) {
    return preview(state, parseFrontmatter(state.field(header)));
  },
  update(prev, tr) {
    if (!tr.docChanged && !tr.selection && !tr.reconfigured && !tr.effects.length) return prev;
    let hit = tr.docChanged ? undefined : prev.hit;
    for (const e of tr.effects) if (e.is(vimSearchPreview)) hit = e.value?.from;
    const input = tr.state.field(header);
    const meta = input === tr.startState.field(header) ? prev.meta : parseFrontmatter(input);
    if (!meta && !prev.meta) return prev;
    if (meta && meta === prev.meta && !tr.reconfigured && hit === prev.hit) {
      const raw =
        hit !== undefined
          ? hit <= meta.to
          : tr.state.selection.ranges.some((r) => r.from <= meta.to);
      const doc = tr.startState.doc;
      const end = doc.line(Math.min(doc.lines, doc.lineAt(meta.to).number + 3)).to;
      if (raw === prev.raw && !tr.changes.touchesRange(0, end)) return prev;
    }
    return preview(tr.state, meta, hit);
  },
  provide: (field) => EditorView.decorations.from(field, (v) => v.marks),
});
