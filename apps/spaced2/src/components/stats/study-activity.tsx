import { ChevronLeft, ChevronRight, Clock3, Sprout, CheckCheck } from "lucide-react";
import { useMemo, useRef, useState } from "react";
import type { ReviewDay } from "@/lib/db/review-stats";
import { studyDayDate } from "@/lib/study-day";
import { studyPeriod, studySummary, type Period } from "./period";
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
  return minutes < 60 ? minutes + "m" : Math.floor(minutes / 60) + "h " + (minutes % 60) + "m";
}

export function StudyActivity({ days, today }: { days: ReviewDay[]; today: string }) {
  const [period, setPeriod] = useState<Period>("Week");
  const [offset, setOffset] = useState(0);
  const [selected, setSelected] = useState<number>();
  const gesture = useRef<{ x: number; id: number; drag: boolean }>();
  const { start, range, bars, group } = useMemo(
    () => studyPeriod(days, today, period, offset),
    [days, today, period, offset],
  );
  const peak = Math.max(1, ...bars.map((b) => b.total));
  const date = selected === undefined ? undefined : bars[selected].date;
  const { total, ms, introduced, graded, again, active, peakHour } = studySummary(
    date ? range.filter((day) => group(day.date) === date) : range,
  );
  const month = (key: string) =>
    studyDayDate(key).toLocaleDateString(undefined, { month: "long", year: "numeric" });
  const change = (n: number, unit = period) => {
    setPeriod(unit);
    setOffset(n);
    setSelected(undefined);
  };
  const title = date
    ? period === "Year"
      ? month(date)
      : date === today
        ? "Today"
        : dateLabel(date, today)
    : period === "Year"
      ? start.slice(0, 4)
      : period === "Month"
        ? month(start)
        : offset === 0
          ? "Last 7 days"
          : dateLabel(start, today) + " – " + dateLabel(bars[6].date, today);
  const firstColumn = (studyDayDate(start).getDay() + 6) % 7;
  const openMonth = (key: string) => {
    const index = (s: string) => Number(s.slice(0, 4)) * 12 + Number(s.slice(5, 7));
    change(index(today) - index(key), "Month");
  };
  const nav =
    "grid size-11 place-items-center rounded-full hover:bg-muted active:scale-90 motion-safe:transition disabled:opacity-30";
  return (
    <section aria-label="Study activity" className="px-5 pt-4 pb-5 sm:px-7">
      <div
        role="group"
        aria-label="Study period"
        className="mb-5 grid grid-cols-3 rounded-full bg-muted p-1 text-sm font-medium"
      >
        {(["Week", "Month", "Year"] as const).map((unit) => (
          <button
            key={unit}
            aria-pressed={period === unit}
            className={cn(
              "h-9 rounded-full",
              period === unit
                ? "bg-background shadow-sm"
                : "text-muted-foreground hover:text-foreground",
            )}
            onClick={() => change(0, unit)}
          >
            {unit}
          </button>
        ))}
      </div>
      <div className="flex items-center justify-between">
        <div aria-live="polite" aria-atomic="true">
          <div className="text-sm font-medium text-muted-foreground">{title}</div>
          <div className="flex items-baseline gap-2">
            <span className="text-4xl font-semibold tracking-tight tabular-nums">
              {total.toLocaleString()}
            </span>
            <span className="font-medium">{total === 1 ? "review" : "reviews"}</span>
          </div>
        </div>
        <div className="flex items-center -mr-2">
          <button
            aria-label={"Previous " + period.toLowerCase()}
            className={nav}
            disabled={!days.length || start <= days[0].date}
            onClick={() => change(offset + 1)}
          >
            <ChevronLeft size={19} />
          </button>
          <button
            aria-label={"Next " + period.toLowerCase()}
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
        aria-label={period === "Year" ? "Reviews by month" : "Reviews by day"}
        className={cn(
          "my-4 grid touch-pan-y select-none",
          period === "Year" ? "grid-cols-12" : "grid-cols-7",
          period === "Month" && "gap-1",
        )}
        onKeyDown={(e) => {
          if (e.key === "Escape") setSelected(undefined);
        }}
        onPointerDown={(e) => {
          gesture.current = undefined;
          if (period !== "Month" && e.isPrimary && e.button === 0)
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
              bars.length - 1,
              Math.max(0, Math.floor(((e.clientX - box.left) * bars.length) / box.width)),
              bars.findLastIndex((b) => b.date <= today),
            ),
          );
        }}
      >
        {period === "Month" &&
          ["M", "T", "W", "T", "F", "S", "S"].map((label, i) => (
            <span aria-hidden key={i} className="pb-1 text-center text-xs text-muted-foreground">
              {label}
            </span>
          ))}
        {bars.map((bar, i) => {
          const active = i === selected;
          if (period === "Month")
            return (
              <button
                key={bar.date}
                aria-pressed={active}
                disabled={bar.date > today}
                aria-label={bar.total + " reviews on " + bar.date}
                onClick={() => setSelected(active ? undefined : i)}
                className={cn(
                  "relative isolate h-10 rounded-xl text-sm font-medium tabular-nums disabled:opacity-25",
                  active
                    ? "bg-foreground text-background"
                    : bar.date === today
                      ? "ring-1 ring-inset ring-cyan-500"
                      : !bar.total && "text-muted-foreground",
                )}
                style={{ gridColumnStart: i === 0 ? firstColumn + 1 : undefined }}
              >
                {!active && bar.total > 0 && (
                  <span
                    className="absolute inset-0 -z-10 rounded-xl bg-cyan-500"
                    style={{ opacity: 0.1 + (0.48 * bar.total) / peak }}
                  />
                )}
                {i + 1}
              </button>
            );
          return (
            <button
              key={bar.date}
              disabled={bar.date > today}
              aria-label={
                bar.total +
                (period === "Year" ? " reviews in " + month(bar.date) : " reviews on " + bar.date)
              }
              aria-pressed={active}
              className="group flex min-w-0 flex-col items-center gap-2 rounded-lg py-1 text-xs font-medium disabled:opacity-25"
              onClick={(e) => {
                if (!e.detail || !gesture.current?.drag) setSelected(active ? undefined : i);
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
                    height: bar.total ? Math.max(8, (bar.total / peak) * 100) + "%" : "4px",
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
                  ...(period === "Year" ? { month: "narrow" } : { weekday: "short" }),
                })}
              </span>
            </button>
          );
        })}
      </div>
      <div className="mb-4 flex min-h-8 flex-wrap items-center justify-between gap-x-2 text-xs text-muted-foreground">
        <span>
          {date && period !== "Year"
            ? "Daily breakdown"
            : active + (active === 1 ? " day studied" : " days studied")}
        </span>
        {date && period === "Year" ? (
          <button
            className="flex h-8 items-center font-medium text-foreground"
            onClick={() => openMonth(date)}
          >
            View month <ChevronRight size={15} />
          </button>
        ) : date ? (
          <button
            className="h-8 font-medium text-foreground"
            onClick={() => setSelected(undefined)}
          >
            Show {period.toLowerCase()}
          </button>
        ) : (
          peakHour !== null && (
            <span>
              Most reviews at{" "}
              {new Date(2000, 0, 1, peakHour).toLocaleTimeString(undefined, { hour: "numeric" })}
            </span>
          )
        )}
      </div>
      <div className="grid grid-cols-3 gap-1 text-center tabular-nums">
        {[
          { name: "Study time", value: elapsed(ms), Icon: Clock3 },
          { name: "New cards", value: introduced.toLocaleString(), Icon: Sprout },
          {
            name: "Hard or better",
            value: graded ? Math.round((100 * (graded - again)) / graded) + "%" : "—",
            Icon: CheckCheck,
          },
        ].map(({ name, value, Icon }) => (
          <div key={name}>
            <div className="flex items-center justify-center gap-1 text-xs text-muted-foreground">
              <Icon aria-hidden size={14} className="hidden min-[380px]:block" />
              {name}
            </div>
            <div className="mt-1 font-semibold">{value}</div>
          </div>
        ))}
      </div>
    </section>
  );
}
