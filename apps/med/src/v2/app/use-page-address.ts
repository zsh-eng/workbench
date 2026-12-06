import { useEffect } from "react";
import {
  pageOfPath,
  pathOfPage,
  windowPathOfClassic,
  type PageName,
} from "@/v2/behaviors/main-mode";
import { useWindowEvent } from "@/v2/effects/use-event";

/**
 * The window's address follows the page in the main column: `/v2/usage`
 * while Usage shows, `/v2` while a thread or a note shows. So a reload keeps
 * the page, and the browser's Back and Forward go between the page and the
 * thread. The outside system is the browser's history.
 *
 * A page may write its own query or a longer path (`/v2/usage?range=week`):
 * the address changes here only when it names another page. A classic
 * component in a page opens classic's address of a page (Connect Grafana
 * opens `/settings/grafana`): the window shows its own page, at its own
 * address (`/v2/settings/grafana`).
 */
export function usePageAddress(page: PageName | null, onAddress: (page: PageName | null) => void) {
  useEffect(() => {
    if (pageOfPath(location.pathname) !== page) history.pushState(null, "", pathOfPage(page));
  }, [page]);
  useWindowEvent("popstate", () => {
    // A classic component in the window opened classic's address of a page.
    const own = windowPathOfClassic(location.pathname);
    if (own) history.replaceState(history.state, "", `${own}${location.search}${location.hash}`);
    onAddress(pageOfPath(location.pathname));
  });
}
