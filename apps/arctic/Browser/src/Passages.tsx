import { Popover } from "@base-ui/react/popover";
import {
  computeKeyboardDockLift,
  useInteractiveKeyboardDismiss,
  useSmoothKeyboard,
} from "@workbench/elements/keyboard";
import {
  ArrowUp,
  Check,
  Copy,
  Share,
  NotebookPen,
  Palette,
  PencilLine,
  StickyNote,
  Trash2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal, flushSync } from "react-dom";
import { createInk, type Ink } from "@workbench/arctic-web/ink";
import { getSelectedRange } from "@zsh-eng/text-highlighter";
import {
  InkSwatches,
  useSelectionAction,
  type InkSwatch,
} from "@zsh-eng/text-highlighter/react";
import { ArcticStreamNotebook } from "./ArcticStreamNotebook";
import {
  COLOURS,
  clearPaint,
  editAnnotation,
  inkPassages,
  newAnnotation,
  paintFlat,
  passageAt,
  quoteOf,
  readAnnotations,
  resolve,
  saveAnnotation,
  type Quote,
  type Annotation,
  type Colour,
} from "./annotations";
import type { Article } from "./articles";
import { reportError, showToast, useDerived, useSession } from "./state";
import { useCompact } from "./surface";
import { Tip } from "./ui";
import { Margin, useMarginRoom } from "./Margin";
import { SharePassage, type Sharing } from "./SharePassage";
import { contextOf } from "./passageImage";
import type { Footnote } from "./typeset";

/** The account's passages and notes, for one article or all, oldest first. */
export function useAnnotations(articleURL?: string) {
  const annotations = useDerived(useSession().annotations, readAnnotations);
  return useMemo(
    () =>
      annotations
        .filter((item) => !articleURL || item.articleURL === articleURL)
        .sort((a, b) => a.createdAt - b.createdAt),
    [annotations, articleURL],
  );
}

type Bar =
  | { mode: "selection"; range: Range; copyOnly?: boolean }
  | { mode: "passage"; id: string; note: boolean; tools?: boolean };

const INK_SOLID: Record<Colour, string> = {
  yellow: "#e9b520",
  sage: "#4bab6f",
  rose: "#e5688c",
  blue: "#38a4d1",
};

/** A passage gone to is drawn on again once the notes have closed. */
const RETRACE_DELAY_MS = 300;
const TOOLS_SELECTOR = ".passage-bar, .arctic-island";

const ARCTIC_SWATCHES: readonly InkSwatch<Colour>[] = COLOURS.map((colour) => ({
  id: colour,
  color: `var(--hl-swatch-${colour})`,
}));

/**
 * Highlights in the text, drawn as a highlighter's strokes in `ink`, a layer
 * under the text (`@workbench/arctic-web/ink`). Selecting text offers the
 * colours, a note and Copy; selecting a highlight offers the same for it, and
 * Remove, and deepens its ink. `reveal` scrolls to a passage and draws it on
 * again.
 */
type PassageProps = {
  article: Pick<Article, "url">;
  prose: RefObject<HTMLDivElement | null>;
  ink: RefObject<HTMLDivElement | null>;
  ready: boolean;
  reveal?: { id: string };
  footnotes: Footnote[];
};

export function Passages(props: PassageProps) {
  const session = useSession();
  const annotations = useAnnotations(props.article.url);
  return (
    <PassageLayer
      {...props}
      annotations={annotations}
      save={(item) => saveAnnotation(session, item)}
      edit={(item, fields) => editAnnotation(session, item, fields)}
    />
  );
}

/** The study and the synced reader share selection, ink and editing.
 * Only the caller knows where the annotations are stored. */
