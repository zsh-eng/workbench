import { BasicStats } from "@/components/stats/basic";
import EmptyStats from "@/components/stats/empty";
import StudyHistory from "@/components/stats/history";
import { useState } from "react";
import type { FrameSpecimenProps } from "./selection";
import { sampleReviewLogs, sampleDays } from "./stats-fixture";

import { StudyTime } from "./study-time/StudyTime";
import { sampleYear } from "./study-time/fixture";

const DAYS: Record<string, number> = { quarter: 90, week: 7, none: 0 };

/**
 * The Stats page's charts on sample review history. The route reads the
 * review log from IndexedDB, so this frame arranges the same charts with the
 * route's classes.
 */
export function StatsSpecimen({ state }: FrameSpecimenProps) {
  const [days] = useState(() =>
    state === "year" ? sampleYear() : sampleDays(sampleReviewLogs(DAYS[state] ?? 90)),
  );
  if (new URLSearchParams(location.search).get("variant") === "time")
    return <StudyTime days={days} />;
  return (
    <div className="min-h-svh bg-muted px-2 pt-20 pb-12 dark:bg-background md:px-0 md:pt-8">
      <div className="mx-auto flex h-full w-full flex-col gap-2 pb-6 md:px-24 xl:w-2/3">
        {days.length > 0 ? (
          <>
            <BasicStats days={days} />
            <StudyHistory days={days} />
          </>
        ) : (
          <EmptyStats />
        )}
      </div>
    </div>
  );
}
