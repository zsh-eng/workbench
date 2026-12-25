import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  Sprout,
  CheckCheck,
} from "lucide-react";
import { useRef, useState } from "react";
import type { ReviewDay } from "@/lib/db/review-stats";
import { addStudyDays, studyDayDate } from "@/lib/study-day";
import { cn } from "@/lib/utils";

const dateLabel = (key: string, today: string) =>
  studyDayDate(key).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: key.slice(0, 4) === today.slice(0, 4) ? undefined : "numeric",
  });

function elapsed(ms: number) {
  if (!ms) return "0m";
  if (ms < 60000) return "<1m";
  const minutes = Math.round(ms / 60000);
  return minutes < 60
    ? minutes + "m"
    : Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

export function StudyWeek({
  days,
  today,
}: {
  days: ReviewDay[];
  today: string;
}) {
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number>();
  const gesture = useRef<{ x: number; id: number; drag: boolean }>();
  const end = addStudyDays(today, -offset * 7);
  const start = addStudyDays(end, -6);
  const week = days.filter((day) => day.date >= start && day.date <= end);
  const bars = Array.from({ length: 7 }, (_, i) => {
    const date = addStudyDays(start, i);
    return { date, total: week.find((d) => d.date === date)?.total ?? 0 };
  });
  const peak = Math.max(1, ...bars.map((bar) => bar.total));
  const date = selected === undefined ? undefined : bars[selected].date;
  const range = date ? week.filter((day) => day.date === date) : week;
  let total = 0,
    ms = 0,
    introduced = 0,
    again = 0,
    graded = 0;
  for (const day of range) {
    total += day.total;
    ms += Object.values(day.durations).reduce((a, b) => a + b, 0);
    introduced += day.counts.new;
    const r = day.ratings;
    graded += r.again + r.hard + r.good + r.easy;
    again += r.again;
  }
  const change = (n: number) => {
    setOffset(n);
    setSelected(undefined);
  };
  const title = date
    ? date === today
      ? "Today"
      : dateLabel(date, today)
    : offset === 0
      ? "Last 7 days"
      : dateLabel(start, today) + " – " + dateLabel(end, today);
  const nav =
    "grid size-11 place-items-center rounded-full hover:bg-muted active:scale-90 motion-safe:transition disabled:opacity-30";
  return (
    <section aria-label="Study activity" className="px-5 pt-4 pb-5 sm:px-7">
      <div className="flex items-center justify-between">
        <div aria-live="polite" aria-atomic="true">
          <div className="text-sm font-medium text-muted-foreground">
            {title}
          </div>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-semibold tracking-tight tabular-nums">
              {total.toLocaleString()}
            </span>
            <span className="font-medium">
              {total === 1 ? "review" : "reviews"}
            </span>
          </div>
        </div>
        <div className="flex items-center -mr-2">
          <button
            aria-label="Previous week"
            className={nav}
            disabled={!days.length || start <= days[0].date}
            onClick={() => change(offset + 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            aria-label="Next week"
            className={nav}
            disabled={!offset}
            onClick={() => change(offset - 1)}
          >
            <ChevronRight size={19} />
          </button>
        </div>
      </div>
      <div
        role="group"
        aria-label="Reviews by day"
        className="my-4 grid grid-cols-7 touch-pan-y select-none"
        onKeyDown={(e) => {
          if (e.key === "Escape") setSelected(undefined);
        }}
        onPointerDown={(e) => {
          if (e.isPrimary && e.button === 0)
            gesture.current = { x: e.clientX, id: e.pointerId, drag: false };
        }}
        onPointerCancel={() => {
          gesture.current = undefined;
        }}
        onPointerMove={(e) => {
          const g = gesture.current;
          if (!g || g.id !== e.pointerId || !e.buttons) return;
          if (!g.drag) {
            if (Math.abs(g.x - e.clientX) < 7) return;
            g.drag = true;
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          const box = e.currentTarget.getBoundingClientRect();
          setSelected(
            Math.min(
              6,
              Math.max(0, Math.floor(((e.clientX - box.left) * 7) / box.width)),
            ),
          );
        }}
      >
        {bars.map((bar, i) => {
          const active = i === selected;
          return (
            <button
              key={i}
              aria-label={bar.total + " reviews on " + bar.date}
              aria-pressed={active}
              className="group flex flex-col items-center gap-2 rounded-lg py-1 text-xs font-medium"
              onClick={(e) => {
                if (!e.detail || !gesture.current?.drag)
                  setSelected(active ? undefined : i);
              }}
            >
              <span className="flex h-24 w-full items-end justify-center">
                <span
                  className={cn(
                    "w-3/5 max-w-11 rounded-[12px] motion-safe:transition-[height,opacity,transform] motion-safe:duration-200 group-active:scale-95",
                    bar.total
                      ? "bg-gradient-to-t from-cyan-600 to-cyan-400 dark:from-cyan-500 dark:to-cyan-300"
                      : "bg-muted-foreground/30",
                    selected !== undefined && !active && "opacity-35",
                    active && "scale-x-110",
                  )}
                  style={{
                    height: bar.total
                      ? Math.max(8, (bar.total / peak) * 100) + "%"
                      : "4px",
                  }}
                />
              </span>
              <span
                className={cn(
                  "rounded-full px-2 py-1 motion-safe:transition-colors",
                  active
                    ? "bg-foreground text-background"
                    : "text-muted-foreground group-hover:bg-muted",
                )}
              >
                {studyDayDate(bar.date).toLocaleDateString(undefined, {
                  weekday: "short",
                })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="grid grid-cols-3 gap-1 text-center tabular-nums">
        {[
          { name: "Study time", value: elapsed(ms), Icon: Clock3 },
          { name: "New", value: introduced.toLocaleString(), Icon: Sprout },
          {
            name: "Hard or better",
            value: graded
              ? Math.round((100 * (graded - again)) / graded) + "%"
              : "—",
            Icon: CheckCheck,
          },
        ].map(({ name, value, Icon }) => (
          <div key={name}>
            <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
              <Icon
                aria-hidden
                size={14}
                className="hidden min-[380px]:block"
              />
              {name}
            </div>
            <div className="mt-1 font-semibold">{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
