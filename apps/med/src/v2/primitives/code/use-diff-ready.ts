import { getHighlighterIfLoaded, type FileDiffMetadata } from "@pierre/diffs";
import { useCallback, useLayoutEffect, useState } from "react";
import { CODE_THEMES } from "@/v2/theme/code";

function selected(element: Element) {
  const selection = element.ownerDocument.getSelection();
  return selection && !selection.isCollapsed && selection.containsNode(element, true);
}

/** Never take selected text away while the reader is copying it. Only
 * listen for selection changes if there was a selection at handover. */
export function useDiffReady(file: FileDiffMetadata) {
  const [state, setState] = useState<boolean | Element>(
    () => !file.hunks.length || Boolean(getHighlighterIfLoaded({ theme: CODE_THEMES })),
  );
  const drawn = useCallback((host: HTMLElement) => {
    if (!host.shadowRoot?.querySelector("[data-line]")) return;
    const plain = host
      .closest('[data-slot="diff-lines"]')
      ?.querySelector('[data-slot="plain-diff"]');
    setState(plain && selected(plain) ? plain : true);
  }, []);
  useLayoutEffect(() => {
    if (typeof state === "boolean") return;
    const check = () => {
      if (!selected(state)) setState(true);
    };
    check();
    const doc = state.ownerDocument;
    doc.addEventListener("selectionchange", check);
    return () => doc.removeEventListener("selectionchange", check);
  }, [state]);
  return { painted: state === true, drawn };
}