export function PassageLayer({
  article,
  prose,
  ink,
  ready,
  reveal,
  footnotes,
  annotations,
  save,
  edit,
  marginRoom,
  portal,
  project,
}: PassageProps & {
  annotations: Annotation[];
  /** A publisher selection must also identify a unique saved passage. */
  project?: (quote: Quote) => Quote | null;
  save: (item: Annotation) => Promise<void>;
  edit: (item: Annotation, fields: Partial<Annotation>) => Promise<void>;
  marginRoom?: boolean;
  /** Keep controls inside the extension's isolated page overlay. */
  portal?: HTMLElement;
}) {
  // Where each passage is in the text: state for rendering, a ref for events.
  const [resolved, setResolved] = useState(() => new Map<string, Range>());
  const ranges = useRef(resolved);
  const [sharing, setSharing] = useState<Sharing>();
  const [bar, setBar] = useState<Bar | null>(null);
  const [pendingPassage, setPendingPassage] = useState<{
    item: Annotation;
    range: Range;
  } | null>(null);
  const [focus, setFocus] = useState<string>();
  const mobileComposerInputRef = useRef<HTMLTextAreaElement>(null);
  const pen = useRef<Ink | null>(null);
  // In a wide window notes sit in the margin (Margin.tsx), and the bar
  // opens a passage's card there instead of a field of its own.
  const small = useCompact();
  const compact = !portal && small;
  const regularRoom = useMarginRoom();
  const roomy = (marginRoom ?? regularRoom) && !compact;
  const [editing, setEditing] = useState<string>();
  const [hovered, setHovered] = useState<string>();
  const [sheet, setSheet] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    setSheet(
      ready ? (prose.current?.closest<HTMLElement>(".article") ?? null) : null,
    );
  }, [ready, prose]);

  // One pen for each article: the passages it opens with are shown as they
  // are, and only those added or removed later move. Making the pen (its
  // paper grain and strokes) takes a frame or more, so the text shows first
  // and the pen follows when the page is idle.
  const [penMade, setPenMade] = useState(0);
  useEffect(() => {
    const layer = ink.current;
    const root = prose.current;
    if (!ready || !layer || !root) return;
    let created: Ink | null = null;
    const make = () => {
      created = createInk(layer, root, (colour) => `var(--hl-ink-${colour})`);
      pen.current = created;
      setPenMade((count) => count + 1);
    };
    const idle = typeof requestIdleCallback === "function";
    const handle = idle
      ? requestIdleCallback(make, { timeout: 250 })
      : Number(setTimeout(make, 60));
    return () => {
      if (idle) cancelIdleCallback(handle);
      else clearTimeout(handle);
      created?.destroy();
      pen.current = null;
    };
  }, [ready, ink, prose, article.url]);

  useLayoutEffect(() => {
    const root = prose.current;
    if (!ready || !root) return;
    const next = resolve(root, annotations);
    ranges.current = next;
    setResolved(next);
    // The publisher owns its document's CSS highlight registry. Keep
    // even code and table selections inside the closed extension layer.
    pen.current?.draw(inkPassages(annotations, next, !!portal));
    if (!portal) paintFlat(annotations, next, focus);
  }, [ready, annotations, focus, prose, penMade, portal]);
  useEffect(() => (portal ? undefined : clearPaint), [portal]);

  // The passage gone to, pointed at in the margin, being written about, or
  // whose bar is open, deepens.
  const deep =
    focus ??
    hovered ??
    editing ??
    (bar?.mode === "passage" ? bar.id : undefined);
  useLayoutEffect(() => pen.current?.focus(deep), [deep, penMade]);

  // Resolve the jump before reading position tracking samples the page.
  useLayoutEffect(() => {
    if (!reveal || !ready) return;
    const range = ranges.current.get(reveal.id);
    if (!range) {
      showToast("This passage is not in this copy of the article.");
      return;
    }
    const top = range.getBoundingClientRect().top;
    window.scrollTo({
      top: Math.max(0, window.scrollY + top - innerHeight * 0.3),
      behavior: "instant",
    });
    pen.current?.retrace(reveal.id, RETRACE_DELAY_MS);
    setFocus(reveal.id);
    const timer = setTimeout(() => setFocus(undefined), 1600);
    return () => clearTimeout(timer);
  }, [reveal, ready]);

  // Reads a DOM Range if it lies inside the article prose and has text.
  const readSelectionRange = useCallback(
    (selected: Range | null): Range | null => {
      const root = prose.current;
      if (!root || !selected) return null;
      if (
        !root.contains(selected.commonAncestorContainer) ||
        !selected.toString().trim()
      )
        return null;
      return selected.cloneRange();
    },
    [prose],
  );

  // Actions (Highlight, Note, Copy) read the live selection at capture-phase
  // pointerdown (or on demand for keyboard actions), never the debounced bar
  // range, which only shows and positions the bar.
  const takeSelectionRange = useSelectionAction(
    portal ? "arctic-tools" : TOOLS_SELECTOR,
    readSelectionRange,
    ready,
  );

  // Native touch selection can take over a long press without delivering
  // pointerup or pointercancel. Its handles may then send selectionchange
  // alone. Only a mouse drag should wait for release.
  useEffect(() => {
    if (!ready) return;
    let mouseDrag = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      const next = readSelectionRange(getSelectedRange());
      if (!next) {
        setBar((current) => (current?.mode === "selection" ? null : current));
        return;
      }
      const quote = project && prose.current && quoteOf(prose.current, next);
      const copyOnly = !!project && !(quote && project(quote));
      setBar({ mode: "selection", range: next, copyOnly });
    };
    const changed = () => {
      clearTimeout(timer);
      if (!mouseDrag) timer = setTimeout(check, 160);
    };
    const down = (event: PointerEvent) => {
      mouseDrag =
        event.pointerType === "mouse" &&
        event.button === 0 &&
        event.target instanceof Node &&
        !!prose.current?.contains(event.target);
      if (mouseDrag) clearTimeout(timer);
    };
    const release = () => {
      if (!mouseDrag) return;
      mouseDrag = false;
      clearTimeout(timer);
      timer = setTimeout(check, 10);
    };
    const move = (event: PointerEvent) => {
      // A mouse may have been released outside the browser window.
      if (mouseDrag && !(event.buttons & 1)) release();
    };
    const controller = new AbortController();
    const options = { capture: true, signal: controller.signal };
    if (portal) changed();
    document.addEventListener("selectionchange", changed, options);
    document.addEventListener("pointerdown", down, options);
    window.addEventListener("pointermove", move, options);
    window.addEventListener("pointerup", release, options);
    window.addEventListener("pointercancel", release, options);
    window.addEventListener("keydown", release, options);
    window.addEventListener("blur", release, { signal: controller.signal });
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [ready, readSelectionRange, prose, portal, project]);

  // A click on a highlight selects it; a click elsewhere closes its bar.
  useEffect(() => {
    const root = prose.current;
    if (!ready || !root) return;
    const click = (event: MouseEvent) => {
      if (!getSelection()?.isCollapsed) return;
      if ((event.target as Element).closest("a")) return;
      const id = passageAt(ranges.current, event.clientX, event.clientY);
      setBar(id ? { mode: "passage", id, note: false } : null);
    };
    const outside = (event: PointerEvent) => {
      const target =
        event.target instanceof Element
          ? event.target
          : event.target instanceof Node
            ? event.target.parentElement
            : null;
      if (
        target &&
        target !== (portal?.getRootNode() as ShadowRoot | undefined)?.host &&
        !target.closest(TOOLS_SELECTOR) &&
        !root.contains(target)
      )
        setBar((current) => (current?.mode === "passage" ? null : current));
    };
    root.addEventListener("click", click);
    document.addEventListener("pointerdown", outside);
    return () => {
      root.removeEventListener("click", click);
      document.removeEventListener("pointerdown", outside);
    };
  }, [ready, prose, portal]);

  // Escape closes the bar before the reader sees it.
  const open = bar !== null;
  useEffect(() => {
    if (!open) return;
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopImmediatePropagation();
      event.preventDefault();
      setBar(null);
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  }, [open]);

  // H highlights the selection.
  useEffect(() => {
    const key = (event: KeyboardEvent) => {
      if (
        (portal && !event.isTrusted) ||
        event.key.toLowerCase() !== "h" ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      )
        return;
      if (
        (event.target as Element).closest("input, textarea, [contenteditable]")
      )
        return;
      if (bar?.mode === "passage") return;
      if (!readSelectionRange(getSelectedRange())) return;
      event.preventDefault();
      void highlight("yellow");
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const passage =
    bar?.mode === "passage"
      ? (annotations.find((item) => item.id === bar.id) ??
        (pendingPassage?.item.id === bar.id ? pendingPassage.item : undefined))
      : undefined;

  async function highlight(colour: Colour, note = false) {
    const root = prose.current;
    if (bar?.mode === "passage" || !root) return;
    const selected = takeSelectionRange();
    if (!selected) {
      setBar((current) => (current?.mode === "selection" ? null : current));
      return;
    }
    const quote = quoteOf(root, selected);
    if (!quote) return;
    // The publisher may have changed since the toolbar appeared. Check
    // again before clearing the live selection or opening a note.
    const target = project ? project(quote) : quote;
    if (!target) {
      setBar({ mode: "selection", range: selected, copyOnly: true });
      return;
    }
    getSelection()?.removeAllRanges();
    // The same passage again changes its colour.
    const same = annotations.find(
      (item) =>
        item.quote?.exact === quote.exact && item.quote.start === quote.start,
    );
    if (same) {
      if (note && roomy) {
        setBar(null);
        setEditing(same.id);
      } else if (note && compact) {
        flushSync(() => setBar({ mode: "passage", id: same.id, note: true }));
        mobileComposerInputRef.current?.focus({ preventScroll: true });
      } else setBar(note ? { mode: "passage", id: same.id, note: true } : null);
      await edit(same, {
        colour,
        isHighlighted: true,
      }).catch(reportError);
      return;
    }
    const created = newAnnotation(article.url, { quote: target, colour });
    if (note && roomy) {
      setBar(null);
      setEditing(created.id);
    } else if (note && compact) {
      // Keep the passage & range available synchronously so iOS Safari opens
      // the software keyboard within the tap event while IndexedDB writes.
      flushSync(() => {
        setPendingPassage({ item: created, range: selected });
        setBar({ mode: "passage", id: created.id, note: true });
      });
      mobileComposerInputRef.current?.focus({ preventScroll: true });
    } else
      setBar(note ? { mode: "passage", id: created.id, note: true } : null);
    try {
      await save(created);
    } catch (error) {
      reportError(error);
    } finally {
      setPendingPassage((cur) => (cur?.item.id === created.id ? null : cur));
    }
  }

  async function remove(item: Annotation) {
    setBar(null);
    try {
      await edit(item, { deletedAt: Date.now() });
    } catch (error) {
      reportError(error);
      return;
    }
    const noun = item.note ? "note" : "highlight";
    showToast(
      (count) =>
        count === 1
          ? `${item.note ? "Note" : "Highlight"} removed`
          : `${count} ${noun}s removed`,
      {
        label: "Undo",
        run: () =>
          void save({
            ...item,
            updatedAt: Date.now(),
          }).catch(reportError),
        done: "Restored",
      },
      { key: `remove-${noun}` },
    );
  }

  const range =
    bar?.mode === "selection"
      ? bar.range
      : bar?.mode === "passage"
        ? (resolved.get(bar.id) ??
          (pendingPassage?.item.id === bar.id
            ? pendingPassage.range
            : undefined))
        : undefined;
  const showBar = !!bar && !!range && (bar.mode !== "passage" || !!passage);
  const readCopyText = () =>
    bar?.mode === "selection"
      ? (takeSelectionRange()?.toString() ?? "")
      : (passage?.quote?.exact ?? "");
  const shareButton = !portal && passage?.quote && range && (
    <button
      type="button"
      className="icon-button"
      aria-label="Share passage"
      onClick={() => {
        setSharing({
          exact: passage.quote!.exact,
          context: async () => contextOf(range),
        });
        setBar(null);
      }}
    >
      <Share size={17} />
    </button>
  );
  return (
    <>
      {sharing && (
        <SharePassage source={sharing} close={() => setSharing(undefined)} />
      )}
      {!portal && (
        <Minimap
          prose={prose}
          ready={ready}
          passages={annotations.filter((item) => resolved.has(item.id))}
          ranges={resolved}
        />
      )}
      {roomy && sheet && (
        <Margin
          article={sheet}
          passages={annotations}
          footnotes={footnotes}
          ranges={resolved}
          active={bar?.mode === "passage" ? bar.id : undefined}
          editing={editing}
          onActivate={(id) => {
            setBar(null);
            setEditing(id);
          }}
          onSave={(item, note) => void edit(item, { note }).catch(reportError)}
          onRemove={(item) => void remove(item)}
          onDone={() => setEditing(undefined)}
          onHover={setHovered}
        />
      )}
      {showBar &&
        createPortal(
          compact ? (
            <MobilePassageIsland
              // Each composer owns its draft, including when a tap takes
              // the reader straight from editing to another highlight.
              key={bar.mode === "passage" && bar.note ? bar.id : "tools"}
              bar={bar}
              passage={passage}
              text={readCopyText}
              share={shareButton}
              inputRef={mobileComposerInputRef}
              onHighlight={(colour) =>
                passage
                  ? void edit(passage, {
                      colour,
                      isHighlighted: true,
                    }).catch(reportError)
                  : void highlight(colour)
              }
              onOpenComposer={() => {
                if (passage) {
                  flushSync(() =>
                    setBar({ mode: "passage", id: passage.id, note: true }),
                  );
                  const input = mobileComposerInputRef.current;
                  if (input) {
                    input.focus({ preventScroll: true });
                    const end = input.value.length;
                    input.setSelectionRange(end, end);
                  }
                } else {
                  void highlight("yellow", true);
                }
              }}
              onShowTools={() => {
                if (passage) {
                  setBar({
                    mode: "passage",
                    id: passage.id,
                    note: false,
                    tools: true,
                  });
                }
              }}
              onSaveNote={async (noteText, silent = false) => {
                if (!passage) return false;
                const hadNote = Boolean(passage.note.trim());
                try {
                  await edit(passage, { note: noteText });
                } catch (error) {
                  reportError(error);
                  return false;
                }
                if (!silent) {
                  setBar(null);
                  showToast(
                    noteText
                      ? hadNote
                        ? "Note updated"
                        : "Saved to notebook"
                      : "Note cleared",
                    undefined,
                    { brief: true },
                  );
                }
                return true;
              }}
              onRemove={() => passage && void remove(passage)}
              onClose={() => setBar(null)}
            />
          ) : bar.mode === "selection" && bar.copyOnly ? (
            <FloatingBar range={range}>
              <div className="passage-row">
                <span role="status">No match in saved copy</span>
                <CopyIconButton text={readCopyText} />
              </div>
            </FloatingBar>
          ) : (
            <FloatingBar range={range}>
              <div className="passage-row">
                <InkSwatches
                  swatches={ARCTIC_SWATCHES}
                  label="Highlight colour"
                  className="colours"
                  buttonClassName="colour"
                  keepSelection
                  isChosen={(colour) =>
                    Boolean(
                      passage?.isHighlighted &&
                      (passage.colour ?? "yellow") === colour,
                    )
                  }
                  nameOf={(colour) => `Highlight ${colour}`}
                  onChoose={(colour) =>
                    passage
                      ? void edit(passage, {
                          colour,
                          isHighlighted: true,
                        }).catch(reportError)
                      : void highlight(colour)
                  }
                />
                <span className="passage-rule" />
                {/* A publisher can observe composed key events across a closed
                    shadow root. Notes are edited inside Arctic view only. */}
                {!portal && (
                  <Tip label={passage?.note ? "Edit note" : "Add a note"}>
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Note"
                      aria-expanded={bar.mode === "passage" && bar.note}
                      onPointerDown={(event) => event.preventDefault()}
                      onClick={() => {
                        if (passage && roomy) {
                          setBar(null);
                          setEditing(passage.id);
                        } else if (passage)
                          setBar({
                            mode: "passage",
                            id: passage.id,
                            note: !(bar.mode === "passage" && bar.note),
                          });
                        else void highlight("yellow", true);
                      }}
                    >
                      <StickyNote size={17} />
                    </button>
                  </Tip>
                )}
                <CopyIconButton text={readCopyText} />
                {shareButton}
                {passage && (
                  <Tip label="Remove">
                    <button
                      type="button"
                      className="icon-button"
                      aria-label="Remove"
                      onClick={() => void remove(passage)}
                    >
                      <Trash2 size={16} />
                    </button>
                  </Tip>
                )}
              </div>
              {!portal &&
                !roomy &&
                passage &&
                bar.mode === "passage" &&
                (bar.note || passage.note) && (
                  <NoteEditor
                    key={passage.id}
                    value={passage.note}
                    autoFocus={bar.mode === "passage" && bar.note}
                    onSave={(note, previous) =>
                      void edit({ ...passage, note: previous }, { note }).catch(
                        reportError,
                      )
                    }
                  />
                )}
            </FloatingBar>
          ),
          portal ?? document.body,
        )}
    </>
  );
}

/*
 * The article's marks along the window's edges, after Matter for Web's
 * annotations minimap: each passage on the right, each heading on the left,
 * where it falls in the text. A mark shows its words on hover and goes to
 * them on a click. The marks follow the page's height as it settles.
 */
function Minimap({
  prose,
  ready,
  passages,
  ranges,
}: {
  prose: RefObject<HTMLDivElement | null>;
  ready: boolean;
  passages: Annotation[];
  ranges: Map<string, Range>;
}) {
  const [layout, setLayout] = useState<{
    marks: { id: string; at: number; colour: string; text: string }[];
    heads: { at: number; text: string; element: HTMLElement }[];
  }>({ marks: [], heads: [] });
  useEffect(() => {
    const root = prose.current;
    if (!ready || !root) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const height = document.documentElement.scrollHeight;
      if (!height) return;
      const at = (top: number) => (top + window.scrollY) / height;
      setLayout({
        marks: passages.flatMap((passage) => {
          const range = ranges.get(passage.id);
          const rect = range?.getBoundingClientRect();
          if (!rect || (!rect.width && !rect.height)) return [];
          return [
            {
              id: passage.id,
              at: at(rect.top),
              colour: passage.colour ?? "yellow",
              text: passage.quote?.exact ?? passage.note,
            },
          ];
        }),
        heads: [...root.querySelectorAll<HTMLElement>("h2, h3")].map(
          (element) => ({
            at: at(element.getBoundingClientRect().top),
            text: element.textContent?.trim() ?? "",
            element,
          }),
        ),
      });
    };
    const request = () => {
      frame ||= requestAnimationFrame(measure);
    };
    measure();
    const resize = new ResizeObserver(request);
    resize.observe(root);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
    };
  }, [prose, ready, passages, ranges]);

  const go = (top: number) =>
    window.scrollTo({
      top: Math.max(0, top + window.scrollY - innerHeight * 0.3),
      behavior: "smooth",
    });
  if (!layout.marks.length && layout.heads.length < 2) return null;
  return createPortal(
    <>
      {layout.marks.length > 0 && (
        <div className="minimap minimap-passages" aria-label="Passages">
          {layout.marks.map((mark) => (
            <button
              key={mark.id}
              type="button"
              className="minimap-mark"
              data-colour={mark.colour}
              style={{ top: `${mark.at * 100}%` }}
              aria-label={mark.text}
              data-text={mark.text.slice(0, 140)}
              onClick={() => {
                const rect = ranges.get(mark.id)?.getBoundingClientRect();
                if (rect) go(rect.top);
              }}
            />
          ))}
        </div>
      )}
      {layout.heads.length >= 2 && (
        <div className="minimap minimap-heads" aria-label="Headings">
          {layout.heads.map((head, index) => (
            <button
              key={index}
              type="button"
              className="minimap-mark"
              style={{ top: `${head.at * 100}%` }}
              aria-label={head.text}
              data-text={head.text.slice(0, 80)}
              onClick={() => go(head.element.getBoundingClientRect().top)}
            />
          ))}
        </div>
      )}
    </>,
    document.body,
  );
}

