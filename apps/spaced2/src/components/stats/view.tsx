import { useState, type ReactNode } from "react";
import { useStatisticsClock } from "@/components/hooks/use-clock";
import { studyDayKey } from "@/lib/study-day";
import type { ReviewDay } from "@/lib/db/review-stats";
import { StudyTime } from "./StudyTime";
import { BasicStats } from "./basic";
import { StudyActivity } from "./study-activity";
import EmptyStats from "./empty";

export function StatsView({ days, children }: { days?: ReviewDay[]; children: ReactNode }) {
  const [showCounts, setShowCounts] = useState(false);
  const today = studyDayKey(useStatisticsClock());
  return (
    <div className="col-span-12 mx-auto flex w-full min-w-0 max-w-[736px] flex-col gap-3 px-1 pb-6 md:w-[calc(100%-8rem)] md:px-8">
      {days === undefined ? (
        <header className="px-1">
          <h1 className="text-2xl font-semibold">Study time</h1>
          <p className="mt-3 text-sm text-muted-foreground">
            Spaced records study time when you grade a card. Each study day starts at 4 am.
          </p>
        </header>
      ) : days.length ? (
        <>
          <StudyTime key={today} days={days} today={today} />
          <BasicStats days={days} />
          <details
            onToggle={(event) => setShowCounts(event.currentTarget.open)}
            className="rounded-xl border bg-card shadow-sm"
          >
            <summary className="cursor-pointer px-5 py-4 text-sm font-medium sm:px-7">
              Review counts
            </summary>
            {showCounts && <StudyActivity key={today} days={days} today={today} />}
          </details>
        </>
      ) : (
        <EmptyStats />
      )}
      {children}
    </div>
  );
}
