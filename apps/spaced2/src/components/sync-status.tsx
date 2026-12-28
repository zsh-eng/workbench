import { matchPath, useLocation } from "react-router";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { ActivityIsland } from "@workbench/background-activity/island";
import { useSyncStatus } from "@zsh-eng/local-sync/react";
import { syncProfile } from "@/lib/api";
import MemoryDB from "@/lib/db/memory";
import SyncEngine, { spacedSync } from "@/lib/sync/engine";
import { restoreStage } from "@/lib/sync/restore-island";
import { restoreIsland } from "@workbench/background-activity";
import { cn } from "@/lib/utils";

/** The sync state that the boundary and the island read. The Elements page gives a sample. */
export type SyncStatusSource = Pick<typeof SyncEngine, "subscribe" | "getSnapshot">;

/** Pages that work before the cards are on the device. */
const OPEN_WHILE_RESTORING = ["/stats", "/profile", "/login-success"];

// Stats opens immediately. Its cache withholds totals during a fresh restore.
export function SyncBoundary({
  children,
  source = SyncEngine,
}: {
  children: ReactNode;
  source?: SyncStatusSource;
}) {
  const restoring = useSyncExternalStore(source.subscribe, () => source.getSnapshot().restoring);
  const { pathname } = useLocation();
  // Profile selection reloads the page. The selected account's first /me
  // may still be in flight, so an empty store isn't yet an empty library.
  const checking = useSyncStatus(
    spacedSync,
    (sync) => !!syncProfile?.userId && sync.auth.status === "unknown" && sync.running,
  );
  const awaitingCards = useSyncExternalStore(
    MemoryDB.subscribe,
    () => checking && MemoryDB.getSnapshot().getCards().length === 0,
  );
  if (awaitingCards && matchPath("/", pathname)) return <RestoreFrame page="review" />;
  if (restoring === "cards" && !OPEN_WHILE_RESTORING.includes(pathname))
    return <RestoreFrame page={matchPath("/", pathname) ? "review" : "list"} />;
  return children;
}

/**
 * A page's frame while its records restore: the shape it will have, quiet
 * and still, so nothing moves when the page arrives. No words: the island
 * says what is happening.
 */
export function RestoreFrame({ page }: { page: "review" | "list" }) {
  const surface = "rounded-2xl bg-background/60 dark:bg-muted/30 dark:border";
  return (
    <div
      aria-busy="true"
      data-restore-frame={page}
      className="col-span-12 md:col-start-3 md:col-end-11 md:mt-12 mb-6 grid gap-2"
    >
      {page === "review" && (
        <div className={cn(surface, "pt-15 medium:pt-14 medium:pb-px medium:shadow-lg")}>
          {/* Review wraps FlashcardContent with 60px for the carousel or
              56px and a divider for paired cards. Badges start at sm. */}
          <div className="hidden sm:block h-8" />
          <div className="min-h-96 h-[55dvh] sm:h-[400px]" />
        </div>
      )}
      {page === "list" &&
        Array.from({ length: 5 }, (_, index) => (
          <div key={index} className={cn(surface, "h-16")} />
        ))}
    </div>
  );
}

/** The parts of sync's status that the island reads. */
export type RestoreSync = Parameters<typeof restoreIsland>[0];

/**
 * The restore, as the island at the top centre, which folds into
 * `children` (the Spaced icon and its due count) when the restore is done.
 */
export function RestoreIsland({
  children,
  className,
  source = SyncEngine,
  sync: given,
}: {
  children: ReactNode;
  className?: string;
  source?: SyncStatusSource;
  sync?: RestoreSync;
}) {
  const status = useSyncExternalStore(source.subscribe, source.getSnapshot);
  const connection = useSyncStatus(spacedSync, (sync) => sync.connection);
  const auth = useSyncStatus(spacedSync, (sync) => sync.auth.status);
  const failure = useSyncStatus(spacedSync, (sync) => sync.failure?.kind ?? null);
  const [phase, setPhase] = useState<"idle" | "restoring" | "done">("idle");
  if (status.restoring && phase !== "restoring") setPhase("restoring");
  if (!status.restoring && phase === "restoring") {
    // Sample once at completion. Adding the first card later is not a restore.
    const hasCards = given !== undefined || MemoryDB.getSnapshot().getCards().length > 0;
    setPhase(hasCards ? "done" : "idle");
  }
  const { content, status: words } = restoreIsland(
    given ?? {
      connection,
      auth: { status: auth },
      failure: failure ? { kind: failure } : null,
    },
    restoreStage(status),
    phase === "done",
    "Cards restored",
  );
  return (
    <ActivityIsland content={content} status={words} className={className}>
      {children}
    </ActivityIsland>
  );
}
