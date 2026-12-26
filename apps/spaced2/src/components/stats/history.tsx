import { Heatmap } from "@/components/stats/heatmap";
import { TimeOfDayChart } from "@/components/stats/radial-time-of-day";
import { RatingPieChart } from "@/components/stats/rating-pie-chart";
import { ReviewChart } from "@/components/stats/review-chart";
import { TimeBarChart } from "@/components/stats/time-bar-chart";
import type { ReviewDay } from "@/lib/db/review-stats";

export default function StudyHistory({ days }: { days: ReviewDay[] }) {
  return (
    <>
      <Heatmap days={days} />
      <TimeBarChart days={days} />
      <div className="flex sm:flex-row flex-col gap-2 w-full">
        <RatingPieChart days={days} />
        <TimeOfDayChart days={days} />
      </div>
      <ReviewChart days={days} />
    </>
  );
}
