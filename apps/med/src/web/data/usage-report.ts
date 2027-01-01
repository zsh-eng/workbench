import { useEffect, useState } from "react";
import { usageReportRoutes, type UsageReport } from "../../shared/usage-report";
import { createApi } from "./api";
import { readBrowserToken } from "./auth";
import { browserFetch } from "./live";

// The Usage page's numbers (usage-report.ts on the host). The host's first
// read of a month of transcripts takes seconds; after that it reads only
// what changed, so a range asked again answers at once.

export const USAGE_PATH = "/usage";

/** Opens the Usage page. */
export function openUsage() {
  if (location.pathname !== USAGE_PATH) history.pushState(null, "", USAGE_PATH);
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** The last answer for each range, so a revisit shows it at once. */
const kept = new Map<string, UsageReport>();
const REQUEST_MS = 30_000;

/**
 * The spend of the days from `from` to `to`, both included. While another
 * range loads, the last answer stays, marked as stale.
 */
export function useUsageReport(from: string, to: string, fetcher: typeof fetch = browserFetch) {
  const key = `${from}/${to}`;
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<{
    key: string;
    report: UsageReport | null;
    error: string | null;
    pending: boolean;
  }>(() => ({ key, report: kept.get(key) ?? null, error: null, pending: true }));
  if (state.key !== key)
    setState({ key, report: kept.get(key) ?? state.report, error: null, pending: true });
  useEffect(() => {
    const request = new AbortController();
    const timeout = setTimeout(() => {
      request.abort();
      setState((last) => ({ ...last, pending: false, error: "Reading usage took too long." }));
    }, REQUEST_MS);
    createApi(fetcher, readBrowserToken())
      .call(usageReportRoutes.report, { from, to }, request.signal)
      .then(
        (report) => {
          clearTimeout(timeout);
          if (request.signal.aborted) return;
          kept.set(key, report);
          setState({ key, report, error: null, pending: false });
        },
        (reason: unknown) => {
          clearTimeout(timeout);
          if (!request.signal.aborted)
            setState((last) => ({
              ...last,
              pending: false,
              error: reason instanceof Error ? reason.message : "Med could not read the usage.",
            }));
        },
      );
    return () => {
      clearTimeout(timeout);
      request.abort();
    };
  }, [key, from, to, fetcher, attempt]);
  const { report, pending, error } = state;
  return {
    report,
    /** The report is another range's, or none yet. */
    stale: !report || report.from !== from || report.to !== to,
    error,
    pending,
    retry() {
      setState((last) => ({ ...last, pending: true, error: null }));
      setAttempt((n) => n + 1);
    },
  };
}
