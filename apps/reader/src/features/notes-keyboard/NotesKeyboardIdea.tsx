import { KeyboardDock, useKeyboardDock } from "@/components/ui/keyboard-dock";
import { SamplePage } from "@/features/elements/specimens/SamplePage";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  ArrowUp,
  ChevronDown,
  Keyboard,
  NotebookText,
  PencilLine,
} from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { DrawnKeyboard } from "./DrawnKeyboard";

/*
 * Design ideas → Notes and the keyboard, on a made-up notebook: the
 * keyboard dock's specimen. Jot opens a note field on the keyboard, after
 * Telegram's message field. The button at its left shows the notes in the
 * keyboard's place, as Telegram shows stickers, and brings the keyboard
 * back; the field does not move. A note that was only written returns to
 * the page; with the notes looked at, it lands at their top.
 * `?keyboard=drawn` always draws the stand-in keyboard, `system` never.
 * The Reader's own Jot on a phone is this dock.
 */

type Color = "yellow" | "green" | "blue" | "magenta";

interface Entry {
  id: string;
  kind: "highlight" | "note";
  quote?: string;
  color?: Color;
  words?: string;
  page: number;
  when: string;
  /** Saved just now: it arrives at the top. */
  fresh?: boolean;
}

const ENTRIES: Entry[] = [
  {
    id: "e1",
    kind: "highlight",
    quote: "Curiouser and curiouser!",
    color: "yellow",
    page: 12,
    when: "Today",
  },
  {
    id: "e2",
    kind: "note",
    quote: "she quite forgot how to speak good English",
    color: "green",
    words: "The grammar breaks exactly when her body does.",
    page: 12,
    when: "Today",
  },
  {
    id: "e3",
    kind: "note",
    words: "Ask Wei whether the Tenniel plates are in this edition.",
    page: 9,
    when: "Yesterday",
  },
  {
    id: "e4",
    kind: "highlight",
    quote: "Down, down, down. Would the fall never come to an end?",
    color: "blue",
    page: 4,
    when: "18 Nov",
  },
  {
    id: "e5",
    kind: "highlight",
    quote: "What is the use of a book without pictures or conversations?",
    color: "magenta",
    page: 1,
    when: "18 Nov",
  },
  {
    id: "e6",
    kind: "note",
    quote: "she had plenty of time as she went down to look about her",
    color: "yellow",
    words: "A fall slow enough to be bored in.",
    page: 3,
    when: "18 Nov",
  },
];

const FILTERS = [
  ["all", "All"],
  ["highlight", "Highlights"],
  ["note", "Notes"],
] as const;

const ROUND =
  "grid size-10 shrink-0 place-items-center rounded-full outline-none transition-[scale,background-color] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-90";

function EntryRow({ entry, onOpen }: { entry: Entry; onOpen: () => void }) {
  const ref = useRef<HTMLButtonElement>(null);
  // A note saved just now drops in and holds a tint for a moment.
  useLayoutEffect(() => {
    if (!entry.fresh) return;
    ref.current?.animate(
      [
        {
          opacity: 0,
          transform: "translateY(-10px)",
          backgroundColor:
            "color-mix(in srgb, var(--yellow-secondary) 55%, transparent)",
        },
        {
          opacity: 1,
          transform: "none",
          backgroundColor:
            "color-mix(in srgb, var(--yellow-secondary) 55%, transparent)",
          offset: 0.3,
        },
        { opacity: 1, transform: "none", backgroundColor: "transparent" },
      ],
      { duration: 1400, easing: "ease-out" },
    );
  }, [entry.fresh]);
  return (
    <button
      ref={ref}
      type="button"
      onClick={onOpen}
      className="-mx-2 block w-[calc(100%+1rem)] rounded-xl border-b border-border/50 px-2 py-3 text-left outline-none last:border-b-0 focus-visible:ring-2 focus-visible:ring-ring/60 active:bg-foreground/[0.04]"
    >
      {entry.quote && (
        <span
          className="block border-l-[3px] pl-2.5 font-serif text-[15.5px] leading-[1.4]"
          style={{ borderColor: `var(--${entry.color}-secondary)` }}
        >
          {entry.quote}
        </span>
      )}
      {entry.words && (
        <span
          className={cn(
            "block text-[14.5px] leading-[1.45]",
            entry.quote && "mt-1.5",
          )}
        >
          {entry.words}
        </span>
      )}
      <span className="mt-1 block text-[12px] text-muted-foreground tabular-nums">
        p. {entry.page}, {entry.when}
      </span>
    </button>
  );
}

