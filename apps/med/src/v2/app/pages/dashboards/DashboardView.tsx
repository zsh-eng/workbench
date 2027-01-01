import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import { inputValues, panelChartText, valuesOfSearch } from "@/shared/dashboards";
import { isRelative, momentRange } from "@/shared/time-range";
import { DashboardGrid } from "@/v2/app/pages/dashboards/DashboardGrid";
import { DashboardInputField } from "@/v2/app/pages/dashboards/DashboardInputs";
import { useDashboardFile, useDashboardReports } from "@/v2/app/use-dashboards";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Page } from "@/v2/primitives/Page";
import { tooltip } from "@/v2/primitives/Tooltip";
import { V2Icon } from "@/v2/theme/icons";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { chartSourceName } from "@/web/components/chart/ChartBlock";
import { InputHistory } from "@/web/components/dashboards/InputHistory";
import { TimeRangePicker } from "@/web/components/dashboards/TimeRangePicker";
import { useDocumentTitle } from "@/web/data/document-title";

/** The minute that every panel reads as of, so the panels agree. */
const minute = () => Math.floor(Date.now() / 60_000) * 60_000;

interface DashboardViewProps {
  id: string;
  /** The address's query: the inputs' values, the range, and the view. */
  search: string;
  /** New values for the address; `step` is a change that Back undoes. */
  onValues: (values: Record<string, string>, step: boolean) => void;
  onList: () => void;
}

/**
 * One dashboard: its inputs and time range, its views as tabs, and its
 * panels on a grid. A change of an input or the range is a step that Back
 * undoes; a change of view is not. A drag across a chart's time zooms the
 * page to it. "Show the file" shows the YAML that the page draws.
 */