/** Copy button with brief in-place checkmark feedback. */
function CopyIconButton({
  text,
  size = 16,
}: {
  text: string | (() => string);
  size?: number;
}) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(timerRef.current), []);
  return (
    <Tip label={copied ? "Copied" : "Copy"}>
      <button
        type="button"
        className="icon-button"
        aria-label="Copy"
        onPointerDown={(event) => event.preventDefault()}
        onClick={() => {
          const value = typeof text === "function" ? text() : text;
          if (!value) return;
          void navigator.clipboard.writeText(value).then(
            () => {
              setCopied(true);
              window.clearTimeout(timerRef.current);
              timerRef.current = window.setTimeout(
                () => setCopied(false),
                1400,
              );
            },
            () => showToast("Arctic could not copy the text."),
          );
        }}
      >
        {copied ? (
          <Check size={size} strokeWidth={2.4} />
        ) : (
          <Copy size={size} />
        )}
      </button>
    </Tip>
  );
}

/**
 * Liquid Glass Notes Island for compact / phone reading:
 * - Selection or bare highlight: ink swatches, Copy, Note, and Remove.
 * - Noted highlight: calm note card with Edit, Copy, Palette, Remove, Close.
 * - Composing: multiline glass composer locked smoothly to the keyboard via
 *   `@workbench/elements/keyboard`.
 */
