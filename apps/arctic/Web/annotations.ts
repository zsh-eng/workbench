// Highlights and notes in the reader and on websites, for Arctic on iPhone
// and Mac. Built to Resources/annotations.js (`bun run build:arctic-web`).
//
// This API runs only in WebKit's app-owned content world. Reader marks its
// cleaned article as #reader-content. On a website the article root is the page
// body, or Unwall's same-origin article frame, which can load after the page.
// Quotes use DOM text (UTF-16) so native selection and cached HTML share offsets.
import {
  find,
  locate,
  quoteOf,
  rangeAt,
  textOf,
  type Quote,
  type TextNodes,
} from "./anchor";
import {
  COLOURS,
  createInk,
  INK_CLASS,
  inkable,
  type Colour,
  type Ink,
  type Passage,
} from "./ink";

type Record = {
  id: string;
  quote?: Quote | null;
  isHighlighted?: boolean;
  colour?: string;
};

type Messages = {
  arcticAnnotationTap?: { postMessage(message: unknown): void };
  arcticReadingActivity?: { postMessage(message: unknown): void };
};

declare global {
  var arcticAnnotations: unknown;
  var webkit: { messageHandlers?: Messages } | undefined;
}

/** A passage gone to from Notes is drawn on again once the sheet has gone. */
const RETRACE_DELAY_MS = 300;

