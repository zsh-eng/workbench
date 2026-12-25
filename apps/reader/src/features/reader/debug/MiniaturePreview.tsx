import { useState } from "react";
import { ChevronLeft, RotateCcw } from "lucide-react";
import { Link } from "react-router-dom";
import { Miniature, type Subject } from "@/components/Miniature";

const samples = {
  highlights: ["Highlights", "Highlight saved", "Call me Ishmael."],
  notes: ["Notebook", "Note saved", "Moby-Dick · Chapter 1"],
  sessions: ["Sessions", "Reading time", "24 minutes today"],
} as const;

export default function MiniaturePreview() {
  const [subject, select] = useState<Subject>("highlights");
  const [replay, repeat] = useState(0);
  const [, title, detail] = samples[subject];
  const key = subject + replay;
  return (
    <main className="mx-auto flex min-h-dvh max-w-lg flex-col bg-background px-3 pb-[max(18px,env(safe-area-inset-bottom))] pt-[max(10px,env(safe-area-inset-top))] text-foreground">
      <header className="flex items-center justify-between">
        <Link
          to="/debug/reading-prompts"
          aria-label="Back to reading prompts"
          className="grid size-11 place-items-center"
        >
          <ChevronLeft size={22} />
        </Link>
        <h1 className="font-semibold">Miniatures</h1>
        <button
          onClick={() => repeat((n) => n + 1)}
          aria-label="Replay animation"
          className="grid size-11 place-items-center"
        >
          <RotateCcw size={18} />
        </button>
      </header>
      <div className="my-3 flex rounded-xl bg-secondary p-1" role="group" aria-label="Miniature">
        {(Object.keys(samples) as Subject[]).map((name) => (
          <button
            key={name}
            aria-pressed={name === subject}
            onClick={() => {
              select(name);
              repeat((n) => n + 1);
            }}
            className="min-h-11 flex-1 rounded-lg text-sm font-medium text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground aria-pressed:shadow-sm"
          >
            {samples[name][0]}
          </button>
        ))}
      </div>
      <button
        className="mx-auto grid flex-1 place-items-center"
        aria-label="Play again"
        onClick={() => repeat((n) => n + 1)}
      >
        <Miniature subject={subject} key={key} className="size-48" />
      </button>
      <p className="mb-6 text-center text-xs text-muted-foreground">
        Sample message · Tap the illustration to replay
      </p>
      <div className="reading-prompt">
        <span className="reading-prompt-paper" aria-hidden />
        <Miniature subject={subject} key={key} className="reading-prompt-art size-16" />
        <div className="reading-copy">
          <span className="reading-book-title">{title}</span>
          <span className="reading-label">{detail}</span>
        </div>
      </div>
    </main>
  );
}
