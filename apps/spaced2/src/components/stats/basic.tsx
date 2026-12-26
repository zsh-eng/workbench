import { addStudyDays, studyDayKey } from "@/lib/study-day";
import { useStatisticsClock } from "@/components/hooks/use-clock";
import { StudyActivity } from "./study-activity";
import { Card } from "@/components/ui/card";
import * as React from "react";
import type { ReviewDay } from "@/lib/db/review-stats";

interface BasicStatsProps {
  days: ReviewDay[];
}

export function BasicStats({ days }: BasicStatsProps) {
  const clock = useStatisticsClock();
  const stats = React.useMemo(() => {
    const totalDays = days.length;
    const totalReviews = days.reduce((total, day) => total + day.total, 0);
    const reviewsPerDay = totalDays ? Math.round((totalReviews / totalDays) * 10) / 10 : 0;
    const sortedDays = days.map((day) => day.date);
    const today = studyDayKey(clock);
    let currentStreak = 0;
    let longestStreak = 0;
    let streak = 0;

    for (let i = 0; i < sortedDays.length; i++) {
      if (i > 0 && addStudyDays(sortedDays[i - 1], 1) === sortedDays[i]) {
        streak++;
      } else {
        streak = 1;
      }

      longestStreak = Math.max(longestStreak, streak);

      // Check if streak is current (includes today)
      if (sortedDays[i] === today) {
        currentStreak = streak;
      }
    }

    return {
      totalReviews,
      reviewsPerDay,
      totalDays,
      currentStreak,
      longestStreak,
    };
  }, [days, clock]);

  return (
    <Card>
      <StudyActivity key={studyDayKey(clock)} days={days} today={studyDayKey(clock)} />
      <h2 className="mx-5 border-t pt-4 text-sm font-medium text-muted-foreground sm:mx-7">
        All time
      </h2>
      <div className="mx-5 grid grid-cols-2 gap-x-4 gap-y-3 py-4 sm:mx-7 sm:grid-cols-5">
        {[
          ["Total Reviews", stats.totalReviews.toLocaleString()],
          ["Reviews/Day", stats.reviewsPerDay],
          ["Days Studied", stats.totalDays.toLocaleString()],
          ["Current Streak", stats.currentStreak],
          ["Longest Streak", stats.longestStreak],
        ].map(([label, value]) => (
          <div
            key={label}
            className="flex flex-col items-center gap-1 first:col-span-2 sm:first:col-span-1"
          >
            <span className="font-medium tabular-nums">{value}</span>
            <span className="text-xs text-muted-foreground">{label}</span>
          </div>
        ))}
      </div>
    </Card>
  );
}
