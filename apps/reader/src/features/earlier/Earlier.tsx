import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Eye, EyeOff, ChevronRight, Link2Off, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BottomSheet } from "@/components/ui/bottom-sheet";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { useCompactWindow } from "@/hooks/use-compact-window";
import { icons } from "../journal/icons";
import type { Highlight } from "@/types/highlight";
import type { Mark, Passage } from "./match";
import { choosePosition, updateEdition, useEdition, type Edition } from "./store";
import { useProjection } from "./projection";
import "./earlier.css";

export function Sources({ marks }: { marks: Mark[] }) {
  return (
    <span className="inline-flex shrink-0 items-center gap-1">
      {Array.from(new Set(marks.map((m) => m.source))).map((source) => (
        <img
          key={source}
          alt={source}
          className="size-4 rounded-[4px] ring-1 ring-background"
          src={icons[source]}
        />
      ))}
    </span>
  );
}

function Panel({
  title,
  hideTitle = false,
  close,
  children,
}: {
  title: string;
  hideTitle?: boolean;
  close: () => void;
  children: ReactNode;
}) {
  const compact = useCompactWindow();
  // Retain the passage until the sheet has finished leaving.
  const [open, setOpen] = useState(true);
  const onOpenChangeComplete = (shown: boolean) => {
    if (!shown) close();
  };
  const closeButton = (
    <Button
      size="icon-sm"
      variant="secondary"
      aria-label="Close"
      onClick={() => setOpen(false)}
      className="relative shrink-0 rounded-full text-muted-foreground before:absolute before:-inset-1.5"
    >
      <X className="size-[18px]" strokeWidth={2.25} />
    </Button>
  );
  const content = (
    <div className="relative flex max-h-[65dvh] min-w-0 flex-col gap-3 overflow-y-auto overscroll-contain py-2 font-sans">
      {compact && hideTitle && <div className="absolute top-1 right-0">{closeButton}</div>}
      {children}
    </div>
  );
  const heading = "font-sans text-base leading-snug font-semibold text-pretty";
  return compact ? (
    <BottomSheet
      open={open}
      onOpenChange={setOpen}
      onOpenChangeComplete={onOpenChangeComplete}
      title={title}
      showHeader={!hideTitle}
      header={
        <div className="flex min-h-11 items-center justify-between gap-3 px-1">
          <p className={heading} aria-hidden="true">
            {title}
          </p>
          {closeButton}
        </div>
      }
      contentClassName="outline-none duration-300 data-[ending-style]:duration-200"
      bodyClassName="px-5 pb-[max(env(safe-area-inset-bottom),1.25rem)]"
    >
      {content}
    </BottomSheet>
  ) : (
    <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={onOpenChangeComplete}>
      <DialogContent className="gap-1 rounded-[28px] p-6 sm:max-w-md sm:p-6">
        <DialogTitle className={hideTitle ? "sr-only" : heading + " pr-8"}>{title}</DialogTitle>
        {content}
      </DialogContent>
    </Dialog>
  );
}