export function NotesKeyboardIdea() {
  const [params] = useSearchParams();
  const wanted = params.get("keyboard");
  const [open, setOpen] = useState(false);
  const dock = useKeyboardDock({
    open,
    opensTo: "keyboard",
    keyboard: wanted === "drawn" || wanted === "system" ? wanted : "auto",
  });
  const [entries, setEntries] = useState(ENTRIES);
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const [saved, setSaved] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  /** The notes took the keyboard's place at some point of this visit. */
  const looked = useRef(false);
  if (dock.mode === "panel") looked.current = true;
  else if (!dock.present) looked.current = false;

  useEffect(() => {
    if (!saved) return;
    const timer = window.setTimeout(() => setSaved(false), 1600);
    return () => window.clearTimeout(timer);
  }, [saved]);

  // The field grows with its words, to five lines.
  useLayoutEffect(() => {
    const field = dock.fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(132, field.scrollHeight)}px`;
  }, [text, dock.fieldRef, dock.present]);

  const typing = dock.mode === "keyboard";
  const ready = text.trim().length > 0;
  const save = () => {
    if (!ready) return;
    setEntries((all) => [
      {
        id: `new-${all.length}`,
        kind: "note",
        words: text.trim(),
        page: 12,
        when: "Now",
        fresh: true,
      },
      ...all.map((entry) => ({ ...entry, fresh: false })),
    ]);
    setText("");
    setFilter("all");
    if (looked.current) {
      // The keyboard gives way to the notes, with the note at their top.
      dock.show("panel");
      list.current?.scrollTo({ top: 0 });
      return;
    }
    // A note that was only written: back to the page.
    setOpen(false);
    setSaved(true);
  };
  const shown = entries.filter(
    (entry) => filter === "all" || entry.kind === filter,
  );

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage onTap={() => setOpen(false)} />
      {!open && (
        <div className="absolute inset-x-0 bottom-0 flex justify-center pb-[calc(env(safe-area-inset-bottom)+1.5rem)]">
          {saved ? (
            <p
              role="status"
              className="grid h-10 place-items-center rounded-full bg-foreground px-4 text-[13px] font-medium text-background"
            >
              Saved to notebook
            </p>
          ) : (
            <Button
              variant="secondary"
              className="rounded-full"
              onClick={() => setOpen(true)}
            >
              <PencilLine aria-hidden="true" />
              Jot
            </Button>
          )}
        </div>
      )}
      <KeyboardDock
        dock={dock}
        label="Jot a note"
        standIn={
          wanted === "system" ? undefined : (
            <DrawnKeyboard fieldRef={dock.fieldRef} />
          )
        }
        bar={
          // Telegram's measures: 8 px from the edges and from the tray
          // below, 6 px between the field and its button.
          <div className="flex items-end gap-1.5 p-2">
            <div className="keyboard-dock-glass relative flex min-w-0 flex-1 items-end rounded-[20px] py-1 pr-10 pl-4">
              <textarea
                ref={dock.fieldRef}
                {...dock.fieldProps}
                value={text}
                onChange={(event) => setText(event.target.value)}
                rows={1}
                aria-label="Write a note"
                placeholder="Write a note…"
                // 16 px: a smaller field makes Safari zoom the page.
                className="min-h-8 min-w-0 flex-1 resize-none bg-transparent py-1 text-[16px] leading-6 outline-none placeholder:text-muted-foreground"
              />
              <button
                type="button"
                aria-label={typing ? "Show notes" : "Show keyboard"}
                {...dock.toggleProps}
                className="absolute right-1 bottom-1 grid size-8 place-items-center rounded-full text-muted-foreground outline-none transition-[scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-ring/60 active:scale-90"
              >
                {typing ? (
                  <NotebookText className="size-[21px]" strokeWidth={1.6} />
                ) : (
                  <Keyboard className="size-[21px]" strokeWidth={1.6} />
                )}
              </button>
            </div>
            <button
              type="button"
              aria-label={ready ? "Save note" : "Close note field"}
              // The press must not take the field's focus before the save.
              // On iOS a tap is a mouse press too.
              onPointerDown={(event) => event.preventDefault()}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => (ready ? save() : setOpen(false))}
              className={cn(
                ROUND,
                ready
                  ? "bg-foreground text-background"
                  : "keyboard-dock-glass text-muted-foreground",
              )}
            >
              {ready ? (
                <ArrowUp className="size-5" strokeWidth={2.2} />
              ) : (
                <ChevronDown className="size-[22px]" strokeWidth={1.8} />
              )}
            </button>
          </div>
        }
        panel={
          <>
            <div className="flex shrink-0 items-center gap-1 px-4 pt-3 pb-1.5 text-[13px]">
              {FILTERS.map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={filter === id}
                  onClick={() => setFilter(id)}
                  className="rounded-full px-3 py-1 text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/60 aria-pressed:bg-foreground/[0.07] aria-pressed:text-foreground"
                >
                  {label}
                </button>
              ))}
              <span className="ml-auto font-numeric text-[12px] text-muted-foreground tabular-nums">
                {shown.length}
              </span>
            </div>
            <div
              ref={list}
              className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pb-[calc(env(safe-area-inset-bottom)+0.75rem)]"
            >
              {shown.map((entry) => (
                <EntryRow
                  key={entry.id}
                  entry={entry}
                  onOpen={() => setOpen(false)}
                />
              ))}
            </div>
          </>
        }
      />
    </div>
  );
}
