import { Trash2 } from "lucide-react";
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { createPortal } from "react-dom";
import type { Annotation } from "./annotations";
import { allInMargin, type Footnote } from "./typeset";

/*
 * Notes in the margin, as a document's comments sit beside it: in a window
 * with room beside the sheet, each passage with a note has a card on the
 * desk at its height. A card stays in line with its words, and steps down
 * when the one above runs long. Choosing a note's passage (or the bar's
 * note button) opens its card to write in.
 *
 * The text's own footnotes sit in the same column as sidenotes, beside
 * their marks, as a book sets them; the list at the end then goes.
 */

/** Room for the sheet and a margin beside it: 1,200 px and more. */
const ROOM = "(min-width: 1200px) and (min-height: 480px)";
const subscribe = (listener: () => void) => {
  const query = matchMedia(ROOM);
  query.addEventListener("change", listener);
  return () => query.removeEventListener("change", listener);
};

/** Whether notes sit in the margin rather than in the passage's bar. */
export function useMarginRoom() {
  return useSyncExternalStore(
    subscribe,
    () => matchMedia(ROOM).matches,
    () => false,
  );
}

/** Space between two cards, and the least a card is from the sheet's top. */
const GAP = 10;

export function Margin({
  article,
  passages,
  footnotes,
  ranges,
  active,
  editing,
  onActivate,
  onSave,
  onRemove,
  onDone,
  onHover,
}: {
  /** The sheet the cards are set beside. */
  article: HTMLElement;
  passages: Annotation[];
  footnotes: Footnote[];
  ranges: Map<string, Range>;
  /** The passage chosen in the text. */
  active?: string;
  /** The passage whose note is open to write. */
  editing?: string;
  onActivate: (id: string) => void;
  onSave: (item: Annotation, note: string) => void;
  onRemove: (item: Annotation) => void;
  onDone: () => void;
  onHover: (id: string | undefined) => void;
}) {
  const column = useRef<HTMLDivElement>(null);
  const shown = useMemo(
    () =>
      passages
        .filter(
          (item) =>
            ranges.has(item.id) && (item.note.trim() || item.id === editing),
        )
        .sort((a, b) => (a.quote?.start ?? 0) - (b.quote?.start ?? 0)),
    [passages, ranges, editing],
  );

  // Each card at its passage's height, below the card before it. The
  // passages move as the text settles (images, fonts), so this follows the
  // article's size; the active card keeps its place and the others make room.
  useLayoutEffect(() => {
    const element = column.current;
    if (!element) return;
    const marks = new Map(footnotes.map((note) => [note.id, note.mark]));
    let frame = 0;
    let readyFrame = 0;
    const place = () => {
      frame = 0;
      const origin = article.getBoundingClientRect().top;
      // Each card where its words are, in the order they come.
      const cards = [
        ...element.querySelectorAll<HTMLElement>(".note-card, .sidenote"),
      ]
        .map((card) => {
          const anchor =
            card.dataset.kind === "footnote"
              ? marks.get(card.dataset.id!)
              : ranges.get(card.dataset.id!);
          const rect = anchor?.getClientRects()[0];
          return { card, want: rect ? rect.top - origin : 0 };
        })
        .sort((a, b) => a.want - b.want);
      const wants = cards.map(({ want }) => want);
      const heights = cards.map(({ card }) => card.offsetHeight);
      const tops = [...wants];
      const anchor = cards.findIndex(
        ({ card }) => card.dataset.id === (editing ?? active),
      );
      // Below the anchor, each card clears the one above it; above it, each
      // card clears the one below.
      const start = Math.max(0, anchor);
      for (let index = start + 1; index < cards.length; index++)
        tops[index] = Math.max(
          wants[index]!,
          tops[index - 1]! + heights[index - 1]! + GAP,
        );
      for (let index = start - 1; index >= 0; index--)
        tops[index] = Math.min(
          wants[index]!,
          tops[index + 1]! - heights[index]! - GAP,
        );
      cards.forEach(({ card }, index) => {
        card.style.transform = `translateY(${Math.round(tops[index]!)}px)`;
      });
    };
    place();
    if (!element.hasAttribute("data-ready")) {
      readyFrame = requestAnimationFrame(() => {
        element.setAttribute("data-ready", "");
      });
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(place);
    };
    const observer = new ResizeObserver(schedule);
    observer.observe(article);
    for (const card of element.querySelectorAll(".note-card, .sidenote"))
      observer.observe(card);
    return () => {
      cancelAnimationFrame(frame);
      cancelAnimationFrame(readyFrame);
      observer.disconnect();
    };
  }, [article, footnotes, shown, ranges, active, editing]);

  // With every footnote beside its mark, the list at the end is not needed.
  useLayoutEffect(() => {
    const prose = article.querySelector<HTMLElement>(".prose");
    const beside = !!prose && allInMargin(prose, footnotes);
    article.toggleAttribute("data-sidenotes", beside);
    return () => article.removeAttribute("data-sidenotes");
  }, [article, footnotes]);

  if (!shown.length && !footnotes.length) return null;
  return createPortal(
    <div className="margin" ref={column} aria-label="Notes">
      {footnotes.map((note) => (
        <aside
          key={note.id}
          className="sidenote"
          data-kind="footnote"
          data-id={note.id}
        >
          <span className="sidenote-label">{note.label}</span>
          <div
            className="sidenote-text"
            dangerouslySetInnerHTML={{ __html: note.html }}
          />
        </aside>
      ))}
      {shown.map((item) => (
        <NoteCard
          key={item.id}
          item={item}
          active={item.id === active || item.id === editing}
          editing={item.id === editing}
          onActivate={() => onActivate(item.id)}
          onSave={(note, previous) => onSave({ ...item, note: previous }, note)}
          onRemove={() => onRemove(item)}
          onDone={onDone}
          onHover={(over) => onHover(over ? item.id : undefined)}
        />
      ))}
    </div>,
    article,
  );
}

