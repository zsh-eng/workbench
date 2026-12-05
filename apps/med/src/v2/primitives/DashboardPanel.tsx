import * as stylex from "@stylexjs/stylex";
import type { DashboardSpec } from "@/v2/behaviors/connectors";
import { text } from "@/v2/theme/shared";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

const THREE_COLUMNS = "minmax(0, 0.85fr) minmax(0, 1.6fr) auto";

/** Provider-agnostic Dashboard panel: creator supplies external loaders & caching. */
export function DashboardPanel({ spec }: { spec: DashboardSpec }) {
  return (
    <div data-slot="dashboard-panel" {...stylex.props(styles.dashboard)}>
      <div {...stylex.props(styles.dashboardHead)}>
        <div>
          <div {...stylex.props(styles.dashboardTitle)}>{spec.title}</div>
          {spec.description && (
            <div {...stylex.props(styles.dashboardDescription)}>{spec.description}</div>
          )}
        </div>
        <span {...stylex.props(styles.dashboardUpdated)}>Updated {spec.updatedAt}</span>
      </div>

      <div {...stylex.props(styles.panels)}>
        {spec.panels.map((panel) => (
          <div
            key={panel.id}
            {...stylex.props(styles.panel, panel.width === "full" && styles.panelFull)}
          >
            <div {...stylex.props(styles.panelTitle)}>{panel.title}</div>
            {panel.data.kind === "stat" && (
              <div {...stylex.props(styles.stat)}>
                <span {...stylex.props(text.num, styles.statValue)}>{panel.data.value}</span>
                {panel.data.delta && (
                  <span
                    {...stylex.props(
                      text.mono,
                      styles.statDelta,
                      panel.data.tone === "good" && styles.statDeltaGood,
                      panel.data.tone === "warn" && styles.statDeltaWarn,
                    )}
                  >
                    {panel.data.delta}
                  </span>
                )}
              </div>
            )}
            {panel.data.kind === "series" && (
              <div {...stylex.props(styles.series)}>
                {(() => {
                  const max = Math.max(...panel.data.points.map((p) => p.y), 1);
                  return panel.data.points.map((point) => (
                    <div
                      key={point.x}
                      title={`${point.x}: ${point.y}${panel.data.kind === "series" && panel.data.unit ? ` ${panel.data.unit}` : ""}`}
                      {...stylex.props(
                        styles.bar,
                        styles.barHeight(`${Math.max(12, Math.round((point.y / max) * 100))}%`),
                      )}
                    />
                  ));
                })()}
              </div>
            )}
            {panel.data.kind === "table" && (
              <div {...stylex.props(styles.table)}>
                <div
                  {...stylex.props(
                    styles.tableHead,
                    styles.columns(
                      panel.data.columns.length === 3
                        ? THREE_COLUMNS
                        : `repeat(${panel.data.columns.length}, minmax(0, 1fr))`,
                    ),
                  )}
                >
                  {panel.data.columns.map((col, idx, cols) => (
                    <span
                      key={col}
                      {...stylex.props(
                        styles.headCell,
                        cols.length === 3 && idx === 2 && styles.cellEnd,
                      )}
                    >
                      {col}
                    </span>
                  ))}
                </div>
                {panel.data.rows.map((row, idx) => (
                  <div
                    key={idx}
                    {...stylex.props(
                      text.mono,
                      styles.tableRow,
                      styles.columns(
                        row.length === 3 ? THREE_COLUMNS : `repeat(${row.length}, minmax(0, 1fr))`,
                      ),
                    )}
                  >
                    {row.map((cell, ci) => (
                      <span
                        key={ci}
                        {...stylex.props(
                          text.truncate,
                          styles.cell,
                          ci === 0 && styles.cellLead,
                          row.length === 3 && ci === 2 && styles.cellEnd,
                        )}
                      >
                        {cell}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

const styles = stylex.create({
  dashboard: { display: "flex", flexDirection: "column", gap: 10 },
  dashboardHead: {
    display: "flex",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 8,
  },
  dashboardTitle: { fontWeight: 600, fontSize: 13.5 },
  dashboardDescription: { fontSize: 11.5, color: tokens.muted },
  dashboardUpdated: {
    fontSize: 11,
    color: tokens.faint,
    whiteSpace: "nowrap",
    flexShrink: 0,
  },
  panels: { display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 },
  panel: {
    paddingBlock: 10,
    paddingInline: 12,
    borderRadius: radius.md,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
  },
  panelFull: { gridColumnStart: 1, gridColumnEnd: -1 },
  panelTitle: { fontSize: 11.5, color: tokens.muted, marginBottom: 6 },

  stat: { display: "flex", alignItems: "baseline", gap: 8 },
  statValue: { fontSize: 20, fontWeight: 650, letterSpacing: "-0.02em" },
  statDelta: { fontSize: 11, color: tokens.muted },
  statDeltaGood: { color: tokens.green },
  statDeltaWarn: { color: tokens.warning },

  series: {
    display: "flex",
    alignItems: "flex-end",
    gap: 4,
    height: 54,
    paddingTop: 6,
  },
  bar: {
    flex: "1",
    borderTopLeftRadius: 3,
    borderTopRightRadius: 3,
    borderBottomRightRadius: 0,
    borderBottomLeftRadius: 0,
    backgroundColor: tokens.accent,
    opacity: 0.8,
  },
  // A bar's share of the tallest point in its series.
  barHeight: (height: string) => ({ height }),

  table: { display: "flex", flexDirection: "column", gap: 5, fontSize: 11.5 },
  tableHead: { display: "grid", gap: 10, color: tokens.faint, fontWeight: 550 },
  tableRow: {
    display: "grid",
    gap: 10,
    paddingTop: 5,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  // The tracks follow the number of columns in the data.
  columns: (template: string) => ({ gridTemplateColumns: template }),
  headCell: { textAlign: "left" },
  cell: { minWidth: 0, textAlign: "left", color: tokens.muted },
  cellLead: { color: tokens.text },
  cellEnd: { textAlign: "right" },
});
