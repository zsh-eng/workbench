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
import { Eye, EyeOff, ChevronRight, Link2Off, History } from "lucide-react";
import { InkStrokes } from "@/components/InkStrokes";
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
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: ReactNode;
}) {
  const compact = useCompactWindow();
  const onOpenChange = (open: boolean) => {
    if (!open) close();
  };
  const content = (
    <div className="flex max-h-[68dvh] flex-col gap-3 overflow-y-auto py-2">{children}</div>
  );
  return compact ? (
    <BottomSheet open onOpenChange={onOpenChange} title={title}>
      <div className="px-5 pb-4">{content}</div>
    </BottomSheet>
  ) : (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogTitle>{title}</DialogTitle>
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
    <Panel title="Highlight history" close={close}>
      <blockquote className="font-serif text-xl leading-snug text-pretty">
        {passage.highlight.selectedText}
      </blockquote>
      {passage.marks.map((m) => (
        <div key={m.id} className="space-y-2 border-t pt-3">
          <div className="flex items-center gap-2 text-sm">
            <Sources marks={[m]} />
            {m.source}
            <span className="ml-auto text-xs text-muted-foreground">
              {m.date && highlightDate(m.date)}
            </span>
          </div>
          {m.note && (
            <p className="border-l-2 pl-3 text-sm whitespace-pre-wrap text-muted-foreground">
              {m.note}
            </p>
          )}
        </div>
      ))}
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
            className="rounded-xl bg-secondary p-3 text-left font-serif text-lg"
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
                  <span className="line-clamp-3 flex-1 font-serif text-lg">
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
export type InkTarget = { id: string; x: number; y: number; history?: boolean };
export function EarlierLayer({
  bookId,
  file,
  visit,
  native,
  ink,
  setInk,
  create,
}: {
  bookId: string;
  file?: string;
  visit?: string;
  native: Highlight[];
  ink: InkTarget | null;
  setInk: (target: InkTarget | null) => void;
  create: (h: Highlight) => void;
}) {
  const edition = useEdition(bookId);
  const ref = useRef<HTMLDivElement>(null);
  const { visible } = useProjection(edition?.file === file ? edition : undefined, native, visit);
  const passage = ink ? visible.get(ink.id) : undefined;
  useLayoutEffect(() => {
    const palette = ref.current;
    const reader = palette?.closest("[data-reader-root]");
    if (!ink || !palette || !reader) return;

    // A tap targets just one fragment. Leave room for every line under the palette.
    const gap = 8;
    const inset = palette.offsetWidth / 2 + gap;
    palette.style.left = Math.max(inset, Math.min(innerWidth - inset, ink.x)) + "px";
    const box = palette.getBoundingClientRect();
    const marks = reader.querySelectorAll(`mark[data-highlight-id="${CSS.escape(ink.id)}"]`);
    const lines = Array.from(marks)
      .flatMap((mark) => Array.from(mark.getClientRects()))
      .filter(
        (r) => r.right > box.left && r.left < box.right && r.bottom > 0 && r.top < innerHeight,
      );
    const above = Math.min(ink.y, ...lines.map((r) => r.top)) - box.height - gap;
    const below = Math.max(ink.y, ...lines.map((r) => r.bottom)) + gap;
    const limit = innerHeight - box.height - gap;
    const top =
      below <= limit ? below : above >= gap ? above : ink.y > innerHeight / 2 ? gap : limit;
    palette.style.top = top + "px";
  }, [ink, passage]);
  useEffect(() => {
    if (!ink || ink.history) return;
    const close = () => setInk(null);
    const outside = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) close();
    };
    const keyboard = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", outside, true);
    document.addEventListener("keydown", keyboard);
    document.addEventListener("scroll", close, true);
    window.addEventListener("resize", close);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      document.removeEventListener("keydown", keyboard);
      document.removeEventListener("scroll", close, true);
      window.removeEventListener("resize", close);
    };
  }, [ink, setInk]);
  if (!ink || !passage) return null;
  if (ink.history) return <Evidence passage={passage} close={() => setInk(null)} />;
  return (
    <div
      ref={ref}
      data-selection-tools=""
      className="fixed z-50 flex w-max -translate-x-1/2 items-center rounded-full border bg-popover/95 px-1 py-[3px] shadow-[0_8px_28px_color-mix(in_srgb,var(--foreground)_14%,transparent)] backdrop-blur-sm"
    >
      <InkStrokes
        label="Highlight in Reader"
        isChosen={() => false}
        nameOf={(color) => "Highlight in " + color}
        targetClassName="size-11"
        onChoose={(color) => {
          setInk(null);
          create({ ...passage.highlight, id: crypto.randomUUID(), color, createdAt: Date.now() });
        }}
      />
      <div className="mx-1 h-5 w-px bg-border" />
      <Button
        variant="ghost"
        size="icon"
        className="size-11 rounded-full text-muted-foreground"
        title="Highlight history"
        aria-label="Highlight history"
        onClick={() => setInk({ ...ink, history: true })}
      >
        <History className="size-5" />
      </Button>
    </div>
  );
}
