import { BasicStats } from "@/components/stats/basic";
import EmptyStats from "@/components/stats/empty";
import { db } from "@/lib/db/persistence";
import { readReviewDays, rebuildReviewDays, studyZone } from "@/lib/db/review-stats";
import { useStatisticsClock } from "@/components/hooks/use-clock";
import { lazy, Suspense, useCallback, useEffect, useState } from "react";
import { useStored } from "@/lib/db/use-stored";
import { RestoreFrame } from "@/components/sync-status";
import type { ReviewDay } from "@/lib/db/review-stats";

const StudyHistory = lazy(() =>
  import("@/components/stats/history").catch(() => ({
    default: () => (
      <div role="alert" className="p-5 text-center">
        <p>Couldn’t load the detailed charts.</p>
        <button className="text-primary underline" onClick={() => window.location.reload()}>
          Reload Spaced
        </button>
      </div>
    ),
  })),
);

// Profile is the entry point to Stats. Only warm existing daily summaries.
// Revalidate on mount and discard the in-memory copy on any history change.
let warm: { zone: string; days: ReviewDay[] } | undefined;
let revision = 0;
function invalidate() {
  revision++;
  warm = undefined;
}
db.subscribe("reviewStats", invalidate);
db.subscribe("reviewLogOperations", invalidate);

export async function warmStats() {
  const zone = studyZone();
  if (warm?.zone === zone) return;
  const version = revision;
  const days = await readReviewDays(db, zone);
  if (days && version === revision) warm = { zone, days };
}

export default function StatsRoute() {
  useStatisticsClock();
  const zone = studyZone();
  const stored = useStored(
    db,
    "reviewStats",
    useCallback(() => readReviewDays(db, zone), [zone]),
    zone,
  );
  const days = stored === undefined && warm?.zone === zone ? warm.days : stored;
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    if (days === null) void rebuildReviewDays(db, zone).catch(setError);
  }, [days, zone]);
  if (error) throw error;
  if (!days) return <RestoreFrame page="stats" />;

  const hasStats = days.length > 0;

  return (
    <div className="flex flex-col h-full col-start-1 col-end-13 xl:col-start-3 xl:col-end-11 md:px-24 pb-6 gap-2">
      {hasStats ? (
        <>
          <BasicStats days={days} />
          <Suspense fallback={null}>
            <StudyHistory days={days} />
          </Suspense>
        </>
      ) : (
        <EmptyStats />
      )}
    </div>
  );
}
