import type { ReadingCheckpoint } from "@/lib/db";
import type { ContentAnchor } from "@/lib/pagination-v2";
import type { DeviceType } from "@/types/session";
import { contentAnchorSchema } from "./data/jump-history-storage";
import { sameReaderAnchor } from "./jump-history";

export type OpeningHandoff = {
  remote: ReadingCheckpoint;
  local?: ReadingCheckpoint;
  previous?: ContentAnchor;
};
export function movement(place: ReadingCheckpoint) {
  return place.movedAt ?? place.lastRead;
}
export function version(place: ReadingCheckpoint) {
  return JSON.stringify([place.deviceId, movement(place)]);
}

export function validCheckpoint(
  place: ReadingCheckpoint,
  bookId: string,
  count: number,
  file?: string,
) {
  return (
    place.bookId === bookId &&
    typeof place.deviceId === "string" &&
    !!place.deviceId &&
    (!place.sourceFileId || !file || place.sourceFileId === file) &&
    Number.isSafeInteger(place.currentSpineIndex) &&
    place.currentSpineIndex >= 0 &&
    place.currentSpineIndex < count &&
    Number.isFinite(place.scrollProgress) &&
    place.scrollProgress >= 0 &&
    place.scrollProgress <= 100 &&
    Number.isFinite(place.lastRead) &&
    Number.isFinite(movement(place)) &&
    movement(place) > 0 &&
    movement(place) <= place.lastRead
  );
}

export function checkpointAnchor(place: ReadingCheckpoint | undefined) {
  if (!place?.anchor || place.currentSpineIndex !== place.anchor.chapterIndex) return;
  return contentAnchorSchema.safeParse(place.anchor).data;
}

/** Only a move, not an idle device's lifecycle save, offers a handoff. */
export function newestRemote(places: readonly ReadingCheckpoint[], deviceId: string) {
  let latest: ReadingCheckpoint | undefined;
  for (const place of places) {
    if (place.deviceId === deviceId) continue;
    if (
      !latest ||
      movement(place) > movement(latest) ||
      (movement(place) === movement(latest) && place.deviceId > latest.deviceId)
    )
      latest = place;
  }
  return latest;
}

export function openingHandoff(
  bookId: string,
  count: number,
  file: string | undefined,
  places: readonly ReadingCheckpoint[],
  deviceId: string,
  local?: ReadingCheckpoint,
  previous?: ContentAnchor,
  ignoredHandoff?: string,
): OpeningHandoff | undefined {
  const remote = newestRemote(
    places.filter(
      (p) =>
        validCheckpoint(p, bookId, count, file) &&
        (!ignoredHandoff || version(p) !== ignoredHandoff),
    ),
    deviceId,
  );
  if (!remote || (local && movement(remote) <= movement(local))) return;
  const from = previous ?? checkpointAnchor(local);
  const to = checkpointAnchor(remote);
  if (from && to && sameReaderAnchor(from, to)) return;
  // Only exact end/start pairs prove adjacency before the other chapter
  // is available. An explicit local history anchor takes precedence.
  if (local && (!from || from.chapterIndex === local.currentSpineIndex)) {
    const [earlier, later] =
      local.currentSpineIndex < remote.currentSpineIndex ? [local, remote] : [remote, local];
    if (
      later.currentSpineIndex === earlier.currentSpineIndex + 1 &&
      earlier.scrollProgress === 100 &&
      later.scrollProgress === 0
    )
      return;
  }
  if (
    local &&
    (!from || !to) &&
    local.currentSpineIndex === remote.currentSpineIndex &&
    local.scrollProgress === remote.scrollProgress
  )
    return;
  return { remote, local, previous: from };
}

export function handoffDevice({ words, type }: { words: string; type: DeviceType | null }) {
  if (/Mac or iPad/i.test(words)) return "other";
  if (/\biphone\b/i.test(words)) return "iphone";
  if (/\bipad\b/i.test(words)) return "ipad";
  if (/\bmacbook\b/i.test(words)) return "macbook";
  if (/\b(laptop|chromebook|notebook)\b/i.test(words)) return "laptop";
  if (type === "mobile" || /\bphone\b/i.test(words)) return "phone";
  if (type === "tablet" || /\btablet\b/i.test(words)) return "tablet";
  return "other";
}

export const deviceWords = {
  iphone: "your iPhone",
  ipad: "your iPad",
  macbook: "your MacBook",
  laptop: "your laptop",
  phone: "your phone",
  tablet: "your tablet",
  other: "another device",
};
