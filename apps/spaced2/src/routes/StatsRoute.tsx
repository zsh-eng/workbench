import { statsCache } from "@/lib/db/stats-cache";
import { lazy, Suspense, useSyncExternalStore } from "react";
import { StatsView } from "@/components/stats/view";

export { warmStudyIcons } from "@/components/stats/StudyTime";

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

export default function StatsRoute() {
  const { days, error } = useSyncExternalStore(statsCache.subscribe, statsCache.getSnapshot);
  return (
    <StatsView days={days}>
      {error && (
        <div role="alert" className="px-4 text-sm">
          Couldn’t refresh your stats.{" "}
          <button className="text-primary underline" onClick={statsCache.retry}>
            Retry
          </button>
        </div>
      )}
      {days && days.length > 0 && (
        <Suspense fallback={null}>
          <StudyHistory days={days} />
        </Suspense>
      )}
    </StatsView>
  );
}
