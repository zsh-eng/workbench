import type katexModule from "katex";
import { useSyncExternalStore } from "react";

type Katex = typeof katexModule;

// KaTeX and its styles load with the first formula. The options and the
// fallbacks for a formula that it cannot parse are classic Med's
// (`web/markdown/render.worker.ts`).
const OPTIONS = { trust: false, strict: "ignore", maxExpand: 500, maxSize: 20 } as const;
let loading: Promise<void> | undefined;
let katex: Katex | undefined;
const waiting = new Set<() => void>();
const drawn = new Map<string, string>();

/** A formula waits for KaTeX: the first one starts the load, and a failed load starts again with the next. */
function whenLoaded(changed: () => void) {
  waiting.add(changed);
  loading ??= Promise.all([import("katex"), import("katex/dist/katex.min.css")]).then(
    ([module]) => {
      katex = module.default;
      for (const tell of waiting) tell();
    },
    () => {
      loading = undefined;
    },
  );
  return () => {
    waiting.delete(changed);
  };
}
const isLoaded = () => katex !== undefined;

function draw(tex: string, displayMode: boolean): string | undefined {
  if (!katex) return undefined;
  const key = `${displayMode ? "display" : "inline"}:${tex}`;
  let html = drawn.get(key);
  if (html === undefined) {
    try {
      html = katex.renderToString(tex, { ...OPTIONS, displayMode, throwOnError: true });
    } catch {
      try {
        html = katex.renderToString(tex, { ...OPTIONS, displayMode, throwOnError: false });
      } catch {
        html = "";
      }
    }
    if (drawn.size >= 256) drawn.delete(drawn.keys().next().value!);
    drawn.set(key, html);
  }
  return html;
}

/**
 * A formula as KaTeX's HTML. It is `undefined` until KaTeX is here, and an
 * empty string when KaTeX cannot draw the formula at all: show the TeX then.
 */
export function useFormula(tex: string, displayMode: boolean): string | undefined {
  useSyncExternalStore(whenLoaded, isLoaded);
  return draw(tex, displayMode);
}