function NoteCard({
  item,
  active,
  editing,
  onActivate,
  onSave,
  onRemove,
  onDone,
  onHover,
}: {
  item: Annotation;
  active: boolean;
  editing: boolean;
  onActivate: () => void;
  onSave: (note: string, previous: string) => void;
  onRemove: () => void;
  onDone: () => void;
  onHover: (over: boolean) => void;
}) {
  const when = new Date(item.updatedAt || item.createdAt).toLocaleDateString(
    undefined,
    { day: "numeric", month: "short" },
  );
  return (
    <article
      className="note-card"
      data-id={item.id}
      data-colour={item.isHighlighted ? (item.colour ?? "yellow") : undefined}
      data-active={active || undefined}
      onPointerEnter={() => onHover(true)}
      onPointerLeave={() => onHover(false)}
    >
      {editing ? (
        <CardEditor value={item.note} onSave={onSave} onDone={onDone} />
      ) : (
        <button type="button" className="note-card-text" onClick={onActivate}>
          {item.note}
        </button>
      )}
      <footer className="note-card-foot">
        <span className="note-card-dot" aria-hidden />
        <time>{when}</time>
        {!editing && (
          <button
            type="button"
            className="note-card-remove"
            aria-label="Remove note and highlight"
            onClick={onRemove}
          >
            <Trash2 size={13} />
          </button>
        )}
        {editing && <span className="note-card-hint">⌘↵</span>}
      </footer>
    </article>
  );
}

/** Writes as you type; ⌘↵, Escape or leaving the card closes it. */
function CardEditor({
  value,
  onSave,
  onDone,
}: {
  value: string;
  onSave: (note: string, previous: string) => void;
  onDone: () => void;
}) {
  // A new card starts at the top of the article until Margin positions it.
  // Native autoFocus scrolls there before the card reaches its passage.
  const field = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    field.current?.focus({ preventScroll: true });
  }, []);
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
    }, 500);
    return () => clearTimeout(timer);
  }, [draft]);
  useEffect(
    () => () => {
      if (latest.current !== saved.current)
        save.current(latest.current, saved.current);
    },
    [],
  );
  return (
    <textarea
      className="note-card-editor"
      value={draft}
      placeholder="Write a note"
      ref={field}
      rows={2}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={onDone}
      onKeyDown={(event) => {
        if (
          event.key === "Escape" ||
          (event.key === "Enter" && event.metaKey)
        ) {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.blur();
        }
      }}
    />
  );
}
