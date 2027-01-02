import { tableEditOffset } from "@workbench/markdown-editor/tables";
import { WidgetType, type EditorView } from "@codemirror/view";
import type { LiveApi } from "../live";
import { editAt, localTarget, type Reference } from "./links";
import { mountEmbed } from "./media";
import { disclosure, action, element, formula, icon, table, type SymbolName } from "./render";

// Hosts that only ship source previews can omit both rendering engines.
declare const __MARKDOWN_SOURCE_PREVIEWS__: boolean | undefined;

export type RichBlock =
  | { kind: "details"; source: string; open: boolean; summary: string; body: string }
  | { kind: "table"; source: string }
  | { kind: "code" | "diagram"; source: string; code: string; lang: string }
  | { kind: "math"; source: string; tex: string }
  | { kind: "embed"; source: string; ref: Reference };

export class Badge extends WidgetType {
  constructor(
    readonly symbol: SymbolName,
    readonly kind: string,
    readonly explicit: boolean,
  ) {
    super();
  }
  eq(other: Badge) {
    return (
      this.kind === other.kind && this.explicit === other.explicit && this.symbol === other.symbol
    );
  }
  toDOM() {
    const el = element("span", "dm-callout-label");
    const glyph = element("span", "dm-callout-icon");
    glyph.append(icon(this.symbol));
    const label = this.kind[0].toUpperCase() + this.kind.slice(1).replaceAll("-", " ");
    el.append(glyph);
    if (this.explicit) {
      el.setAttribute("role", "img");
      el.setAttribute("aria-label", label);
    } else el.append(label);
    return el;
  }
  ignoreEvent() {
    return false;
  }
}

// DOM can survive an equivalent widget object. Keep resources with the
// actual mount, including when the same document is open in two panes.
const mounts = new WeakMap<HTMLElement, AbortController>();
export class Preview extends WidgetType {
  constructor(
    readonly api: LiveApi,
    readonly content: RichBlock,
    readonly block: boolean,
    readonly readOnly: boolean,
  ) {
    super();
  }
  eq(other: Preview) {
    return (
      this.api === other.api &&
      this.block === other.block &&
      this.readOnly === other.readOnly &&
      this.content.kind === other.content.kind &&
      this.content.source === other.content.source
    );
  }
  toDOM(view: EditorView) {
    const { content, block, api } = this;
    const root = element(
      block ? "div" : "span",
      "dm-preview " + (block ? "dm-block" : "dm-inline") + " dm-" + content.kind + "-preview",
    );
    const body = element(block ? "div" : "span", "dm-preview-body");
    const controller = new AbortController(),
      { signal } = controller;
    mounts.set(root, controller);
    const measure = () => {
      if (!signal.aborted && root.isConnected) view.requestMeasure();
    };
    const edit = (offset = 0) => {
      if (!signal.aborted && root.isConnected) editAt(view, view.posAtDOM(root) + offset);
    };
    const open = (event: MouseEvent) => {
      if (content.kind === "embed" && localTarget(content.ref.target))
        api.follow(content.ref.target, content.ref.syntax, event.metaKey || event.ctrlKey);
    };
    root.append(body);
    root.onclick = (e) => {
      const target = e.target instanceof Element ? e.target : root;
      if (
        target.closest("audio,video,button,summary") ||
        window.getSelection()?.isCollapsed === false
      )
        return;
      if (content.kind === "embed" && !e.altKey && localTarget(content.ref.target)) {
        open(e);
        return;
      }
      edit(content.kind === "table" ? tableEditOffset(content.source, target) : 0);
    };
    const tools = element("span", "dm-tools");
    if (block) {
      if (content.kind === "embed" && localTarget(content.ref.target))
        tools.append(action("Open " + content.ref.target, "open", open));
      if (content.kind === "code" || (content.kind === "diagram" && !api.diagram)) {
        const copy = action("Copy code", "copy", () => {
          void navigator.clipboard
            ?.writeText(content.code)
            .then(() => {
              if (signal.aborted) return;
              copy.replaceChildren(icon("check"));
              window.setTimeout(() => {
                if (!signal.aborted) copy.replaceChildren(icon("copy"));
              }, 1400);
            })
            .catch(() => edit());
        });
        tools.append(copy);
      }
      // Each cell already edits its own source. Keep every column heading unobstructed.
      if (!view.state.readOnly && content.kind !== "table")
        tools.append(action("Edit Markdown", "code", () => edit()));
      if (tools.childNodes.length) root.append(tools);
    }
    if (content.kind === "embed") {
      mountEmbed(body, api, content.ref, block, signal, measure);
      return root;
    }

    if (content.kind === "diagram" && api.diagram) {
      api.diagram(body, content.code, signal);
      const observer = new ResizeObserver(measure);
      observer.observe(body);
      signal.addEventListener("abort", () => observer.disconnect(), { once: true });
      return root;
    }
    if (content.kind === "details") {
      const details = element("details");
      details.open = content.open;
      details.append(element("summary", "", content.summary || "Details"));
      details.ontoggle = measure;
      body.append(details);
      void disclosure(content.body, api)
        .then((result) => {
          if (!signal.aborted) {
            details.append(result);
            measure();
          }
        })
        .catch(() => {
          details.append(content.body);
          measure();
        });
      return root;
    }
    if (content.kind === "code") {
      if (content.lang) body.append(element("span", "dm-language", content.lang));
      const pre = element("pre");
      pre.append(element("code", "", content.code));
      body.append(pre);
      return root;
    }
    body.textContent = content.source;
    const render = async () => {
      if (content.kind === "table") await table(body, content.source, api);
      else if (typeof __MARKDOWN_SOURCE_PREVIEWS__ !== "undefined" && __MARKDOWN_SOURCE_PREVIEWS__)
        return;
      else if (content.kind === "math") await formula(body, content.tex, block);
      else {
        const { mountAsync } = await import("pele/lazy");
        if (signal.aborted) return;
        body.replaceChildren();
        body.setAttribute("aria-label", "Mermaid diagram");
        let maxWidth = body.clientWidth;
        const options = {
          fontSize: 14,
          links: false,
          images: false,
          limit: 20000,
          padding: 10,
        };
        const graph = await mountAsync(body, content.code, { ...options, maxWidth });
        if (signal.aborted || graph.error !== undefined) {
          graph.destroy();
          if (!signal.aborted) throw Error("Invalid diagram");
          return;
        }
        // A diagram can flip orientation and change its own height. Wait
        // for layout to settle before asking Pele to redraw the graph.
        let timer: number | undefined;
        const observer = new ResizeObserver(([box]) => {
          const width = Math.round(box.contentRect.width);
          if (!width || width === maxWidth) return;
          maxWidth = width;
          clearTimeout(timer);
          timer = window.setTimeout(() => {
            graph.update(content.code, { ...options, maxWidth });
            measure();
          }, 72);
        });
        observer.observe(body);
        signal.addEventListener(
          "abort",
          () => {
            clearTimeout(timer);
            observer.disconnect();
            graph.destroy();
          },
          { once: true },
        );
      }
    };
    void render()
      .catch(() => {
        if (signal.aborted) return;
        body.textContent = content.source;
        root.classList.add("dm-invalid");
        root.title =
          "Check the " + (content.kind === "math" ? "formula" : content.kind) + " syntax";
      })
      .finally(measure);
    return root;
  }
  destroy(el: HTMLElement) {
    mounts.get(el)?.abort();
    mounts.delete(el);
  }
}
