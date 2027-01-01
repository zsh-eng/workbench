import { describe, expect, it } from "vite-plus/test";
import { expandHomePath } from "@/v2/app/use-sources-page";
import { gridSizeOf, groupsOf, panelColumns, panelFacts } from "@/v2/behaviors/dashboard-grid";
import {
  isArchivedPath,
  modeOfPath,
  pageOfPath,
  pathOfPage,
  reviewIdOfPath,
  canonicalWindowPath,
} from "@/v2/behaviors/main-mode";
import {
  bucketsOf,
  chartScale,
  chooseRange,
  fromCache,
  isDay,
  rangeOfSearch,
  searchOfRange,
  summarize,
  type UsageRowLike,
} from "@/v2/behaviors/usage";

// The rules of the pages that the `/v2` window took over from classic Med.

describe("v2 page addresses", () => {
  it("preserves a saved vault link in the main window", () => {
    expect(modeOfPath("/vault/vault-1", "?file=Notes%2FTide+times.md")).toMatchObject({
      kind: "note",
      vaultId: "vault-1",
      path: "Notes/Tide times.md",
    });
  });
  it("names a page at root and accepts legacy /v2 prefixes", () => {
    expect(pageOfPath("/usage")).toBe("usage");
    expect(pageOfPath("/usage/")).toBe("usage");
    expect(pageOfPath("/settings")).toBe("settings");
    expect(pageOfPath("/sources")).toBe("sources");
    expect(pageOfPath("/dashboards")).toBe("dashboards");
    expect(pageOfPath("/dashboards/personal/tides")).toBe("dashboards");
    // Legacy /v2 prefixes resolve identically.
    expect(pageOfPath("/v2/usage")).toBe("usage");
    expect(pageOfPath("/v2/settings")).toBe("settings");
    expect(pageOfPath("/v2/dashboards/personal/tides")).toBe("dashboards");
    expect(pageOfPath("/v2/sources")).toBe("sources");
    expect(pageOfPath("/new")).toBe("new");
    expect(pageOfPath("/v2/new/draft-1")).toBe("new/draft-1");
    expect(modeOfPath(pathOfPage("new/draft-1"))).toEqual({ kind: "page", page: "new/draft-1" });
    expect(pageOfPath("/new/draft-1/file")).toBeNull();
    expect(pageOfPath("/")).toBeNull();
    expect(pageOfPath("/v2")).toBeNull();
    expect(pageOfPath("/v2/")).toBeNull();
    expect(pageOfPath("/nothing")).toBeNull();
    expect(pathOfPage("usage")).toBe("/usage");
    expect(pathOfPage("sources")).toBe("/sources");
    expect(pathOfPage(null)).toBe("/");
  });

  it("opens the window on the page that the address names, or on the thread", () => {
    expect(modeOfPath("/usage")).toEqual({ kind: "page", page: "usage" });
    expect(modeOfPath("/v2/usage")).toEqual({ kind: "page", page: "usage" });
    expect(modeOfPath("/sources")).toEqual({ kind: "page", page: "sources" });
    expect(modeOfPath("/")).toEqual({ kind: "thread" });
    expect(modeOfPath("/v2")).toEqual({ kind: "thread" });
  });

  it("parses review deep links and archived paths, and normalizes legacy /v2 addresses", () => {
    expect(reviewIdOfPath("/review/rev_123")).toBe("rev_123");
    expect(reviewIdOfPath("/v2/review/abc-42/")).toBe("abc-42");
    expect(reviewIdOfPath("/")).toBeNull();
    expect(modeOfPath("/archived")).toEqual({ kind: "page", page: "archived" });
    expect(pageOfPath("/v2/history")).toBe("archived");
    expect(isArchivedPath("/archived")).toBe(true);
    expect(isArchivedPath("/history")).toBe(true);
    expect(isArchivedPath("/v2/archived")).toBe(true);
    expect(isArchivedPath("/")).toBe(false);

    expect(canonicalWindowPath("/v2")).toBe("/");
    expect(canonicalWindowPath("/v2/settings/grafana")).toBe("/settings/grafana");
    expect(canonicalWindowPath("/v2/dashboards/personal/tides")).toBe("/dashboards/personal/tides");
    expect(canonicalWindowPath("/settings/grafana")).toBeUndefined();
    expect(canonicalWindowPath("/pulls")).toBeUndefined();
    expect(canonicalWindowPath("/")).toBeUndefined();

    expect(expandHomePath("~/code/med", "/Users/ada")).toBe("/Users/ada/code/med");
    expect(expandHomePath("~", "/Users/ada")).toBe("/Users/ada");
    expect(expandHomePath("/tmp/repo", "/Users/ada")).toBe("/tmp/repo");
    expect(expandHomePath("~/code/med", undefined)).toBe("~/code/med");
  });
});

