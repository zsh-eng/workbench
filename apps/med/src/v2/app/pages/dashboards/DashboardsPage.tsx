import { useState } from "react";
import { dashboardPath } from "@/shared/dashboards";
import { DashboardList } from "@/v2/app/pages/dashboards/DashboardList";
import { DashboardView } from "@/v2/app/pages/dashboards/DashboardView";
import { useClassicTheme } from "@/v2/app/use-dashboards";
import { useSettingsFileSync } from "@/v2/app/use-settings-page";
import { V2_PATH, windowPathOfClassic } from "@/v2/behaviors/main-mode";
import { useWindowEvent } from "@/v2/effects/use-event";
import type { MedThemeMode } from "@/v2/theme/tokens";
import { dashboardIdOf } from "@/web/data/dashboards";

/** A dashboard's address in the window: classic Med's, under `/v2`, with its values. */
export const dashboardAddress = (id: string, values: Record<string, string> = {}) =>
  `${V2_PATH}${dashboardPath(id, values)}`;

/** The address, as the window has it also while classic's address of it is on
 * its way to the window's (`use-page-address.ts`). */
const currentAddress = () =>
  `${windowPathOfClassic(location.pathname) ?? location.pathname}${location.search}`;

/**
 * Dashboards: the `*.dashboard.yaml` files that the host finds, and one of
 * them as a page (docs/usage/dashboards.md). `/v2/dashboards` is the list,
 * and `/v2/dashboards/<id>?var-station=Brest&from=now-6h&to=now&view=Stations`
 * one dashboard with its values, so a link opens the same page and Back
 * undoes a change.
 *
 * The charts and the time picker are classic Med's (`@/web/components`) until
 * v2 has its own; `useClassicTheme` gives them the window's theme.
 */
export function DashboardsPage({ theme }: { theme: MedThemeMode }) {
  useClassicTheme(theme);
  // The charts read the Grafana sites and chart sources from the settings file.
  useSettingsFileSync();
  const [address, setAddress] = useState(currentAddress);
  useWindowEvent("popstate", () => setAddress(currentAddress()));
  /** `step`: a change that Back undoes. */
  const navigate = (next: string, step = true) => {
    if (next === currentAddress()) return;
    if (step) history.pushState(null, "", next);
    else history.replaceState(history.state, "", next);
    setAddress(next);
  };
  const query = address.indexOf("?");
  const pathname = query < 0 ? address : address.slice(0, query);
  const id = pathname.startsWith(`${V2_PATH}/`)
    ? dashboardIdOf(pathname.slice(V2_PATH.length))
    : "";
  return id ? (
    <DashboardView
      key={id}
      id={id}
      search={query < 0 ? "" : address.slice(query)}
      onValues={(values, step) => navigate(dashboardAddress(id, values), step)}
      onList={() => navigate(`${V2_PATH}/dashboards`)}
    />
  ) : (
    <DashboardList onOpen={(next) => navigate(dashboardAddress(next))} />
  );
}
