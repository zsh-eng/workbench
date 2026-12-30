import type { Mounted } from "pele/lazy";

export async function formula(target: HTMLElement, source: string, display: boolean) {
  const [{ default: katex }] = await Promise.all([
    import("katex"),
    import("katex/dist/katex.min.css"),
  ]);
  try {
    katex.render(source, target, {
      displayMode: display,
      trust: false,
      throwOnError: true,
      maxExpand: 500,
      maxSize: 8,
      strict: "ignore",
    });
  } catch {
    const delim = display ? "$$" : "$";
    target.textContent = delim + source + delim;
    target.title = "Check the LaTeX in this formula";
    target.dataset.invalid = "true";
  }
}

export async function diagram(container: HTMLElement, source: string) {
  const { mountAsync } = await import("pele/lazy");
  const graph = await mountAsync(container, source, {
    fontSize: 14,
    links: false,
    images: false,
    limit: 20000,
    padding: 7,
    zoom: { controls: false, maxScale: 5 },
  });
  if (graph.error !== undefined) {
    graph.destroy();
    throw Error("Check the Mermaid syntax.");
  }
  return graph;
}

export function decorate(root: HTMLElement) {
  let disposed = false;
  const graphs: Mounted[] = [];
  for (const node of root.querySelectorAll<HTMLElement>("span[data-formula]")) {
    const tex = node.textContent.trim();
    if (tex)
      void formula(node, tex, node.dataset.formula === "display").catch(() => {
        node.textContent = tex;
      });
  }
  for (const code of root.querySelectorAll<HTMLElement>('pre > code[data-diagram="mermaid"]')) {
    const source = code.textContent.trim();
    if (!source || source.length > 20000) continue;
    const block = code.parentElement!;
    const host = document.createElement("div");
    host.className = "note-diagram";
    host.setAttribute("aria-label", "Mermaid diagram");
    block.before(host);
    void diagram(host, source)
      .then((graph) => {
        if (disposed) {
          graph.destroy();
          return;
        }
        graphs.push(graph);
        const details = document.createElement("details");
        const summary = document.createElement("summary");
        summary.textContent = "Diagram source";
        details.className = "diagram-source";
        block.before(details);
        details.append(summary, block);
      })
      .catch(() => {
        host.remove();
        block.title = "Check the Mermaid syntax";
      });
  }
  return () => {
    disposed = true;
    for (const graph of graphs) graph.destroy();
  };
}
