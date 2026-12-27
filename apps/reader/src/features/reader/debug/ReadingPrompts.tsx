import { ArrowRight, ChevronLeft, RotateCcw, X } from "lucide-react";
import { lazy, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { RatingControl } from "@/components/BookRating";
import { READING_STATUS_LABELS } from "@/components/BookStatusSheet";
import type { BookRating } from "@/data/books";
import {
  SAMPLE_BOOK_TITLE,
  SAMPLE_PARAGRAPHS,
} from "@/features/design/screens/specimens/SamplePage";
import { getReaderStatusPrompt, type ReaderStatusAction } from "../hooks/use-reader-status-prompt";
import { ReadingPrompt } from "../ReadingPrompt";

const MiniaturePreview = lazy(() => import("./MiniaturePreview"));
const CoverPreview = lazy(() => import("./CoverPreview"));

const layouts = ["Current", "Book", "Status", "Question"] as const;
type Layout = (typeof layouts)[number];
const situations = {
  New: null,
  "Want to read": "want-to-read",
  Return: "dnf",
  "Last page": "reading",
} as const;
type Situation = keyof typeof situations;

function Choices<T extends string>({
  label,
  options,
  value,
  select,
}: {
  label: string;
  options: readonly T[];
  value: T;
  select: (choice: T) => void;
}) {
  return (
    <div
      role="group"
      aria-label={label}
      className="flex rounded-xl bg-secondary p-1 text-[13px] font-medium"
    >
      {options.map((option) => (
        <button
          key={option}
          aria-pressed={value === option}
          onClick={() => select(option)}
          className="min-h-10 flex-auto rounded-lg px-1 text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
        >
          {option}
        </button>
      ))}
    </div>
  );
}

function decision(layout: Layout, prompt: ReaderStatusAction) {
  if (layout === "Current") return;
  const finish = prompt.targetStatus === "finished";
  const action = finish ? "Mark as finished" : "Mark as reading";
  const dismiss = (
    <button
      className="reading-dismiss"
      onClick={prompt.onDismiss}
      aria-label="Dismiss reading status prompt"
    >
      <X size={15} strokeWidth={2.15} aria-hidden />
    </button>
  );

  if (layout === "Book")
    return (
      <>
        <button onClick={prompt.onConfirm} className="reading-copy reading-action py-1 text-left">
          <span className="line-clamp-2 max-w-full text-[15px] font-semibold leading-tight">
            {SAMPLE_BOOK_TITLE}
          </span>
          <span className="mt-0.5 inline-flex items-center gap-1 text-[13px] font-medium text-muted-foreground">
            {action}
            <ArrowRight size={14} aria-hidden />
          </span>
        </button>
        {dismiss}
      </>
    );

  if (layout === "Status")
    return (
      <>
        <div className="reading-action flex flex-wrap items-center justify-between gap-x-1 py-1">
          <div>
            <div className="text-xs text-muted-foreground">Library status</div>
            <div className="text-sm font-semibold">
              {prompt.previousStatus ? READING_STATUS_LABELS[prompt.previousStatus] : "Not set"}
            </div>
          </div>
          <button
            onClick={prompt.onConfirm}
            className="min-h-11 text-[13px] font-semibold active:opacity-60"
          >
            <span className="rounded-full bg-foreground/[0.07] px-3 py-2">{action}</span>
          </button>
        </div>
        {dismiss}
      </>
    );

  return (
    <div className="reading-action col-span-2 col-start-2 row-start-1 py-1">
      <div className="text-base font-semibold">
        {finish
          ? "Finished this book?"
          : prompt.previousStatus === "dnf"
            ? "Giving it another try?"
            : "Started this book?"}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 text-sm">
        <button className="min-h-11 font-semibold active:opacity-60" onClick={prompt.onConfirm}>
          <span className="rounded-full bg-primary px-3.5 py-2 text-primary-foreground">
            {action}
          </span>
        </button>
        <button
          className="min-h-11 text-muted-foreground active:opacity-60"
          onClick={prompt.onDismiss}
        >
          Not now
        </button>
      </div>
    </div>
  );
}

// Remount for each replay. Only this sample owns the decision and stars.
function Example({ layout, situation }: { layout: Layout; situation: Situation }) {
  const [confirmed, setConfirmed] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  const [rating, setRating] = useState<BookRating>();
  const status = getReaderStatusPrompt(situations[situation], situation === "Last page");
  if (!status || dismissed) return null;
  const prompt: ReaderStatusAction = {
    ...status,
    confirmed,
    isPending: false,
    error: "",
    onConfirm: () => setConfirmed(true),
    onDismiss: () => setDismissed(true),
  };
  return (
    <ReadingPrompt
      autoDismiss={false}
      title={SAMPLE_BOOK_TITLE}
      prompt={prompt}
      onLibrary={prompt.onDismiss}
      rating={<RatingControl layout="prompt" rating={rating} onRate={setRating} />}
    >
      {decision(layout, prompt)}
    </ReadingPrompt>
  );
}

export function ReadingPrompts() {
  const [layout, setLayout] = useState<Layout | "All">("All");
  const [situation, setSituation] = useState<Situation>("Want to read");
  const [replay, setReplay] = useState(0);
  const [preview, setPreview] = useState(false);
  const [params] = useSearchParams();
  if (params.has("miniatures")) return <MiniaturePreview />;
  if (preview) return <CoverPreview back={() => setPreview(false)} />;
  return (
    <main className="relative mx-auto flex h-dvh max-w-lg flex-col overflow-hidden bg-background pt-[env(safe-area-inset-top)] text-foreground">
      <header className="space-y-2 border-b border-border px-3 pb-3 pt-2">
        <div className="flex items-center justify-between">
          <Link
            to="/debug"
            aria-label="Back to Debug tools"
            className="grid size-11 place-items-center"
          >
            <ChevronLeft size={22} />
          </Link>
          <h1 className="text-base font-semibold">Reading prompts</h1>
          <button
            aria-label="Replay prompt"
            onClick={() => setReplay((n) => n + 1)}
            className="grid size-11 place-items-center"
          >
            <RotateCcw size={18} />
          </button>
        </div>
        <Choices
          label="Layout"
          options={["All", ...layouts] as const}
          value={layout}
          select={setLayout}
        />
        <Choices
          label="Sample"
          options={Object.keys(situations) as Situation[]}
          value={situation}
          select={setSituation}
        />
        <div className="flex items-center justify-center gap-6 text-sm font-semibold">
          <Link to="?miniatures" className="flex min-h-11 items-center gap-2">
            Miniatures <ArrowRight size={16} aria-hidden />
          </Link>
          <button className="flex min-h-11 items-center gap-2" onClick={() => setPreview(true)}>
            Cover &amp; Undo <ArrowRight size={16} aria-hidden />
          </button>
        </div>
        <p className="text-center text-xs text-muted-foreground">
          Preview only. Your library stays unchanged.
        </p>
      </header>
      {layout === "All" ? (
        <div
          key={[situation, replay].join("-")}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 py-5 pb-[calc(24px+env(safe-area-inset-bottom))]"
        >
          {layouts.map((option) => (
            <section key={option} className="mx-auto max-w-[414px]">
              <h2 className="mb-2 pl-2 text-[13px] font-medium text-muted-foreground">{option}</h2>
              <div className="min-h-[82px]">
                <Example layout={option} situation={situation} />
              </div>
            </section>
          ))}
        </div>
      ) : (
        <>
          <article className="min-h-0 flex-1 overflow-hidden px-6 pt-7 font-serif text-[19px] leading-[1.55]">
            {situation === "Last page" ? (
              <>
                <p>
                  So she sat on, with closed eyes, and half believed herself in Wonderland, though
                  she knew she had but to open them again, and all would change to dull reality.
                </p>
                <p className="mt-10 text-center text-xs tracking-[0.22em]">THE END</p>
              </>
            ) : (
              SAMPLE_PARAGRAPHS.map((text) => (
                <p key={text.slice(0, 24)} className="indent-5">
                  {text}
                </p>
              ))
            )}
          </article>
          <div className="absolute inset-x-3 bottom-[calc(12px+env(safe-area-inset-bottom))]">
            <Example
              key={[layout, situation, replay].join("-")}
              layout={layout}
              situation={situation}
            />
          </div>
        </>
      )}
    </main>
  );
}
