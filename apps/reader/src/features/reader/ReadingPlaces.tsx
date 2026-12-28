import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, ArrowRight, MonitorSmartphone } from "lucide-react";
import {
  hasLiveLiftToast,
  showLiftToast,
  useLiftToastVisible,
  type LiftToast,
} from "@/components/ui/lift-toast";
import { checkpointAnchor, movement, version } from "./handoff";
import { HandoffDevice, HandoffWords } from "./HandoffDevice";
import "./handoff.css";
import { sameReaderAnchor } from "./jump-history";
import {
  resolveHandoffCheckpointPage,
  useReaderHandoffPrompt,
} from "./hooks/use-reader-handoff-prompt";
import type {
  ReaderSessionActions,
  ReaderSessionResources,
  ReaderSessionState,
} from "./hooks/use-reader-session";
import type { ContentAnchor } from "@/lib/pagination-v2";

interface PlaceOptions {
  state: ReaderSessionState;
  actions: ReaderSessionActions;
  locate: ReaderSessionResources["locateAnchors"];
  enabled: boolean;
  scrolling: boolean;
}
type Offer = { id: string; device: string; page?: number; run: () => void };

/** Keep the action bound to the live layout, but never restart a deadline
 * because a name, page label or callback changed. */
function useOffer(offer: Offer | undefined, turns: number, jumps: number, visible: boolean) {
  const action = useRef(offer);
  const current = useRef<{ handle: LiftToast; id: string; until: number; jumps: number } | null>(
    null,
  );
  useLayoutEffect(() => {
    action.current = offer;
  }, [offer]);
  useEffect(
    () => () => {
      current.current?.handle.dismiss();
      current.current = null;
    },
    [],
  );
  useEffect(() => {
    const shown = current.current;
    if (shown && (turns >= shown.until || shown.jumps !== jumps || offer?.id !== shown.id))
      shown.handle.dismiss();
    if (!offer || shown?.id === offer.id || visible || hasLiveLiftToast()) return;
    const { device, id, page } = offer;
    const handle = showLiftToast({
      id: "reader-place",
      icon: () => <HandoffDevice id={device} />,
      message: <HandoffWords id={device} page={page} />,
      duration: page === undefined ? 6000 : 10000,
      action: {
        label: page === undefined ? "Undo" : "Continue",
        onSelect: () => {
          if (action.current?.id === id) action.current.run();
        },
      },
    });
    current.current = { handle, id, until: turns + 2, jumps };
  }, [offer, turns, jumps, visible]);
}

