import { useEffect } from "react";
import {
  pageOfPath,
  pathOfPage,
  reviewIdOfPath,
  windowPathOfClassic,
  type PageName,
} from "@/v2/behaviors/main-mode";
import { useWindowEvent } from "@/v2/effects/use-event";

/**
 * Keeps the browser address bar aligned with the active page (`/usage`,
 * `/settings`, `/dashboards`, `/pulls`, `/sources`) or `/` while a thread or
 * note shows. Normalizes legacy `/v2/*` paths to root paths, preserves
 * `/review/<id>` only while resolving that link, clears stale `/review/<id>`
 * paths back to `/` once resolved or dismissed, and forwards popstate
 * navigations. Outside system: browser history.
 */
export function usePageAddress(
  page: PageName | null,
  pendingReviewId: string | null,
  onAddress: (page: PageName | null) => void,
  onReviewLink: (reviewId: string) => void,
) {
  useEffect(() => {
    const canonical = windowPathOfClassic(location.pathname);
    if (canonical) {
      history.replaceState(history.state, "", `${canonical}${location.search}${location.hash}`);
    }
    const pathReviewId = reviewIdOfPath(location.pathname);
    if (page === null && pendingReviewId && pathReviewId === pendingReviewId) {
      return;
    }
    if (page === null && pathReviewId && !pendingReviewId) {
      history.replaceState(history.state, "", "/");
      return;
    }
    if (pageOfPath(location.pathname) !== page) {
      history.pushState(null, "", pathOfPage(page));
    }
  }, [page, pendingReviewId]);

  useWindowEvent("popstate", () => {
    const canonical = windowPathOfClassic(location.pathname);
    if (canonical) {
      history.replaceState(history.state, "", `${canonical}${location.search}${location.hash}`);
    }
    const reviewId = reviewIdOfPath(location.pathname);
    if (reviewId) {
      onReviewLink(reviewId);
      return;
    }
    onAddress(pageOfPath(location.pathname));
  });
}