function highlightDate(day: string) {
  return new Date(day + "T12:00").toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function Evidence({ passage, close }: { passage: Passage; close: () => void }) {
  return (
    <Panel title="Highlight history" hideTitle close={close}>
      <blockquote
        className="mr-11 border-l-[3px] pl-3 text-base leading-[1.45] text-pretty [overflow-wrap:anywhere]"
        style={{ borderColor: `var(--${passage.highlight.color}-secondary)` }}
      >
        {passage.highlight.selectedText}
      </blockquote>
      <ol className="mt-1">
        {[...passage.marks]
          .sort((a, b) => (b.date ?? "").localeCompare(a.date ?? ""))
          .map((m) => (
            <li key={m.id} className="earlier-event relative flex gap-3 pb-4 last:pb-0">
              <img
                alt=""
                decoding="sync"
                src={icons[m.source]}
                className="size-6 shrink-0 rounded-[6px] ring-1 ring-foreground/5"
              />
              <div className="min-w-0 flex-1">
                <div className="flex min-h-6 flex-wrap items-center justify-between gap-x-2">
                  <span className="text-[15px] font-semibold tracking-tight">{m.source}</span>
                  {m.date && (
                    <time dateTime={m.date} className="text-[13px] text-muted-foreground">
                      {highlightDate(m.date)}
                    </time>
                  )}
                </div>
                {m.note && (
                  <p className="mt-1 text-[15px] leading-snug whitespace-pre-wrap text-foreground/75 [overflow-wrap:anywhere]">
                    {m.note}
                  </p>
                )}
              </div>
            </li>
          ))}
      </ol>
    </Panel>
  );
}

function Manage({ edition, close }: { edition: Edition; close: () => void }) {
  const [selected, setSelected] = useState<string>();
  const [confirm, setConfirm] = useState(false);
  const options = [...edition.review, ...edition.confirmed];
  const review = options.find((r) => r.mark.id === selected);
  if (review)
    return (
      <Panel
        title={
          review.choices.length === 1 ? "Is this the passage?" : "Which passage did you highlight?"
        }
        close={close}
      >
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sources marks={[review.mark]} />
          {review.mark.source}
          {review.mark.date && " · " + highlightDate(review.mark.date)}
        </div>
        {review.choices.map(({ highlight: h, before, after }) => (
          <button
            key={h.id}
            className="rounded-xl bg-secondary p-3 text-left text-base leading-snug"
            onClick={() => {
              choosePosition(edition, review.mark.id, h.id);
              setSelected(undefined);
            }}
          >
            {before}
            <mark className="bg-yellow-secondary text-foreground">{h.selectedText}</mark>
            {after}
            {review.choices.length === 1 && (
              <span className="mt-3 block border-t pt-3 text-center font-sans text-sm font-medium">
                {edition.confirmed.includes(review) ? "Keep match" : "Use this passage"}
              </span>
            )}
          </button>
        ))}
        <button
          className="min-h-11 text-sm"
          onClick={() => {
            choosePosition(edition, review.mark.id, "");
            setSelected(undefined);
          }}
        >
          {edition.confirmed.includes(review) ? "Remove match" : "Skip for now"}
        </button>
      </Panel>
    );
  if (confirm)
    return (
      <Panel title="Unlink this edition?" close={close}>
        <p className="text-sm text-muted-foreground">
          This book will appear separately in your Journal. All your highlights will be kept.
        </p>
        <Button
          size="lg"
          className="min-h-11 rounded-full"
          onClick={() => {
            updateEdition(edition, { separate: true });
            close();
          }}
        >
          Unlink edition
        </Button>
      </Panel>
    );
  return (
    <Panel title="Earlier highlights" close={close}>
      {edition.separate ? (
        <Button
          variant="ghost"
          className="min-h-11"
          onClick={() => {
            updateEdition(edition, { separate: false });
            close();
          }}
        >
          Link this edition
        </Button>
      ) : (
        <>
          <div className="flex items-center gap-2 text-sm">
            <Sources
              marks={[
                ...edition.passages.flatMap((p) => p.marks),
                ...edition.review.map((r) => r.mark),
              ]}
            />
            {matchSummary(edition)}
          </div>
          <Button
            variant="ghost"
            className="flex min-h-11 justify-start px-1 font-normal items-center gap-3 border-t text-sm"
            onClick={() => {
              updateEdition(edition, { hidden: !edition.hidden });
              close();
            }}
          >
            {edition.hidden ? <Eye size={18} /> : <EyeOff size={18} />}
            {edition.hidden ? "Show earlier highlights" : "Hide earlier highlights"}
          </Button>
          {options.map((item) => {
            const { mark } = item;
            return (
              <Button
                variant="ghost"
                className="flex min-h-11 justify-start px-1 font-normal items-center gap-2 border-t text-left text-sm"
                key={mark.id}
                onClick={() => setSelected(mark.id)}
              >
                <Sources marks={[mark]} />
                <span className="min-w-0 flex-1 truncate">{mark.text}</span>
                {edition.confirmed.includes(item) ? "Change match" : "Review"}{" "}
                <ChevronRight size={14} />
              </Button>
            );
          })}
          <Button
            variant="ghost"
            className="flex min-h-11 justify-start px-1 font-normal items-center gap-3 border-t text-sm text-muted-foreground"
            onClick={() => setConfirm(true)}
          >
            <Link2Off size={17} />
            Unlink this edition
          </Button>
        </>
      )}
    </Panel>
  );
}
function matchSummary({ passages, review }: Edition) {
  const placed = passages.length;
  const pending = review.length;
  if (!placed) return pending === 1 ? "1 highlight to review" : pending + " highlights to review";
  const summary = placed === 1 ? "1 passage matched" : placed + " passages matched";
  return pending ? summary + " · " + pending + " to review" : summary;
}

export function EarlierTools({ bookId, arrival = false }: { bookId?: string; arrival?: boolean }) {
  const edition = useEdition(bookId);
  const [open, setOpen] = useState(false);
  if (!edition || (arrival && edition.separate)) return null;
  return (
    <>
      {arrival ? (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="mt-1 inline-flex max-w-full items-center gap-1.5 truncate text-xs font-medium text-muted-foreground"
        >
          <Sources
            marks={[
              ...edition.passages.flatMap((p) => p.marks),
              ...edition.review.map((r) => r.mark),
            ]}
          />
          {matchSummary(edition)} <ChevronRight size={13} />
        </button>
      ) : (
        <Button
          variant="ghost"
          size="icon-sm"
          type="button"
          data-earlier-tools=""
          aria-label="Earlier highlights"
          title="Earlier highlights"
          className="relative rounded-full text-muted-foreground before:absolute before:-inset-1.5 before:rounded-full hover:bg-secondary"
          onClick={() => setOpen(true)}
        >
          {edition.hidden || edition.separate ? <EyeOff size={17} /> : <Eye size={17} />}
        </Button>
      )}
      {open && <Manage key={edition.key} edition={edition} close={() => setOpen(false)} />}
    </>
  );
}

const ActiveSources = createContext<readonly (string | undefined)[]>([]);
function passageId(target: EventTarget | null) {
  return target instanceof Element
    ? target.closest<HTMLElement>("mark[data-highlight-id]")?.dataset.highlightId
    : undefined;
}

const HistoryContext = createContext<ReadonlyMap<string, Passage> | null>(null);
export function EarlierProvider({
  bookId,
  file,
  native,
  visit,
  activeId,
  children,
}: {
  bookId: string;
  file?: string;
  native: Highlight[];
  visit?: string;
  activeId?: string;
  children: ReactNode;
}) {
  const edition = useEdition(bookId);
  const { visible } = useProjection(edition?.file === file ? edition : undefined, native, visit);
  // Reader ink can replace the imported mark while the previous page is
  // still painted. Both DOM ids identify the same passage and margin control.
  const passages = useMemo(() => {
    const lookup = new Map(visible);
    for (const passage of visible.values()) lookup.set(passage.highlight.id, passage);
    return lookup;
  }, [visible]);
  const [hovered, setHovered] = useState<string>();
  const [focused, setFocused] = useState<string>();
  return (
    <HistoryContext.Provider value={passages}>
      <ActiveSources.Provider
        value={[activeId, hovered, focused].map((id) => id && passages.get(id)?.highlight.id)}
      >
        <div
          className="h-full"
          onPointerOver={(e) => {
            if (visible.size && e.pointerType !== "touch") setHovered(passageId(e.target));
          }}
          onPointerOut={(e) => {
            if (hovered) setHovered(passageId(e.relatedTarget));
          }}
          onFocus={(e) => setFocused(passageId(e.target))}
          onBlur={() => setFocused(undefined)}
        >
          {children}
        </div>
      </ActiveSources.Provider>
    </HistoryContext.Provider>
  );
}

// Anchor outside the selectable lines. Coordinates are relative to the page
// (or virtual scroll row), so turns and scrolling move the two together.
interface MarginProps {
  content: unknown;
  side?: "left" | "right";
  space: number;
}
export function EarlierMargin(props: MarginProps) {
  const visible = useContext(HistoryContext);
  return visible?.size ? <Margin visible={visible} {...props} /> : null;
}
function Margin({
  visible,
  content,
  side = "left",
  space,
}: MarginProps & { visible: ReadonlyMap<string, Passage> }) {
  const ref = useRef<HTMLDivElement>(null);
  const active = useContext(ActiveSources);
  // When removing Reader ink, an outgoing DOM fragment can briefly outlive
  // its Reader id. Reuse its last match only while that passage is visible.
  const anchors = useRef(new Map<string, string>());
  const [points, setPoints] = useState<{ ids: string[]; top: number }[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  useLayoutEffect(() => {
    const container = ref.current!.parentElement!;
    const measure = () => {
      const first = new Map<string, number>();
      const next = new Map<string, string>();
      const rect = container.getBoundingClientRect();
      for (const mark of container.querySelectorAll<HTMLElement>("mark[data-highlight-id]")) {
        const markId = mark.dataset.highlightId;
        if (!markId) continue;
        const id = visible.get(markId)?.highlight.id ?? anchors.current.get(markId);
        if (!id || !visible.has(id)) continue;
        next.set(markId, id);
        if (first.has(id)) continue;
        const r = mark.getBoundingClientRect();
        if (!r.width || !r.height) continue;
        first.set(id, r.top - rect.top + r.height / 2);
      }
      anchors.current = next;
      const sorted = Array.from(first, ([id, top]) => ({ id, top })).sort((a, b) => a.top - b.top);
      const buttons: { ids: string[]; top: number }[] = [];
      for (const { id, top } of sorted) {
        const last = buttons.at(-1);
        if (last && top - last.top < 30) last.ids.push(id);
        else buttons.push({ ids: [id], top });
      }
      setPoints(buttons);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [visible, content]);
  const selectedPassages = selected.flatMap((id) => visible.get(id) ?? []);
  return (
    <div ref={ref} className="earlier-margin" data-side={side} data-reader-control="">
      {points.map(({ ids, top }) => {
        const marks = ids.flatMap((id) => visible.get(id)?.marks ?? []);
        if (!marks.length) return null;
        // Keep the full history reachable from one target. In tight margins
        // show the most recent source instead of stacking or clipping icons.
        const sources = Array.from(new Set(marks.map((m) => m.source)));
        const fullWidth = sources.length * 14 + (sources.length - 1) * 4 + 12;
        const compact = space < fullWidth;
        const latest = marks.reduce((a, b) => ((b.date ?? "") > (a.date ?? "") ? b : a));
        return (
          <button
            key={ids[0]}
            data-active={
              ids.some((id) => active.includes(id) || selected.includes(id)) ? "" : undefined
            }
            type="button"
            aria-label={"Highlight history from " + sources.join(" and ")}
            style={{ top, width: Math.min(space, compact ? 32 : Math.max(32, fullWidth)) }}
            onClick={(event) => {
              event.stopPropagation();
              setSelected(ids);
            }}
          >
            <Sources marks={compact ? [latest] : marks} />
          </button>
        );
      })}
      {selectedPassages.length === 1 && (
        <Evidence passage={selectedPassages[0]!} close={() => setSelected([])} />
      )}
      {selectedPassages.length > 1 && (
        <Panel title="Earlier highlights" close={() => setSelected([])}>
          {selected.map((id) => {
            const p = visible.get(id);
            return (
              p && (
                <button
                  key={id}
                  onClick={() => setSelected([id])}
                  className="flex items-center gap-3 border-b py-3 text-left"
                >
                  <Sources marks={p.marks} />
                  <span className="line-clamp-3 flex-1 text-base leading-snug">
                    {p.highlight.selectedText}
                  </span>
                  <ChevronRight size={16} />
                </button>
              )
            );
          })}
        </Panel>
      )}
    </div>
  );
}
type InkTarget = { id: string; x: number; y: number; bottom?: number };

export function useEarlierInk(
  bookId: string,
  file: string | undefined,
  native: Highlight[],
  visit: string | undefined,
  create: (h: Highlight) => void,
) {
  const [ink, setInk] = useState<InkTarget | null>(null);
  const edition = useEdition(ink ? bookId : undefined);
  const { visible } = useProjection(edition?.file === file ? edition : undefined, native, visit);
  const passage = ink ? visible.get(ink.id) : undefined;
  useEffect(() => {
    if (!ink) return;
    const close = () => setInk(null);
    const outside = (e: PointerEvent) => {
      if (!(e.target instanceof Element && e.target.closest("[data-selection-tools]"))) close();
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    // Let the reader handle a page-edge tap as a dismissal before clearing the
    // target. Clearing it on pointerdown would turn the page on pointerup.
    document.addEventListener("pointerup", outside);
    document.addEventListener("pointercancel", outside);
    document.addEventListener("keydown", keyboard);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerup", outside);
      document.removeEventListener("pointercancel", outside);
      document.removeEventListener("keydown", keyboard);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [ink, setInk]);

  const target =
    ink && passage
      ? {
          ink,
          passage,
          close: () => setInk(null),
          choose: (color: Highlight["color"]) => {
            setInk(null);
            create({ ...passage.highlight, id: crypto.randomUUID(), color, createdAt: Date.now() });
          },
        }
      : null;
  return {
    target,
    open: (id: string, position: { x: number; y: number; bottom?: number }) =>
      setInk({ id, ...position }),
  };
}