describe("v2 usage range", () => {
  const now = new Date(2026, 11, 6, 15, 30);

  it("reads a named range or two days from the query, and this month otherwise", () => {
    expect(rangeOfSearch("", now)).toEqual({ key: "month", from: "2026-12-01", to: "2026-12-06" });
    expect(rangeOfSearch("?range=week", now)).toEqual({
      key: "week",
      from: "2026-11-30",
      to: "2026-12-06",
    });
    expect(rangeOfSearch("?range=last-month", now)).toEqual({
      key: "last-month",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    // The days in either order; a day that does not exist is no day.
    expect(rangeOfSearch("?from=2026-11-20&to=2026-11-02", now)).toEqual({
      key: "custom",
      from: "2026-11-02",
      to: "2026-11-20",
    });
    expect(rangeOfSearch("?from=2026-02-30&to=2026-03-02", now).key).toBe("month");
    expect(isDay("2026-02-28")).toBe(true);
    expect(isDay("2026-2-28")).toBe(false);
  });

  it("writes the query that reads back as the same range", () => {
    for (const search of ["", "?range=today", "?range=week", "?from=2026-10-01&to=2026-10-31"])
      expect(searchOfRange(rangeOfSearch(search, now))).toBe(search);
  });

  it("keeps the shown days when Custom is chosen", () => {
    const week = rangeOfSearch("?range=week", now);
    expect(chooseRange("custom", week, now)).toEqual({ ...week, key: "custom" });
    expect(chooseRange("today", week, now)).toEqual({
      key: "today",
      from: "2026-12-06",
      to: "2026-12-06",
    });
  });
});

describe("v2 usage sums", () => {
  const row = (day: string, agent: string, model: string, cost: number): UsageRowLike => ({
    day,
    agent,
    model,
    requests: 2,
    input: 10,
    output: 5,
    cacheRead: 30,
    cacheWrite: 0,
    cost,
    unpriced: cost === 0 ? 2 : 0,
    agentPriced: 0,
  });
  const rows = [
    row("2026-12-01", "codex", "gpt-6.2", 0.5),
    row("2026-12-01", "claude", "claude-opus-5-5", 1),
    row("2026-12-03", "claude", "claude-opus-5-5", 2),
    row("2026-12-03", "pi", "local", 0),
  ];

  it("adds the rows by agent and by model, the largest spend first", () => {
    const sums = summarize("2026-12-01", "2026-12-03", rows);
    expect(sums.total.cost).toBe(3.5);
    expect(sums.total.requests).toBe(8);
    expect(sums.agents.map(([agent]) => agent)).toEqual(["claude", "codex", "pi"]);
    expect(sums.models[0]?.[0]).toBe("claude-opus-5-5");
    expect(sums.models[0]?.[2]).toEqual(["claude"]);
    expect(sums.unpriced.map((r) => r.model)).toEqual(["local"]);
    expect(fromCache(sums.total)).toBe(0.75);
  });

  it("has a column for every day of the range, also the days with no spend", () => {
    const days = bucketsOf("2026-12-01", "2026-12-03", rows);
    expect(days.map((bucket) => bucket.total)).toEqual([1.5, 0, 2]);
    expect(days[2]?.agents.get("claude")).toBe(2);
  });

  it("has a column for every month past three months of days", () => {
    const months = bucketsOf("2026-01-01", "2026-12-06", rows);
    expect(months).toHaveLength(12);
    expect(months.every((bucket) => bucket.month)).toBe(true);
    expect(months[11]?.total).toBe(3.5);
  });

  it("puts up to four round gridlines over the highest column", () => {
    const scale = chartScale(bucketsOf("2026-12-01", "2026-12-03", rows));
    expect(scale.ticks).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(scale.top).toBe(2);
    expect(chartScale([]).ticks).toEqual([0, 1]);
  });
});

describe("v2 dashboard grid", () => {
  it("sizes the grid from its width", () => {
    expect([399, 400, 719, 720, 1079, 1080].map(gridSizeOf)).toEqual([
      "tiny",
      "narrow",
      "narrow",
      "medium",
      "medium",
      "wide",
    ]);
  });

  it("keeps a panel's columns on a wide grid, and leaves no gap on a smaller one", () => {
    expect(panelColumns(3, true, "wide")).toBe(3);
    expect(panelColumns(5, false, "wide")).toBe(5);
    // Medium: a quarter or a third takes half; wider than half takes the row.
    expect(panelColumns(3, true, "medium")).toBe(6);
    expect(panelColumns(4, false, "medium")).toBe(6);
    expect(panelColumns(6, false, "medium")).toBe(6);
    expect(panelColumns(8, false, "medium")).toBe(12);
    // Narrow: two stats share a row; every other panel takes it.
    expect(panelColumns(3, true, "narrow")).toBe(6);
    expect(panelColumns(3, false, "narrow")).toBe(12);
    expect(panelColumns(12, false, "tiny")).toBe(1);
  });

  it("says a dashboard's size, and lists dashboards by where they live", () => {
    expect(panelFacts(1, 1)).toBe("1 panel");
    expect(panelFacts(5, 2)).toBe("5 panels · 2 views");
    const groups = groupsOf([
      { where: "Personal", id: "a" },
      { where: "tide", id: "b" },
      { where: "Personal", id: "c" },
    ]);
    expect(groups.map(([where, entries]) => [where, entries.map((entry) => entry.id)])).toEqual([
      ["Personal", ["a", "c"]],
      ["tide", ["b"]],
    ]);
  });
});
