import { useCallback, useEffect, useEffectEvent, useRef, useState } from "react";
import {
  dashboardRoutes,
  type DashboardEntry,
  type DashboardFile,
  type DashboardHistoryEntry,
} from "@/shared/dashboards";
import { createApi } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { agentShowed, keepInHistory, readHistory } from "@/web/data/dashboard-history";
import {
  keptDashboard,
  keptDashboards,
  listDashboards,
  readDashboard,
} from "@/web/data/dashboards";
import { browserFetch } from "@/web/data/live";
import { themeController } from "@/web/themes";
import { useUnmount } from "@/v2/effects/use-unmount";
import type { MedThemeMode } from "@/v2/theme/tokens";

// The Dashboards page's reads and reports. The outside system of each is the
// host, except `useClassicTheme`'s, which is classic Med's theme.

/** While the list shows, it is read again this often. */
const LIST_EVERY = 10_000;
/** While a dashboard shows, its file is read again this often: an agent's edit draws. */
const FILE_EVERY = 2_000;

const message = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason));

/** Runs `read` now and every `ms` while the window shows, until unmount. */
function useRepeated(read: () => void, ms: number) {
  const onTick = useEffectEvent(read);
  useEffect(() => {
    const first = setTimeout(() => onTick());
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") onTick();
    }, ms);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [ms]);
}

/** The dashboards that the host finds, read again while the list shows. */
export function useDashboardList() {
  const [list, setList] = useState<{ folder: string; dashboards: DashboardEntry[] } | undefined>(
    keptDashboards,
  );
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const running = useRef<AbortController | null>(null);
  const read = useCallback(() => {
    running.current?.abort();
    const abort = new AbortController();
    running.current = abort;
    setBusy(true);
    const settle = () => {
      if (abort.signal.aborted) return;
      setBusy(false);
      setNow(Date.now());
    };
    listDashboards(abort.signal)
      .then((next) => {
        if (abort.signal.aborted) return;
        setList(next);
        setError("");
        settle();
      })
      .catch((reason: unknown) => {
        if (!abort.signal.aborted) setError(message(reason));
        settle();
      });
  }, []);
  useRepeated(read, LIST_EVERY);
  useUnmount(() => running.current?.abort());
  return { list, error, busy, now, read };
}

/**
 * A dashboard's file, read again every few seconds while it shows. The file
 * changes the page only when its text, its inputs' options, or its problems
 * do.
 */
export function useDashboardFile(id: string) {
  const [file, setFile] = useState<DashboardFile | undefined>(() => keptDashboard(id));
  const [error, setError] = useState("");
  useEffect(() => {
    const abort = new AbortController();
    let last = "";
    let seq = 0;
    const read = () => {
      const current = ++seq;
      readDashboard(id, abort.signal)
        .then((next) => {
          if (abort.signal.aborted || current !== seq) return;
          const seen = JSON.stringify([next.text, next.dashboard?.inputs, next.problems]);
          if (seen !== last) {
            last = seen;
            setFile(next);
          }
          setError("");
        })
        .catch((reason: unknown) => {
          if (!abort.signal.aborted && current === seq) setError(message(reason));
        });
    };
    read();
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") read();
    }, FILE_EVERY);
    return () => {
      abort.abort();
      clearInterval(timer);
    };
  }, [id]);
  return { file, error };
}

/** Tells the host what the page shows, so `med dashboard` can say it. */
function report(id: string, values: Record<string, string>, showing: boolean) {
  createApi(browserFetch, readBrowserToken())
    .call(dashboardRoutes.report, { id, values, showing })
    .catch(() => {});
}

/**
 * What the dashboard shows, told to the host while it shows (again when the
 * window comes back), and once more as it goes; and its History: the values
 * that the page settles on, a second after the last change, which the host
 * keeps for every window. `shownKey` is `shown` as JSON.
 */
export function useDashboardReports(
  id: string,
  shown: Record<string, string> | null,
  shownKey: string,
) {
  const [past, setPast] = useState<DashboardHistoryEntry[]>([]);
  const readPast = useCallback(() => {
    readHistory(id)
      .then(setPast)
      .catch(() => {});
  }, [id]);
  const shownNow = useEffectEvent(() => shown);
  /** What the page showed last, for the report as it goes. */
  const last = useRef<Record<string, string> | null>(null);
  useEffect(() => {
    const values = shownNow();
    if (!values) return;
    last.current = values;
    const tell = () => {
      if (document.visibilityState === "visible") report(id, values, true);
    };
    tell();
    const keep = setTimeout(() => {
      const by = agentShowed(id, values) ? "agent" : undefined;
      keepInHistory(id, values, by)
        .then(setPast)
        .catch(() => {});
    }, 1000);
    window.addEventListener("focus", tell);
    return () => {
      clearTimeout(keep);
      window.removeEventListener("focus", tell);
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- `shownKey` is the trigger: it stands for `shown`, which is new at each render.
  }, [id, shownKey]);
  // The History of another window can grow meanwhile.
  useEffect(() => {
    readPast();
    window.addEventListener("focus", readPast);
    return () => window.removeEventListener("focus", readPast);
  }, [readPast]);
  // The host hears that the page has gone, with what it showed last.
  useEffect(
    () => () => {
      if (last.current) report(id, last.current, false);
    },
    [id],
  );
  return { past, readPast };
}

/**
 * Classic Med's chart and time picker components draw from classic's theme
 * on the document root (`@/web/themes`), as do the menus and dialogs that
 * they open outside the page. While they show in the window, the root shows
 * classic's Codex theme of the window's appearance: the palettes that v2's
 * themes copy. Classic's own choice comes back as they go; nothing is saved.
 */
export function useClassicTheme(theme: MedThemeMode) {
  useEffect(() => {
    themeController.preview(theme === "light" ? "codex-light" : "codex-dark");
    return () => themeController.cancelPreview();
  }, [theme]);
}
