import { ThreadFiles } from "@/v2/primitives/markdown/ThreadFile";
import { useContext, useCallback, useLayoutEffect, useState, type RefObject } from "react";
import { useDocumentEvent } from "@/v2/effects/use-event";

interface Passage {
  turnId: string;
  text: string;
  scrollTop: number;
  x: number;
  y: number;
  message: Element;
  offset: number;
  raw: string;
}

/** Keep the selected words, independent of the reply's growing Markdown. */
export function usePassage(view: RefObject<HTMLElement | null>, seq: number, enabled: boolean) {
  // A resolved file reference can replace selected inline code.
  const references = useContext(ThreadFiles);
  const [passage, setPassage] = useState<Passage | null>(null);
  const clear = useCallback(() => setPassage(null), []);
  useDocumentEvent("selectionchange", () => {
    const selection = window.getSelection();
    const box = view.current;
    if (!enabled || !box || !selection?.rangeCount || selection.isCollapsed) return clear();
    const range = selection.getRangeAt(0);
    const node = range.commonAncestorContainer;
    const element = node instanceof Element ? node : node.parentElement;
    const message = element?.closest("[data-quote-source]");
    const turn = message?.closest<HTMLElement>("[data-turn-measure-id]");
    const turnId = turn?.dataset.turnMeasureId;
    if (!message || !turn || !turnId || !box.contains(turn)) return clear();
    const text = selection.toString().trim();
    const rect = range.getBoundingClientRect();
    if (!text || !rect.height) return clear();
    const bounds = box.getBoundingClientRect();
    const top = rect.top - bounds.top;
    const prefix = new Range();
    prefix.selectNodeContents(message);
    prefix.setEnd(range.startContainer, range.startOffset);
    setPassage({
      text,
      turnId,
      scrollTop: box.scrollTop,
      x: Math.max(48, Math.min(bounds.width - 48, rect.left + rect.width / 2 - bounds.left)),
      y: top >= 36 ? top - 36 : Math.min(bounds.height - 36, rect.bottom - bounds.top + 8),
      message,
      offset: prefix.toString().length,
      raw: range.toString(),
    });
  });
  useDocumentEvent("keydown", (event) => {
    if (event.key === "Escape" && passage) {
      event.preventDefault();
      clear();
    }
  });

  // Markdown may replace a text node as emphasis or a link completes.
  // Restore the same span in the same message before paint. Never search
  // for another occurrence of the words or change a selection elsewhere.
  useLayoutEffect(() => {
    if (!passage) return;
    const { offset, raw } = passage;
    let message = passage.message;
    const box = view.current;
    if (!box) return;
    // The host gives the committed reply a new block and sometimes a new turn ID.
    // A selection can follow only the live tail into the final assistant reply.
    if (!message.isConnected && message.getAttribute("data-quote-source") === "live") {
      const replies = box.querySelectorAll('[data-role="assistant"] [data-quote-source]');
      const last = replies.item(replies.length - 1);
      if (!last) return;
      message = last;
    }
    const selection = window.getSelection();
    if (
      !selection ||
      !message.isConnected ||
      !message.checkVisibility() ||
      (selection.anchorNode &&
        !message.contains(selection.anchorNode) &&
        (!selection.isCollapsed ||
          !box.contains(selection.anchorNode) ||
          passage.message.isConnected)) ||
      selection.toString().trim() === passage.text
    )
      return;
    if (!raw || message.textContent.slice(offset, offset + raw.length) !== raw) return;
    const walker = document.createTreeWalker(message, NodeFilter.SHOW_TEXT);
    const range = new Range();
    let at = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const next = at + (node.nodeValue?.length ?? 0);
      if (at <= offset && offset < next) range.setStart(node, offset - at);
      if (next >= offset + raw.length) {
        range.setEnd(node, offset + raw.length - at);
        selection.removeAllRanges();
        selection.addRange(range);
        break;
      }
      at = next;
    }
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- seq signals a change to the selected DOM text.
  }, [seq, references, passage, view]);

  return { passage, clear };
}