export function useReadingPlaces({ state, actions, locate, enabled, scrolling }: PlaceOptions) {
  const { opening, trail, navigation, pagination, jumpHistory, book } = state;
  const { currentPage, totalPages, chapterStartPages } = navigation;
  const { placePages, spread } = pagination;
  const visible = useLiftToastVisible();
  const ready = enabled && pagination.status === "ready";
  const { latest, promptState, dismissPrompt } = useReaderHandoffPrompt({
    bookId: book?.id,
    sourceFileId: book?.sourceFileId,
    enabled: ready,
    ignoredHandoff: state.ignoredHandoff,
    openedMovement: state.openedMovement,
    chapterStartPages,
    totalPages,
  });
  const remoteAnchor = useMemo(() => checkpointAnchor(latest ?? undefined), [latest]);
  const from =
    opening?.previous ??
    (opening?.local &&
    jumpHistory.entries[0]?.kind === "normal" &&
    jumpHistory.entries[1]?.kind === "handoff"
      ? jumpHistory.entries[0].anchor
      : undefined);
  const back = trail.ribbon?.visit;
  const layout = useMemo(
    () => JSON.stringify([pagination.paginationConfig, chapterStartPages]),
    [pagination.paginationConfig, chapterStartPages],
  );
  const requests = useMemo(
    () =>
      [remoteAnchor, from, back?.anchor].flatMap((anchor) =>
        anchor ? [{ anchor, id: JSON.stringify([layout, anchor]) }] : [],
      ),
    [layout, remoteAnchor, from, back?.anchor],
  );
  useEffect(() => {
    if (ready && requests.length) locate(requests, "places");
  }, [locate, requests, ready]);
  function pageOf(anchor: ContentAnchor | undefined) {
    if (!anchor) return null;
    return placePages[JSON.stringify([layout, anchor])];
  }
  const remoteExact = pageOf(remoteAnchor);
  const target =
    latest && ready && remoteExact !== undefined
      ? (remoteExact ?? resolveHandoffCheckpointPage(latest, chapterStartPages, totalPages))
      : null;
  const previous = pageOf(from);
  const origin =
    previous === undefined
      ? null
      : (previous ??
        (opening?.local
          ? resolveHandoffCheckpointPage(opening.local, chapterStartPages, totalPages)
          : 1));
  const preview = spread?.intent.kind === "preview";
  const onScreen = (n: number) =>
    scrolling
      ? n === currentPage
      : spread?.slots.some((s) => s.kind === "page" && s.page.currentPage === n);
  function go(anchor: ContentAnchor | undefined, page: number) {
    if (anchor) {
      let index = jumpHistory.entries.length - 1;
      while (index >= 0 && !sameReaderAnchor(jumpHistory.entries[index].anchor, anchor)) index--;
      if (index >= 0) {
        actions.selectHistoryVisit(index);
        return;
      }
      actions.goToAnchor(anchor, { kind: "jump", source: "handoff" });
    } else actions.jumpToHandoffPage(page);
  }
  // A late sync one turn away is already close enough. Dismiss its version
  // so reading further won't bring the same offer back.
  const turn = scrolling ? 1 : pagination.spreadConfig.columns;
  const arrived = target !== null && !preview && Math.abs(target - currentPage) <= turn;
  useEffect(() => {
    if (arrived && promptState.show) dismissPrompt();
  }, [arrived, promptState.show, dismissPrompt]);
  const continueReading = () => {
    if (target !== null) {
      if (remoteExact && remoteAnchor)
        actions.goToAnchor(remoteAnchor, { kind: "jump", source: "handoff" });
      else actions.jumpToHandoffPage(target);
      dismissPrompt();
    }
  };
  const available =
    latest && target !== null && !arrived
      ? { id: latest.deviceId, page: target, run: continueReading }
      : undefined;
  const resumed =
    opening &&
    (!latest || movement(latest) <= movement(opening.remote)) &&
    ready &&
    origin !== null &&
    trail.turns < 2 &&
    trail.jumps === 1 &&
    trail.handoff &&
    !onScreen(origin);
  const offer: Offer | undefined =
    available && promptState.show && latest
      ? { id: version(latest), device: latest.deviceId, page: target!, run: continueReading }
      : resumed
        ? {
            id: "opened:" + version(opening.remote),
            device: opening.remote.deviceId,
            run: () => {
              // Undo is a real local move. If the source clock is ahead,
              // remember only this remote move instead of advancing our clock.
              if (movement(opening.remote) > Date.now())
                actions.ignoreHandoff(version(opening.remote));
              go(previous ? from : undefined, origin);
            },
          }
        : undefined;
  useOffer(offer, trail.turns, trail.jumps, visible);
  const dest = pageOf(back?.anchor);
  const ribbon =
    back && dest && !onScreen(dest)
      ? { page: dest, left: dest < currentPage, run: () => go(back.anchor, dest) }
      : undefined;
  return { visible, available, ribbon, preview };
}

type Places = ReturnType<typeof useReadingPlaces>;
export function ReturnRibbon({ ribbon, covered }: { ribbon: Places["ribbon"]; covered: boolean }) {
  const [entered, mark] = useState(false);
  if (ribbon && !covered && !entered) mark(true);
  if (!ribbon || !entered) return null;
  return (
    <button
      type="button"
      className="reader-return"
      data-side={ribbon.left ? "left" : "right"}
      data-covered={covered || undefined}
      inert={covered}
      aria-label={"Return to page " + ribbon.page}
      onPointerDown={(e) => e.stopPropagation()}
      onPointerUp={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        ribbon.run();
      }}
    >
      {ribbon.left && <ArrowLeft size={16} />}Back to p. {ribbon.page}
      {!ribbon.left && <ArrowRight size={16} />}
    </button>
  );
}

export function SavedDevicePlace({ place }: { place: NonNullable<Places["available"]> }) {
  return (
    <button
      className="mx-auto flex min-h-11 items-center gap-2 rounded-full bg-secondary px-4 text-sm font-medium text-foreground"
      onClick={place.run}
    >
      <MonitorSmartphone size={16} />
      <HandoffWords id={place.id} page={place.page} />
    </button>
  );
}
