import { BasicStats } from "@/components/stats/basic";
import EmptyStats from "@/components/stats/empty";
import { Heatmap } from "@/components/stats/heatmap";
import { TimeOfDayChart } from "@/components/stats/radial-time-of-day";
import { RatingPieChart } from "@/components/stats/rating-pie-chart";
import { ReviewChart } from "@/components/stats/review-chart";
import { TimeBarChart } from "@/components/stats/time-bar-chart";
import { db } from "@/lib/db/persistence";
import { readReviewDays, rebuildReviewDays, studyZone } from "@/lib/db/review-stats";
import { useStatisticsClock } from "@/components/hooks/use-clock";
import { useCallback, useEffect, useState } from "react";
import { useStored } from "@/lib/db/use-stored";
import { Loader2 } from "lucide-react";

export default function StatsRoute() {
  useStatisticsClock();
  const zone = studyZone();
  const days = useStored(
    db,
    "reviewStats",
    useCallback(() => readReviewDays(db, zone), [zone]),
    zone,
  );
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (days === null) void rebuildReviewDays(db, zone).catch(setError);
  }, [days, zone]);
  if (error) throw error;
  if (!days) {
    return (
      <div className="flex flex-col h-full col-start-1 col-end-13 xl:col-start-3 xl:col-end-11 md:px-24 pb-6 gap-2 animate-fade-in">
        <div className="flex flex-col h-full min-h-96 justify-center items-center">
          <Loader2 className="w-16 h-16 animate-spin text-primary" />
        </div>
      </div>
    );
  }

  const hasStats = days.length > 0;

  return (
    <div className="flex flex-col h-full col-start-1 col-end-13 xl:col-start-3 xl:col-end-11 md:px-24 pb-6 gap-2 animate-fade-in">
      {hasStats ? (
        <>
          <BasicStats days={days} />
          <Heatmap days={days} />
          <TimeBarChart days={days} />
          <div className="flex sm:flex-row flex-col gap-2 w-full">
            <RatingPieChart days={days} />
            <TimeOfDayChart days={days} />
          </div>
          <ReviewChart days={days} />
        </>
      ) : (
        <EmptyStats />
      )}
    </div>
  );
}