export function DashboardView({ id, search, onValues, onList }: DashboardViewProps) {
  const { file, error } = useDashboardFile(id);
  const given = useMemo(() => valuesOfSearch(search), [search]);
  const [at, setAt] = useState(minute);
  const [source, setSource] = useState(false);
  useDocumentTitle(file?.dashboard?.title ?? file?.entry.title ?? "Dashboard");
  const change = (next: Record<string, string>, step = true) => {
    // A new range reads the panels as of now. So a range that starts after
    // the page read them ("since 9:00" on a live page) is not later than "now".
    if ("from" in next || "to" in next || "range" in next) setAt(Date.now());
    onValues({ ...given, ...next }, step);
  };

  const dashboard = file?.dashboard;
  // The range's words count from the moment the page reads as of.
  const read = useMemo(
    () => (dashboard ? inputValues(dashboard, given, at) : { values: {}, problems: [] }),
    [dashboard, given, at],
  );
  const { values, problems: valueProblems, range } = read;
  const view = dashboard?.views.find((entry) => entry.name === given.view) ?? dashboard?.views[0];
  // What the page shows, each value filled in, for the host and History.
  const shown = useMemo(() => {
    if (!dashboard) return null;
    const result: Record<string, string> = {};
    for (const input of dashboard.inputs) result[input.name] = values[input.name] ?? input.default;
    if (range) Object.assign(result, range);
    if (view && dashboard.views.length > 1) result.view = view.name;
    return result;
  }, [dashboard, values, range, view]);
  const { past, readPast } = useDashboardReports(id, shown, JSON.stringify(shown));
  // A live dashboard reads again each minute while it ends now; a range in
  // the past does not change.
  const live = !!dashboard?.live && (!range || isRelative(range.to));
  const problems = [
    ...(file?.problems.map((problem) =>
      problem.line !== undefined ? `Line ${problem.line}: ${problem.message}` : problem.message,
    ) ?? []),
    ...valueProblems,
  ];
  const repoRoot =
    file && file.entry.where !== "Personal"
      ? file.entry.path.slice(0, file.entry.path.length - file.entry.relative.length - 1)
      : undefined;
  const folder = file?.entry.relative.split("/").slice(0, -1).join("/") ?? "";
  // Where the view's panels read from, named once here rather than under each.
  const sources = [
    ...new Set(
      (view?.panels ?? []).flatMap((panel) => {
        if (panel.kind !== "chart") return [];
        const name = chartSourceName(panelChartText(panel, values, live).text);
        return name ? [name] : [];
      }),
    ),
  ];
  const title = dashboard?.title ?? file?.entry.title ?? "Dashboard";

  return (
    <Page label={title} wide>
      <Button variant="ghost" onClick={onList} xstyle={styles.back}>
        <V2Icon name="arrow-left" size={13} />
        Dashboards
      </Button>
      <div {...stylex.props(styles.heading)}>
        <h1 {...stylex.props(styles.title)}>{title}</h1>
        {file && (
          <>
            {sources.length > 0 && (
              <span
                data-dashboard-sources=""
                {...(sources.length > 1 ? tooltip(sources.join(", ")) : {})}
                {...stylex.props(styles.quiet, styles.sources)}
              >
                {sources.length === 1 ? sources[0] : `${sources.length} sources`}
                <span aria-hidden="true">·</span>
              </span>
            )}
            <span role="status" {...stylex.props(styles.quiet)}>
              {live
                ? "Live"
                : `Read at ${new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
            </span>
            <IconButton aria-label="Read every panel again" onClick={() => setAt(Date.now())}>
              <V2Icon name="refresh" size={14} />
            </IconButton>
            {/* Classic's History menu, as the time picker is classic's. */}
            {dashboard && shown && (dashboard.inputs.length > 0 || range) && (
              <InputHistory
                dashboard={dashboard}
                entries={past}
                current={shown}
                onOpen={readPast}
                onPick={(picked) => change(picked)}
              />
            )}
            <IconButton
              aria-label={source ? "Show the dashboard" : "Show the file"}
              aria-pressed={source}
              active={source}
              onClick={() => setSource((open) => !open)}
            >
              <V2Icon name={source ? "dashboard" : "files"} size={14} />
            </IconButton>
          </>
        )}
      </div>
      {!file && !error && (
        <p role="status" {...stylex.props(styles.lead)}>
          <LoadingText>Reading dashboard…</LoadingText>
        </p>
      )}
      {dashboard?.description && <p {...stylex.props(styles.lead)}>{dashboard.description}</p>}
      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}
        </p>
      )}
      {problems.length > 0 && (
        <div role="alert" aria-label="Problems in the file" {...stylex.props(styles.problems)}>
          <V2Icon name="alert" size={14} xstyle={styles.problemsMark} />
          <ul {...stylex.props(styles.problemList)}>
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        </div>
      )}
      {dashboard && (dashboard.inputs.length > 0 || range) && (
        <div role="group" aria-label="Inputs" {...stylex.props(styles.inputs)}>
          {dashboard.inputs.map((input) => (
            <DashboardInputField
              key={input.name}
              input={input}
              value={values[input.name] ?? input.default}
              onChange={(value) => change({ [input.name]: value })}
            />
          ))}
          {range && <TimeRangePicker range={range} onChange={(next) => change({ ...next })} />}
        </div>
      )}
      {dashboard && dashboard.views.length > 1 && (
        <div role="tablist" aria-label="Views" {...stylex.props(styles.tabs)}>
          {dashboard.views.map((entry) => (
            <button
              key={entry.name}
              type="button"
              role="tab"
              aria-selected={entry === view}
              onClick={() => change({ view: entry.name }, false)}
              {...stylex.props(styles.tab, entry === view && styles.tabOn)}
            >
              {entry.name}
            </button>
          ))}
        </div>
      )}
      {source && file ? (
        <pre aria-label="The dashboard's file" {...stylex.props(styles.source)}>
          {file.text.split("\n").map((line, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- a line is its number.
            <span key={index} {...stylex.props(styles.sourceLine)}>
              <span {...stylex.props(styles.sourceNumber)}>{index + 1}</span>
              {line || " "}
              {"\n"}
            </span>
          ))}
        </pre>
      ) : (
        view && (
          <DashboardGrid
            view={view.name}
            panels={view.panels}
            values={values}
            live={live}
            at={at}
            files={repoRoot ? { repo: repoRoot, folder } : undefined}
            onZoom={range ? (from, to) => change({ ...momentRange(from, to) }) : null}
          />
        )
      )}
      {dashboard && view && !view.panels.length && (
        <p {...stylex.props(styles.lead)}>This view has no panels yet.</p>
      )}
    </Page>
  );
}

// Classic's dashboard page (DashboardsPage.tsx), value for value.
const styles = stylex.create({
  back: { gap: 6, marginBottom: 14, marginInlineStart: -8, color: tokens.muted, fontSize: 12.5 },
  heading: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, minHeight: 32 },
  title: {
    flex: "1",
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    margin: 0,
    fontSize: 26,
    lineHeight: 1.2,
    fontWeight: 550,
    letterSpacing: "-0.022em",
  },
  quiet: { color: tokens.faint, fontSize: 12.5, fontVariantNumeric: "tabular-nums" },
  sources: {
    display: "inline-flex",
    gap: 8,
    minWidth: 0,
    overflow: "hidden",
    whiteSpace: "nowrap",
    textOverflow: "ellipsis",
  },
  lead: {
    margin: 0,
    marginTop: 8,
    maxWidth: 680,
    color: tokens.muted,
    fontSize: 14,
    lineHeight: 1.55,
  },
  error: { margin: 0, marginTop: 18, color: tokens.red, fontSize: 13 },
  // Problems are type on the warning colour's wash: the one block that must be read.
  problems: {
    display: "flex",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 18,
    paddingBlock: 12,
    paddingInline: 14,
    borderRadius: radius.md,
    backgroundColor: tokens.warningSoft,
  },
  problemsMark: { flexShrink: 0, marginTop: 2, color: tokens.warning },
  problemList: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    margin: 0,
    paddingInlineStart: 0,
    listStyle: "none",
    color: tokens.text,
    fontSize: 13,
    lineHeight: 1.45,
  },
  inputs: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 18 },
  tabs: {
    display: "flex",
    gap: 2,
    overflowX: "auto",
    scrollbarWidth: "none",
    marginTop: 22,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  tab: {
    position: "relative",
    flexShrink: 0,
    marginBottom: -1,
    paddingBlock: 8,
    paddingInline: 12,
    borderWidth: 0,
    borderBottomWidth: 2,
    borderBottomStyle: "solid",
    borderBottomColor: "transparent",
    backgroundColor: "transparent",
    color: { default: tokens.muted, ":hover": tokens.text },
    fontFamily: font.ui,
    fontSize: 13,
    fontWeight: 500,
    whiteSpace: "nowrap",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -2,
  },
  tabOn: { color: tokens.text, borderBottomColor: tokens.text },
  source: {
    marginTop: 20,
    marginBottom: 0,
    paddingBlock: 16,
    overflowX: "auto",
    borderRadius: radius.lg,
    backgroundColor: tokens.fill,
    fontFamily: font.mono,
    fontSize: 12.5,
    lineHeight: 1.6,
    whiteSpace: "pre",
  },
  sourceLine: { display: "block", paddingInlineEnd: 16 },
  sourceNumber: {
    display: "inline-block",
    width: 44,
    paddingInlineEnd: 16,
    color: tokens.faint,
    textAlign: "right",
    userSelect: "none",
  },
});