function MobilePassageIsland({
  bar,
  passage,
  text,
  share,
  inputRef,
  onHighlight,
  onOpenComposer,
  onShowTools,
  onSaveNote,
  onRemove,
  onClose,
}: {
  bar: Bar;
  passage: Annotation | undefined;
  text: string | (() => string);
  share: ReactNode;
  inputRef: RefObject<HTMLTextAreaElement | null>;
  onHighlight: (colour: Colour) => void;
  onOpenComposer: () => void;
  onShowTools: () => void;
  onSaveNote: (note: string, silent?: boolean) => Promise<boolean>;
  onRemove: () => void;
  onClose: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [container, setContainer] = useState<HTMLElement | null>(null);
  const [safeBottomPx, setSafeBottomPx] = useState(14);
  // Follow incoming changes until this reader starts typing. Merely
  // opening the editor must never write an older note back on dismissal.
  const [localDraft, setDraft] = useState<string | null>(null);
  const draft = localDraft ?? passage?.note ?? "";
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const isCompose = bar.mode === "passage" && bar.note;
  const isComposeRef = useRef(isCompose);
  isComposeRef.current = isCompose;
  const explicitExitRef = useRef(false);
  const saveNoteRef = useRef(onSaveNote);
  saveNoteRef.current = onSaveNote;
  const showNoteCard =
    bar.mode === "passage" &&
    !bar.note &&
    !bar.tools &&
    Boolean(passage?.note.trim());

  const savedNoteRef = useRef(passage?.note ?? "");
  savedNoteRef.current = passage?.note ?? "";

  // Flush unsaved draft on accidental outside tap so typing is never silently lost.
  useEffect(
    () => () => {
      if (!isComposeRef.current || explicitExitRef.current) return;
      const next = draftRef.current.trim();
      if (next && next !== savedNoteRef.current.trim()) {
        void saveNoteRef.current(next, true);
      }
    },
    [],
  );

  useLayoutEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const pad = parseFloat(getComputedStyle(wrap).paddingBottom);
    if (Number.isFinite(pad) && pad > 0) setSafeBottomPx(Math.round(pad));
  }, []);

  const keyboard = useSmoothKeyboard({
    container,
    simulated: false,
    storageKeyPrefix: "arctic-kb-height",
    resetWindowScroll: false,
  });

  useEffect(() => {
    return keyboard.subscribe((height) => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const lift = computeKeyboardDockLift(height, 302, safeBottomPx);
      wrap.style.transform = lift > 0.05 ? `translate3d(0, ${-lift}px, 0)` : "";
    });
  }, [keyboard, safeBottomPx]);

  const composerDragHandlers = useInteractiveKeyboardDismiss({
    enabled: isCompose,
    nativeKeyboard: true,
    keyboardHeight: 302,
    inputRef,
    getHeight: keyboard.getHeight,
    setHeight: keyboard.setHeight,
    stopAnimation: keyboard.stop,
    onDismiss: () => {
      inputRef.current?.blur();
    },
    onSnapBack: (targetHeight, velocity) =>
      keyboard.animateTo(targetHeight, velocity),
  });

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!isCompose || !el) return;
    el.style.height = "20px";
    const natural = el.scrollHeight;
    el.style.height = `${Math.min(Math.max(natural, 20), 120)}px`;
    el.style.overflowY = natural > 120 ? "auto" : "hidden";
  }, [draft, isCompose, inputRef]);

  const accent = passage
    ? INK_SOLID[passage.colour ?? "yellow"]
    : "var(--fg-2)";
  const trimmed = draft.trim();
  const hasExistingNote = Boolean(passage?.note.trim());
  const canSave =
    (trimmed.length > 0 || hasExistingNote) &&
    trimmed !== (passage?.note.trim() ?? "");
  const showSaveBtn = hasExistingNote || trimmed.length > 0;

  const submit = async () => {
    if (!canSave) return;
    explicitExitRef.current = true;
    const ok = await onSaveNote(trimmed);
    if (!ok) explicitExitRef.current = false;
  };

  return (
    <div ref={wrapRef} className="arctic-island-wrap">
      <div
        ref={setContainer}
        role="dialog"
        aria-label="Passage"
        className="arctic-island asn-glass"
      >
        {isCompose && passage ? (
          <div className="arctic-island-composer" {...composerDragHandlers}>
            {passage.quote && (
              <div
                className="arctic-island-quote-strip"
                style={{ "--reply-ink": accent } as CSSProperties}
              >
                <span aria-hidden className="arctic-island-quote-bar" />
                <p className="arctic-island-quote-text">
                  {passage.quote.exact}
                </p>
                <button
                  type="button"
                  aria-label="Close note"
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => {
                    explicitExitRef.current = true;
                    onClose();
                  }}
                  className="asn-banner-close"
                >
                  <X size={14} />
                </button>
              </div>
            )}
            <div className="asn-pill-inner">
              <textarea
                ref={inputRef}
                rows={1}
                enterKeyHint="enter"
                aria-label={hasExistingNote ? "Edit note" : "Write a note"}
                placeholder="Write a note…"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={(event) => {
                  if (
                    event.key === "Enter" &&
                    (event.metaKey || event.ctrlKey) &&
                    !event.nativeEvent.isComposing
                  ) {
                    event.preventDefault();
                    void submit();
                  }
                }}
                className="asn-textarea"
              />
              <button
                type="button"
                aria-label={hasExistingNote ? "Save changes" : "Save note"}
                disabled={!canSave}
                data-hidden={!showSaveBtn}
                onPointerDown={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                }}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => void submit()}
                className="asn-send-btn"
              >
                {hasExistingNote ? (
                  <Check size={17} strokeWidth={2.6} />
                ) : (
                  <ArrowUp size={17} strokeWidth={2.5} />
                )}
              </button>
            </div>
          </div>
        ) : showNoteCard && passage ? (
          <section aria-label="Note" className="arctic-island-note-card">
            <p className="arctic-island-note-body">{passage.note}</p>
            <footer className="arctic-island-note-foot">
              <span>
                {new Date(
                  passage.updatedAt || passage.createdAt,
                ).toLocaleDateString(undefined, {
                  day: "numeric",
                  month: "short",
                })}
              </span>
              <span style={{ flex: 1 }} />
              <button
                type="button"
                className="arctic-island-note-edit"
                onClick={onOpenComposer}
              >
                <PencilLine size={14} />
                Edit
              </button>
              <CopyIconButton text={text} size={15} />
              {share}
              <button
                type="button"
                className="icon-button"
                aria-label="Show highlight tools"
                onPointerDown={(event) => event.preventDefault()}
                onClick={onShowTools}
              >
                <Palette size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Remove"
                onClick={onRemove}
              >
                <Trash2 size={15} />
              </button>
              <button
                type="button"
                className="icon-button"
                aria-label="Close note"
                onClick={onClose}
              >
                <X size={15} />
              </button>
            </footer>
          </section>
        ) : (
          <div className="arctic-island-tools">
            <InkSwatches
              swatches={ARCTIC_SWATCHES}
              label="Highlight colour"
              className="colours"
              buttonClassName="colour"
              keepSelection
              isChosen={(colour) =>
                Boolean(
                  passage?.isHighlighted &&
                  (passage.colour ?? "yellow") === colour,
                )
              }
              nameOf={(colour) => `Highlight ${colour}`}
              onChoose={onHighlight}
            />
            <span className="passage-rule" />
            <CopyIconButton text={text} size={17} />
            {share}
            <button
              type="button"
              aria-label="Note"
              onPointerDown={(event) => event.preventDefault()}
              onClick={onOpenComposer}
              className="arctic-island-note-btn"
            >
              <PencilLine size={15} />
              <span>Note</span>
            </button>
            {passage && (
              <button
                type="button"
                className="icon-button"
                aria-label="Remove"
                onClick={onRemove}
              >
                <Trash2 size={16} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/** A bar above the passage (below it on touch screens, where the system menu is above). */
function FloatingBar({
  range,
  children,
}: {
  range: Range;
  children: ReactNode;
}) {
  const element = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const bar = element.current;
      if (!bar) return;
      const rects = [...range.getClientRects()];
      const first = rects[0];
      const last = rects.at(-1);
      if (!first || !last) return;
      const width = bar.offsetWidth;
      const height = bar.offsetHeight;
      const touch = matchMedia("(pointer: coarse)").matches;
      const above = first.top - height - 10;
      const top =
        !touch && above > 70
          ? above
          : Math.min(last.bottom + 12, innerHeight - height - 12);
      const centre = touch
        ? (last.left + last.right) / 2
        : (first.left + first.right) / 2;
      const left = Math.min(
        Math.max(12, centre - width / 2),
        innerWidth - width - 12,
      );
      bar.style.transform = `translate(${Math.round(left)}px, ${Math.round(top)}px)`;
      bar.style.visibility =
        first.bottom < 0 || last.top > innerHeight ? "hidden" : "";
    };
    place();
    const schedule = () => {
      frame ||= requestAnimationFrame(place);
    };
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("resize", schedule);
    window.visualViewport?.addEventListener("scroll", schedule);
    const observer = new ResizeObserver(schedule);
    if (element.current) observer.observe(element.current);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("resize", schedule);
      window.visualViewport?.removeEventListener("scroll", schedule);
      observer.disconnect();
    };
  }, [range]);
  return (
    <div
      className="passage-bar"
      ref={element}
      role="dialog"
      aria-label="Passage"
    >
      {children}
    </div>
  );
}

