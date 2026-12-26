import { StatsView } from "@/components/stats/view";
import StudyHistory from "@/components/stats/history";
import { useState } from "react";
import type { FrameSpecimenProps } from "./selection";
import { sampleReviewLogs, sampleDays } from "./stats-fixture";

import { sampleYear } from "./study-time/fixture";

const DAYS: Record<string, number> = { quarter: 90, week: 7, none: 0 };

export function StatsSpecimen({ state }: FrameSpecimenProps) {
  const [days] = useState(() =>
    state === "year" ? sampleYear() : sampleDays(sampleReviewLogs(DAYS[state] ?? 90)),
  );
  return (
    <div className="min-h-svh bg-muted px-2 pt-20 pb-12 dark:bg-background md:px-0 md:pt-8">
      <StatsView days={days}>{days.length > 0 && <StudyHistory days={days} />}</StatsView>
    </div>
  );
}
