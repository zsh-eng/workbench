import { KeyboardDock, useKeyboardDock } from "@/components/ui/keyboard-dock";
import { SamplePage } from "@/features/elements/specimens/SamplePage";
import { cn } from "@/lib/utils";
import {
  ArrowUp,
  ChevronDown,
  ChevronUp,
  Keyboard,
  NotebookText,
} from "lucide-react";
import { useLayoutEffect, useRef, useState, type SyntheticEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { DrawnKeyboard } from "./DrawnKeyboard";

/*
 * Design ideas → Notes and the keyboard, on a made-up notebook. The note
 * field stays out of the sheet, at the foot of the page, and the notebook
 * is a panel as tall as the keyboard, after Telegram's stickers. Tap the
 * field and the keyboard slides over the notebook; the field does not
 * move. The button at its left brings the notebook back. Saving a note
 * puts the keyboard away, and the note is at the top of the notebook.
 * `?keyboard=drawn` always draws the stand-in keyboard, `system` never.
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

/** A bar button keeps the field's focus, so the keyboard stays for it. */
const keepFocus = (event: SyntheticEvent) => event.preventDefault();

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
  const dock = useKeyboardDock({
    keyboard: wanted === "drawn" || wanted === "system" ? wanted : "auto",
  });
  const [entries, setEntries] = useState(ENTRIES);
  const [text, setText] = useState("");
  const [filter, setFilter] = useState<(typeof FILTERS)[number][0]>("all");
  const list = useRef<HTMLDivElement>(null);

  // The field grows with its words, to five lines.
  useLayoutEffect(() => {
    const field = dock.fieldRef.current;
    if (!field) return;
    field.style.height = "auto";
    field.style.height = `${Math.min(132, field.scrollHeight)}px`;
  }, [text, dock.fieldRef]);

  const showsNotes = dock.mode === "panel" || dock.mode === "expanded";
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
    // The keyboard gives way to the notebook, with the note at its top.
    dock.open("panel");
    list.current?.scrollTo({ top: 0 });
  };
  const shown = entries.filter(
    (entry) => filter === "all" || entry.kind === filter,
  );

  return (
    <div className="relative h-dvh w-full overflow-hidden bg-background">
      <SamplePage onTap={dock.close} />
      <KeyboardDock
        dock={dock}
        label="Notebook"
        standIn={<DrawnKeyboard fieldRef={dock.fieldRef} />}
        bar={
          <div className="flex items-end gap-1.5 px-2.5 pt-1.5 pb-2.5">
            <button
              type="button"
              aria-label={showsNotes ? "Show keyboard" : "Show notebook"}
              onPointerDown={keepFocus}
              onClick={() => dock.open(showsNotes ? "keyboard" : "panel")}
              className={cn(ROUND, "text-muted-foreground")}
            >
              {showsNotes ? (
                <Keyboard className="size-[22px]" strokeWidth={1.6} />
              ) : (
                <NotebookText className="size-[22px]" strokeWidth={1.6} />
              )}
            </button>
            <textarea
              ref={dock.fieldRef}
              {...dock.fieldProps}
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={1}
              aria-label="Write a note"
              placeholder="Write a note…"
              // 16 px: a smaller field makes Safari zoom the page.
              className="min-h-10 min-w-0 flex-1 resize-none rounded-[20px] bg-foreground/[0.05] px-4 py-[9px] text-[16px] leading-[22px] outline-none placeholder:text-muted-foreground"
            />
            {ready ? (
              <button
                type="button"
                aria-label="Save note"
                onPointerDown={keepFocus}
                onClick={save}
                className={cn(ROUND, "bg-foreground text-background")}
              >
                <ArrowUp className="size-5" strokeWidth={2.2} />
              </button>
            ) : (
              showsNotes && (
                <button
                  type="button"
                  aria-label={
                    dock.mode === "expanded"
                      ? "Smaller notebook"
                      : "Full-height notebook"
                  }
                  onClick={() =>
                    dock.open(dock.mode === "expanded" ? "panel" : "expanded")
                  }
                  className={cn(ROUND, "text-muted-foreground")}
                >
                  {dock.mode === "expanded" ? (
                    <ChevronDown className="size-[22px]" strokeWidth={1.6} />
                  ) : (
                    <ChevronUp className="size-[22px]" strokeWidth={1.6} />
                  )}
                </button>
              )
            )}
          </div>
        }
        panel={
          <>
            <div className="flex shrink-0 items-center gap-1 px-4 pb-1.5 text-[13px]">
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
                <EntryRow key={entry.id} entry={entry} onOpen={dock.close} />
              ))}
            </div>
          </>
        }
      />
    </div>
  );
}