/** A note saves as you type, and when you leave it. */
function NoteEditor({
  value,
  autoFocus,
  onSave,
  placeholder = "Add a note",
}: {
  value: string;
  autoFocus?: boolean;
  onSave: (note: string, previous: string) => void;
  placeholder?: string;
}) {
  const [draft, setDraft] = useState(value);
  const saved = useRef(value);
  const latest = useRef(draft);
  latest.current = draft;
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    if (draft === saved.current) return;
    const timer = setTimeout(() => {
      // Consecutive drafts can queue before the first save is acknowledged.
      const previous = saved.current;
      saved.current = draft;
      save.current(draft, previous);
    }, 600);
    return () => clearTimeout(timer);
  }, [draft]);
  // Leaving saves at once.
  useEffect(
    () => () => {
      if (latest.current !== saved.current)
        save.current(latest.current, saved.current);
    },
    [],
  );
  return (
    <textarea
      className="note-editor"
      value={draft}
      placeholder={placeholder}
      autoFocus={autoFocus}
      rows={3}
      onChange={(event) => setDraft(event.target.value)}
    />
  );
}

/**
 * The article's notebook: full-screen pushed Stream Notebook on phones, and
 * an upgraded multi-note popover on desktop.
 */
export function NotesPanel({
  article,
  onReveal,
}: {
  article: Article;
  onReveal: (id: string) => void;
}) {
  const compact = useCompact();
  const annotations = useAnnotations(article.url);
  const count = annotations.length;
  const [open, setOpen] = useState(false);
  const reveal = (id: string) => {
    setOpen(false);
    onReveal(id);
  };
  const trigger = (
    <button
      type="button"
      className="icon-button notes-button"
      aria-label="Notes"
      onClick={compact ? () => setOpen(true) : undefined}
    >
      <NotebookPen size={18} />
      {count > 0 && <span className="count">{count}</span>}
    </button>
  );
  if (compact)
    return (
      <>
        {trigger}
        <ArcticStreamNotebook
          open={open}
          onClose={() => setOpen(false)}
          article={article}
          annotations={annotations}
          onReveal={reveal}
        />
      </>
    );
  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Tip label="Notes">
        <Popover.Trigger render={trigger} />
      </Tip>
      <Popover.Portal>
        <Popover.Positioner className="popup-layer" sideOffset={8} align="end">
          <Popover.Popup className="menu notes-panel notes-panel-stream">
            <DesktopNotesContent
              article={article}
              annotations={annotations}
              onReveal={reveal}
            />
          </Popover.Popup>
        </Popover.Positioner>
      </Popover.Portal>
    </Popover.Root>
  );
}

