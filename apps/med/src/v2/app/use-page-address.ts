import { openMedLink } from "@/v2/behaviors/med-link";
import { fileAtAddress, type ReadingFile } from "./use-file-window";
import { useEffect, useRef } from "react";
import {
  isDraftPage,
  pageOfPath,
  pathOfPage,
  reviewIdOfPath,
  canonicalWindowPath,
  type PageName,
} from "@/v2/behaviors/main-mode";
import { reviewPath } from "@/shared/review-link";
import { useWindowEvent } from "@/v2/effects/use-event";

/** Keep the thread on this history entry without changing the visible URL
 * or adding a Back step for every arrow key. An explicit review link wins. */
export function useThreadEntry(thread: string | undefined, page: PageName | null) {
  useEffect(() => {
    if (!thread || page || reviewIdOfPath(location.pathname) || history.state?.medThread === thread)
      return;
    try {
      history.replaceState({ ...history.state, medThread: thread }, "");
    } catch {
      // Browsers may throttle history writes while stepping through rows.
    }
  }, [thread, page]);
}

/**
 * Keeps the browser address bar aligned with the active page (`/usage`,
 * `/settings`, `/dashboards`, `/pulls`, `/sources`) or `/` while a thread or
 * note shows. Keep a linked review address while the review fills the window,
 * so a reload or a copied browser address opens the same document.
 */
export function usePageAddress(
  page: PageName | null,
  pendingReviewId: string | null,
  opened: { id: string; title: string; thread: string } | null,
  notePath: string | null,
  onAddress: (page: PageName | null) => void,
  onReviewLink: (reviewId: string) => void,
  readFile: (file: ReadingFile) => void,
  activeTab?: string,
) {
  useEffect(() => {
    if (!opened) return;
    const title = document.title;
    document.title = opened.title + " · Med";
    return () => {
      document.title = title;
    };
  }, [opened]);
  // A dashboard or Settings section may have a more specific address than
  // its page name. Keep it for as long as a draft covers that page.
  const covered = useRef<{ page: PageName; path: string } | null>(null);
  useEffect(() => {
    const canonical = canonicalWindowPath(location.pathname);
    if (canonical) {
      history.replaceState(history.state, "", `${canonical}${location.search}${location.hash}`);
    }
    if (location.pathname.startsWith("/vault/") && !page) {
      if (!notePath) history.replaceState(history.state, "", "/");
      else if (new URLSearchParams(location.search).get("file") !== notePath)
        history.replaceState(
          history.state,
          "",
          location.pathname + "?" + new URLSearchParams({ file: notePath }),
        );
    }
    const pathReviewId = reviewIdOfPath(location.pathname);
    if (page === null && pendingReviewId && pathReviewId === pendingReviewId) {
      return;
    }
    if (page === null && pathReviewId && !pendingReviewId) {
      if (opened?.id === pathReviewId) {
        history.replaceState(
          { ...history.state, medThread: opened.thread },
          "",
          reviewPath(opened.id),
        );
      } else history.replaceState(history.state, "", "/");
      return;
    }
    const current = pageOfPath(location.pathname);
    const creating = page === "new" || isDraftPage(page);
    if (creating && current && current !== "new" && !isDraftPage(current)) {
      covered.current = { page: current, path: location.pathname + location.search };
    }
    if (current === "new" && isDraftPage(page)) {
      // The first word gives this page a durable address. Back should go to
      // where the writer came from, without an empty prompt in between.
      history.replaceState(null, "", pathOfPage(page));
    } else if (current !== page) {
      const path = covered.current?.page === page ? covered.current.path : pathOfPage(page);
      history.pushState(null, "", path);
    }
    if (!creating) covered.current = null;
  }, [page, pendingReviewId, opened, notePath]);

  function followAddress() {
    const canonical = canonicalWindowPath(location.pathname);
    if (canonical) {
      history.replaceState(history.state, "", `${canonical}${location.search}${location.hash}`);
    }
    const reviewId = reviewIdOfPath(location.pathname);
    if (reviewId) {
      onReviewLink(reviewId);
      return;
    }
    onAddress(pageOfPath(location.pathname));
  }
  useWindowEvent("popstate", followAddress);
  useWindowEvent("med:open-link", (event) => {
    const url = event.detail;
    if (url.origin !== location.origin) return;
    event.preventDefault();
    if ((canonicalWindowPath(url.pathname) ?? url.pathname) === "/file") {
      const file = fileAtAddress(url.searchParams);
      if (file) readFile(file);
      return;
    }
    if (url.href !== location.href) {
      history.replaceState({ ...history.state, medTab: activeTab }, "");
      history.pushState(null, "", url.href);
    }
    followAddress();
  });
  useWindowEvent("click", (event) => {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
    if (link && !link.hasAttribute("download") && openMedLink(link.getAttribute("href")!))
      event.preventDefault();
  });
}
