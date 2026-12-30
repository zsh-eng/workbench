import * as stylex from "@stylexjs/stylex";
import { useCallback, useState } from "react";
import {
  followsRange,
  panelChartText,
  panelTitle,
  substitute,
  type DashboardPanel,
} from "@/shared/dashboards";
import { gridSizeOf, panelColumns, type GridSize } from "@/v2/behaviors/dashboard-grid";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { radius, tokens } from "@/v2/theme/tokens.stylex";
import { ChartBlock, ChartZoom } from "@/web/components/chart/ChartBlock";
import { OnBoard } from "@/web/components/chart/chart-board";
import { SharedCursor } from "@/web/components/chart/chart-cursor";

interface GridProps {
  /** The view's name: a panel of another view is another panel. */
  view: string;
  panels: readonly DashboardPanel[];
  values: Record<string, string>;
  live: boolean;
  /** The minute that every panel reads as of, so the panels agree. */
  at: number;
  /** For a dashboard in a repository: its checkout, and its folder, where a file's path starts. */
  files: { repo: string; folder: string } | undefined;
  /** A drag across a chart's time picks the dashboard's range; null without a time picker. */
  onZoom: ((from: number, to: number) => void) | null;
}

/**
 * A view's panels on twelve columns, or on one on a tiny screen; each row's
 * panels are as tall as its tallest, as Grafana's are. The pointer on one
 * chart's time marks that moment on every chart.
 */
export function DashboardGrid({ view, panels, values, live, at, files, onZoom }: GridProps) {
  const [size, setSize] = useState<GridSize>("wide");
  const observe = useCallback((node: HTMLDivElement | null) => {
    if (!node) return;
    // ResizeObserver first fires after the charts have laid out. Size the grid
    // at mount as well, so a phone never paints a twelve-column desktop board.
    setSize(gridSizeOf(node.getBoundingClientRect().width));
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSize(gridSizeOf(entry.contentRect.width));
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return (
    <ChartZoom value={onZoom}>
      <SharedCursor>
        <OnBoard value>
          <div
            ref={observe}
            data-dashboard-grid={size}
            {...stylex.props(styles.grid, size === "tiny" && styles.gridTiny)}
          >
            {panels.map((panel, index) => {
              const stat =
                panel.kind === "chart" &&
                panel.keys.some(([key, value]) => key === "type" && value.trim() === "stat");
              const columns = panelColumns(panel.width, stat, size);
              return (
                <div
                  key={`${view}\0${index}`}
                  data-dashboard-panel=""
                  data-panel-title={panelTitle(panel)}
                  data-span={columns}
                  {...stylex.props(styles.cell, styles.span(columns))}
                >
                  <Panel panel={panel} values={values} live={live} at={at} files={files} />
                </div>
              );
            })}
          </div>
        </OnBoard>
      </SharedCursor>
    </ChartZoom>
  );
}

function Panel({
  panel,
  values,
  live,
  at,
  files,
}: Pick<GridProps, "values" | "live" | "at" | "files"> & { panel: DashboardPanel }) {
  if (panel.kind === "text")
    return (
      <div {...stylex.props(styles.text)}>
        <MarkdownSurface markdown={substitute(panel.text, values).text} />
      </div>
    );
  const chart = panelChartText(panel, values, live);
  if (chart.unknown.length)
    return (
      <div role="alert" {...stylex.props(styles.note)}>
        <span {...stylex.props(styles.noteTitle)}>{panelTitle(panel)}</span>
        {chart.unknown.map((name) => `\${${name}}`).join(", ")}{" "}
        {chart.unknown.length === 1 ? "is" : "are"} no input of this dashboard.
      </div>
    );
  // A new text is new data, read afresh; the chart shows the last data,
  // dimmed, until it comes.
  const block = <ChartBlock text={chart.text} at={at} {...(files ? { files } : {})} />;
  // A drag on a chart that follows the time picker zooms the dashboard; any
  // other chart zooms on its own.
  return followsRange(panel) ? block : <ChartZoom value={null}>{block}</ChartZoom>;
}

const styles = stylex.create({
  grid: {
    display: "grid",
    gridTemplateColumns: "repeat(12, minmax(0, 1fr))",
    gap: 12,
    alignItems: "stretch",
    marginTop: 18,
  },
  gridTiny: { gridTemplateColumns: "minmax(0, 1fr)" },
  cell: { minWidth: 0 },
  span: (columns: number) => ({ gridColumn: `span ${columns}` }),
  text: { paddingBlock: 4, paddingInline: 4 },
  note: {
    display: "flex",
    flexDirection: "column",
    gap: 6,
    padding: 20,
    borderRadius: radius.lg,
    backgroundColor: tokens.fill,
    color: tokens.muted,
  },
  noteTitle: { color: tokens.text, fontSize: 13.5, fontWeight: 600 },
});