function DesktopNotesContent({
  article,
  annotations,
  onReveal,
}: {
  article: Article;
  annotations: Annotation[];
  onReveal: (id: string) => void;
}) {
  const session = useSession();
  const [order, setOrder] = useState<"reading" | "time">("reading");
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLTextAreaElement>(null);

  const ordered = useMemo(() => {
    if (order === "time") {
      return [...annotations].sort(
        (a, b) => a.createdAt - b.createdAt || a.id.localeCompare(b.id),
      );
    }
    return [...annotations].sort((a, b) => {
      const aStart = a.quote?.start ?? Number.MAX_SAFE_INTEGER;
      const bStart = b.quote?.start ?? Number.MAX_SAFE_INTEGER;
      if (aStart !== bStart) return aStart - bStart;
      return a.createdAt - b.createdAt || a.id.localeCompare(b.id);
    });
  }, [annotations, order]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "20px";
    const natural = el.scrollHeight;
    el.style.height = `${Math.min(Math.max(natural, 20), 100)}px`;
    el.style.overflowY = natural > 100 ? "auto" : "hidden";
  }, [draft]);

  const sendThought = async () => {
    const trimmed = draft.trim();
    if (!trimmed) return;
    const created = newAnnotation(article.url, {
      note: trimmed,
      isHighlighted: false,
      colour: undefined,
    });
    try {
      await saveAnnotation(session, created);
      setDraft("");
    } catch (error) {
      reportError(error);
    }
  };

  const removeItem = async (item: Annotation) => {
    await editAnnotation(session, item, { deletedAt: Date.now() }).catch(
      reportError,
    );
    const noun = item.quote ? "highlight" : "note";
    showToast(
      (count) =>
        count === 1
          ? `${item.quote ? "Highlight" : "Note"} deleted`
          : `${count} ${noun}s deleted`,
      {
        label: "Undo",
        run: () =>
          void saveAnnotation(session, {
            ...item,
            deletedAt: undefined,
            updatedAt: Date.now(),
          }).catch(reportError),
        done: "Restored",
      },
      { key: `delete-${noun}` },
    );
  };

  const trimmed = draft.trim();

  return (
    <>
      <div className="notes-panel-head">
        <h2>
          Notes
          {annotations.length > 0 && (
            <span className="notes-panel-head-count">{annotations.length}</span>
          )}
        </h2>
        <div className="notes-panel-order" role="group" aria-label="Sort order">
          <button
            type="button"
            data-active={order === "reading"}
            aria-pressed={order === "reading"}
            onClick={() => setOrder("reading")}
          >
            In article
          </button>
          <button
            type="button"
            data-active={order === "time"}
            aria-pressed={order === "time"}
            onClick={() => setOrder("time")}
          >
            Stream
          </button>
        </div>
      </div>

      <div className="notes-panel-list">
        {ordered.length === 0 ? (
          <p className="notes-empty">
            Select text to highlight it or write a thought below. Notes sync to
            your account.
          </p>
        ) : (
          <ol className="passages" style={{ marginTop: 0 }}>
            {ordered.map((item) =>
              item.quote ? (
                <li key={item.id}>
                  <button
                    type="button"
                    className="passage"
                    onClick={() => onReveal(item.id)}
                  >
                    <blockquote
                      data-colour={
                        item.isHighlighted
                          ? (item.colour ?? "yellow")
                          : undefined
                      }
                    >
                      {item.quote.exact}
                    </blockquote>
                    {item.note && <p>{item.note}</p>}
                  </button>
                </li>
              ) : (
                <li key={item.id} className="notes-panel-thought">
                  <p>{item.note}</p>
                  <div className="notes-panel-entry-actions">
                    <time>
                      {new Date(item.createdAt).toLocaleDateString(undefined, {
                        day: "numeric",
                        month: "short",
                      })}
                    </time>
                    <span className="notes-panel-action-row">
                      <button
                        type="button"
                        aria-label="Copy note"
                        className="notes-panel-mini-btn"
                        onClick={() =>
                          void navigator.clipboard
                            .writeText(item.note)
                            .then(() => showToast("Copied"))
                            .catch(() => {})
                        }
                      >
                        <Copy size={13} />
                      </button>
                      <button
                        type="button"
                        aria-label="Delete note"
                        data-danger="true"
                        className="notes-panel-mini-btn"
                        onClick={() => void removeItem(item)}
                      >
                        <Trash2 size={13} />
                      </button>
                    </span>
                  </div>
                </li>
              ),
            )}
          </ol>
        )}
      </div>

      <div className="notes-panel-composer">
        <div
          className="asn-pill"
          style={{
            background: "var(--fill)",
            boxShadow: "inset 0 0 0 0.5px var(--edge)",
          }}
        >
          <div className="asn-pill-inner">
            <textarea
              ref={inputRef}
              rows={1}
              aria-label="Write a note on this article"
              placeholder="Write a thought…"
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  (event.metaKey || event.ctrlKey) &&
                  !event.nativeEvent.isComposing
                ) {
                  event.preventDefault();
                  if (trimmed) void sendThought();
                }
              }}
              className="asn-textarea"
              style={{ fontSize: "14px" }}
            />
            <button
              type="button"
              aria-label="Save note"
              disabled={!trimmed}
              data-hidden={!trimmed}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => void sendThought()}
              className="asn-send-btn"
            >
              <ArrowUp size={16} strokeWidth={2.5} />
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
