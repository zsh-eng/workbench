import { useEffect } from "react";
import { pageOfPath, pathOfPage, type PageName } from "@/v2/behaviors/main-mode";
import { useWindowEvent } from "@/v2/effects/use-event";

/**
 * The window's address follows the page in the main column: `/v2/usage`
 * while Usage shows, `/v2` while a thread or a note shows. So a reload keeps
 * the page, and the browser's Back and Forward go between the page and the
 * thread. The outside system is the browser's history.
 *
 * A page may write its own query or a longer path (`/v2/usage?range=week`):
 * the address changes here only when it names another page.
 */
export function usePageAddress(page: PageName | null, onAddress: (page: PageName | null) => void) {
  useEffect(() => {
    if (pageOfPath(location.pathname) !== page) history.pushState(null, "", pathOfPage(page));
  }, [page]);
  useWindowEvent("popstate", () => onAddress(pageOfPath(location.pathname)));
}