(() => {
  if (globalThis.arcticAnnotations) return;
  const reader = document.getElementById("reader-content");
  const rootElement = (): Element => {
    if (reader) return reader;
    const frame = document.querySelector<HTMLIFrameElement>(
      'iframe[title="Article content"]',
    );
    return frame?.contentDocument?.body ?? document.body;
  };
  const css = `
    :root { --annotation-yellow: rgba(245,199,64,.38); --annotation-sage: rgba(75,171,111,.24);
      --annotation-rose: rgba(229,104,140,.24); --annotation-blue: rgba(56,164,209,.24); }
    :root[data-theme="Ink"], :root[data-theme="Night"] {
      --annotation-yellow: rgba(245,199,64,.30); --annotation-sage: rgba(99,200,134,.30);
      --annotation-rose: rgba(241,137,166,.30); --annotation-blue: rgba(102,197,234,.30); }
    /* A stroke's felt streaks let paper through, so on a light page its ink is
       a little stronger than a flat highlight's. */
    :root { --annotation-ink-yellow: rgba(245,199,64,.5); --annotation-ink-sage: rgba(75,171,111,.32);
      --annotation-ink-rose: rgba(229,104,140,.32); --annotation-ink-blue: rgba(56,164,209,.32); }
    :root[data-theme="Ink"], :root[data-theme="Night"] {
      --annotation-ink-yellow: var(--annotation-yellow); --annotation-ink-sage: var(--annotation-sage);
      --annotation-ink-rose: var(--annotation-rose); --annotation-ink-blue: var(--annotation-blue); }
    ${COLOURS.map(
      (colour) => `::highlight(arctic-${colour}) {
      background-color: var(--annotation-${colour}); color: inherit;
    } mark[data-arctic-highlight="${colour}"] {
      background: var(--annotation-${colour}); color: inherit;
    }`,
    ).join("\n")}
    .${INK_CLASS} { transition: filter .15s ease; }
    .${INK_CLASS}[data-deep] { filter: brightness(.92) saturate(1.2); }
    :root:is([data-theme="Ink"], [data-theme="Night"]) .${INK_CLASS}[data-deep] { filter: brightness(1.35); }
    @media (prefers-color-scheme: dark) {
      :root:not([data-theme]) .${INK_CLASS}[data-deep] { filter: brightness(1.35); }
    }
  `;
  let resolved = new Map<string, Quote>();
  let hitRanges: { id: string; range: Range }[] = [];
  let documentToken = "";
  let focused = "";
  let revealing = false;
  let painted: (Window & typeof globalThis) | null = null;
  let flat = 0;
  // Only trusted input is activity. Scroll/layout events also come from image
  // loading, position restoration and Show passage, so they do not count.
  // UIKit reports real drags separately; leave WebKit touch recognition alone.
  let lastActivity = -Infinity;
  const activity = (event: Event) => {
    if (!event.isTrusted || !documentToken || document.hidden) return;
    const now = performance.now();
    if (now - lastActivity < 1000) return;
    lastActivity = now;
    globalThis.webkit?.messageHandlers?.arcticReadingActivity?.postMessage(
      documentToken,
    );
  };
  const colourOf = (record: Record): Colour =>
    COLOURS.includes(record.colour as Colour)
      ? (record.colour as Colour)
      : "yellow";

  // Reader's passages are a highlighter's strokes, under the text, made once
  // the first passages are drawn. A website's keep flat colour: its own
  // backgrounds could cover anything under its text.
  let ink: Ink | undefined;
  function inkFor(root: Element) {
    if (ink) return ink;
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    Object.assign(layer.style, {
      position: "absolute",
      left: "0",
      top: "0",
      width: "100%",
      height: "0",
      zIndex: "-1",
      pointerEvents: "none",
      userSelect: "none",
    });
    document.body.append(layer);
    ink = createInk(layer, root, (colour) => `var(--annotation-ink-${colour})`);
    return ink;
  }

  function focus(id: string) {
    focused = id;
    ink?.focus(id || undefined);
  }
  function notify(id = "") {
    if (!id && !focused) return;
    focus(id);
    globalThis.webkit?.messageHandlers?.arcticAnnotationTap?.postMessage({
      id,
      token: documentToken,
    });
  }
  // Each document gets the paint styles and listeners once: Reader's own, a
  // website's, or an Unwall frame that loads after its page.
  const prepared = new WeakSet<Document>();
  function prepare(doc: Document) {
    if (prepared.has(doc)) return;
    prepared.add(doc);
    const win = doc.defaultView!;
    const style = doc.createElement("style");
    style.textContent = css;
    (doc.head ?? doc.documentElement).append(style);
    for (const name of ["click", "keydown"]) {
      doc.addEventListener(name, activity, { passive: true, capture: true });
    }
    // CSS highlights have no DOM element. Hit-test the cached ranges only on tap,
    // never on scroll or in the rendering loop. Last-painted overlap wins.
    doc.addEventListener("click", (event) => {
      const target = event.target as Element | null;
      if (
        !rootElement().contains(target) ||
        !win.getSelection()?.isCollapsed ||
        target?.closest?.("a")
      ) {
        notify();
        return;
      }
      for (const { id, range } of [...hitRanges].reverse()) {
        if (
          [...range.getClientRects()].some(
            (rect) =>
              event.clientX >= rect.left &&
              event.clientX <= rect.right &&
              event.clientY >= rect.top &&
              event.clientY <= rect.bottom,
          )
        ) {
          event.preventDefault();
          notify(id);
          return;
        }
      }
      notify();
    });
    doc.addEventListener("selectionchange", () => {
      // A fresh selection supersedes the focused saved passage. Collapsing the
      // selection after Highlight must not dismiss its newly opened controls.
      if (!win.getSelection()?.isCollapsed) notify();
    });
    win.addEventListener(
      "scroll",
      () => {
        if (!revealing) notify();
      },
      { passive: true },
    );
  }
  prepare(document);
  const current = () => {
    const root = rootElement();
    prepare(root.ownerDocument);
    return root;
  };
  function unwrap(root: Element) {
    for (const mark of root.querySelectorAll("mark[data-arctic-highlight]")) {
      mark.replaceWith(...mark.childNodes);
    }
    root.normalize();
  }
  function fallbackMark(
    root: Element,
    { nodes }: TextNodes,
    intervals: [number, number, Colour][],
  ) {
    // Partition each text node at every boundary. Later records win overlaps,
    // and adjacent runs of the same colour merge without nested DOM wrappers.
    for (const item of nodes) {
      const pieces = intervals
        .map(
          ([start, end, colour]) =>
            [
              Math.max(0, start - item.start),
              Math.min(item.node.length, end - item.start),
              colour,
            ] as const,
        )
        .filter(([start, end]) => end > start);
      const boundaries = [
        ...new Set(pieces.flatMap(([start, end]) => [start, end])),
      ].sort((a, b) => a - b);
      const merged: [number, number, Colour][] = [];
      for (let i = 0; i + 1 < boundaries.length; i++) {
        const start = boundaries[i]!;
        const end = boundaries[i + 1]!;
        const owner = [...pieces]
          .reverse()
          .find((piece) => piece[0] <= start && piece[1] >= end);
        if (!owner) continue;
        const previous = merged[merged.length - 1];
        if (previous && previous[1] === start && previous[2] === owner[2])
          previous[1] = end;
        else merged.push([start, end, owner[2]]);
      }
      for (const [start, end, colour] of merged.reverse()) {
        const selected = item.node.splitText(start);
        selected.splitText(end - start);
        const mark = root.ownerDocument.createElement("mark");
        mark.dataset.arcticHighlight = colour;
        selected.replaceWith(mark);
        mark.append(selected);
      }
    }
  }
  function clearPaint(win: (Window & typeof globalThis) | null) {
    // Empty replacement Highlight objects can leave old pixels painted in
    // WebKit even when their registry size is zero. Invalidate the old ranges
    // and remove their entries before resolving and registering the new ones.
    for (const colour of COLOURS) {
      const name = "arctic-" + colour;
      win?.CSS?.highlights?.get(name)?.clear();
      win?.CSS?.highlights?.delete(name);
    }
  }
  // Ranges in a frame measure from the frame; the native host measures the page.
  const shiftOf = (root: Element) =>
    root.ownerDocument === document
      ? { x: 0, y: 0 }
      : root.ownerDocument.defaultView!.frameElement!.getBoundingClientRect();
  globalThis.arcticAnnotations = {
    // A mirror of native focus, including creation and Show passage. This lets
    // ordinary text selection avoid unnecessary messages to the SwiftUI host.
    setFocused(id: string, token: string) {
      if (token === documentToken) focus(id);
    },
    clearSelection() {
      rootElement()
        .ownerDocument.defaultView?.getSelection()
        ?.removeAllRanges();
    },
    selection() {
      const root = current();
      const selection = root.ownerDocument.defaultView?.getSelection();
      if (!selection?.rangeCount || selection.isCollapsed) return null;
      return quoteOf(root, selection.getRangeAt(0));
    },
    render(records: Record[], token = "") {
      // A passage added or removed in the same document moves; a new one does not.
      const sameDocument = token === documentToken;
      documentToken = token;
      const root = current();
      const win = root.ownerDocument.defaultView!;
      if (painted && painted !== win) clearPaint(painted);
      clearPaint(win);
      painted = win;
      unwrap(root);
      const content = textOf(root);
      const ranges = new Map<Colour, Range[]>(
        COLOURS.map((colour) => [colour, []]),
      );
      const intervals: [number, number, Colour][] = [];
      const inked: Passage[] = [];
      const missing: string[] = [];
      hitRanges = [];
      resolved = new Map();
      for (const record of records) {
        if (!record.quote) continue; // Article notes have no DOM anchor or paint.
        const start = locate(content.text, record.quote);
        const end = start + record.quote.exact.length;
        const range = start < 0 ? null : rangeAt(root, content, start, end);
        if (!range) {
          missing.push(record.id);
          continue;
        }
        resolved.set(record.id, record.quote);
        hitRanges.push({ id: record.id, range });
        if (!record.isHighlighted) continue;
        const colour = colourOf(record);
        if (reader && inkable(range)) {
          inked.push({ id: record.id, colour, range });
          continue;
        }
        ranges.get(colour)!.push(range);
        intervals.push([start, end, colour]);
      }
      flat = intervals.length;
      const Paint = (win as unknown as { Highlight?: typeof Highlight })
        .Highlight;
      if (win.CSS?.highlights && Paint) {
        for (const colour of COLOURS) {
          const paint = ranges.get(colour)!;
          if (paint.length)
            win.CSS.highlights.set("arctic-" + colour, new Paint(...paint));
        }
      } else if (intervals.length) {
        fallbackMark(root, content, intervals);
        // splitText moves live Range boundaries: rebuild after fallback wrapping.
        const rebuilt = textOf(root);
        hitRanges = [...resolved].flatMap(([id, quote]) => {
          const range = find(root, rebuilt, quote);
          return range ? [{ id, range }] : [];
        });
        const fresh = new Map(hitRanges.map(({ id, range }) => [id, range]));
        for (const passage of inked)
          passage.range = fresh.get(passage.id) ?? passage.range;
      }
      if (reader && (inked.length || ink))
        inkFor(root).draw(inked, sameDocument);
      return missing;
    },
    /** How many passages are painted: as strokes, or in flat colour. */
    painted() {
      return flat + (ink?.size ?? 0);
    },
    bounds(id: string) {
      const range = hitRanges.find((item) => item.id === id)?.range;
      if (!range) return null;
      const rect = range.getBoundingClientRect();
      const shift = shiftOf(rootElement());
      return {
        x: rect.x + shift.x,
        y: rect.y + shift.y,
        width: rect.width,
        height: rect.height,
      };
    },
    reveal(id: string) {
      const quote = resolved.get(id);
      if (!quote) return false;
      const root = current();
      const range = find(root, textOf(root), quote);
      if (!range) return false;
      const distance = () =>
        range.getBoundingClientRect().top +
        shiftOf(root).y -
        window.innerHeight * 0.3;
      // Let this programmatic jump settle before treating scroll as dismissal.
      revealing = true;
      window.scrollTo({
        top: Math.max(0, window.scrollY + distance()),
        behavior: "instant",
      });
      // An Unwall frame may scroll on its own instead of the page.
      if (root.ownerDocument !== document && Math.abs(distance()) > 1) {
        root.ownerDocument.defaultView!.scrollBy({
          top: distance(),
          behavior: "instant",
        });
      }
      requestAnimationFrame(() =>
        requestAnimationFrame(() => {
          revealing = false;
        }),
      );
      ink?.retrace(id, RETRACE_DELAY_MS);
      return true;
    },
  };
})();
