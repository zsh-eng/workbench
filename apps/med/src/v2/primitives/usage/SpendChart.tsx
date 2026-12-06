import * as stylex from "@stylexjs/stylex";
import { useState } from "react";
import {
  bucketLabel,
  bucketTitle,
  chartScale,
  money,
  moneyTick,
  rankOf,
  type Bucket,
} from "@/v2/behaviors/usage";
import { agentColor } from "@/v2/primitives/usage/agent-colors";
import { tokens } from "@/v2/theme/tokens.stylex";

/** The plot's height in pixels. */
const PLOT = 172;

/** Each day's spend, stacked by agent, with the day's split on hover or focus. */
export function SpendChart({
  buckets,
  nameOf,
}: {
  buckets: readonly Bucket[];
  nameOf: (agent: string) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const agents = [...new Set(buckets.flatMap((bucket) => [...bucket.agents.keys()]))].sort(
    (a, b) => rankOf(a) - rankOf(b),
  );
  const { top, ticks, every } = chartScale(buckets);
  const shown = active === null ? undefined : buckets[active];
  const share = (value: number) => `${(value / top) * 100}%`;
  return (
    <figure aria-label="Spend by day and agent" {...stylex.props(styles.chart)}>
      <div {...stylex.props(styles.plot)}>
        <div aria-hidden="true" {...stylex.props(styles.grid)}>
          {ticks.map((tick) => (
            <div key={tick} {...stylex.props(styles.gridLine, styles.bottom(share(tick)))}>
              <span {...stylex.props(styles.tick)}>{moneyTick(tick)}</span>
            </div>
          ))}
        </div>
        <div
          {...stylex.props(styles.columns, styles.columnCount(buckets.length))}
          onPointerLeave={() => setActive(null)}
        >
          {buckets.map((bucket, index) => (
            <button
              key={bucket.date.getTime()}
              type="button"
              aria-label={`${bucketTitle(bucket)}: ${money(bucket.total)}`}
              onPointerEnter={() => setActive(index)}
              onFocus={() => setActive(index)}
              onBlur={() => setActive(null)}
              {...stylex.props(styles.column)}
            >
              <span
                {...stylex.props(
                  styles.stack,
                  styles.height(share(bucket.total)),
                  active === index && styles.stackActive,
                )}
              >
                {agents
                  // A part under a pixel tall draws nothing; the readout has it.
                  .filter((agent) => ((bucket.agents.get(agent) ?? 0) / top) * PLOT > 1)
                  .toReversed()
                  .map((agent) => (
                    <span
                      key={agent}
                      {...stylex.props(
                        styles.segment(bucket.agents.get(agent) ?? 0, agentColor(agent)),
                      )}
                    />
                  ))}
              </span>
            </button>
          ))}
        </div>
        {shown && active !== null && (
          <div
            role="status"
            {...stylex.props(
              styles.readout,
              // Beside the column, on the side with room, at the plot's top.
              active < buckets.length / 2
                ? styles.left(`calc(${((active + 1) / buckets.length) * 100}% + 6px)`)
                : styles.right(
                    `calc(${((buckets.length - active) / buckets.length) * 100}% + 6px)`,
                  ),
            )}
          >
            <span {...stylex.props(styles.readoutTitle)}>{bucketTitle(shown)}</span>
            <span {...stylex.props(styles.readoutTotal)}>{money(shown.total)}</span>
            {agents.length > 1 &&
              agents
                .filter((agent) => (shown.agents.get(agent) ?? 0) > 0)
                .map((agent) => (
                  <span key={agent} {...stylex.props(styles.readoutRow)}>
                    <span
                      aria-hidden="true"
                      {...stylex.props(styles.lineKey, styles.fill(agentColor(agent)))}
                    />
                    <span {...stylex.props(styles.readoutValue)}>
                      {money(shown.agents.get(agent) ?? 0)}
                    </span>
                    <span {...stylex.props(styles.readoutName)}>{nameOf(agent)}</span>
                  </span>
                ))}
          </div>
        )}
      </div>
      <div aria-hidden="true" {...stylex.props(styles.labels)}>
        {buckets.map((bucket, index) => (
          <span key={bucket.date.getTime()} {...stylex.props(styles.label)}>
            {index % every === 0 ? bucketLabel(bucket) : ""}
          </span>
        ))}
      </div>
      {agents.length > 1 && (
        <figcaption {...stylex.props(styles.legend)}>
          {agents.map((agent) => (
            <span key={agent} {...stylex.props(styles.legendItem)}>
              <span
                aria-hidden="true"
                {...stylex.props(styles.swatch, styles.fill(agentColor(agent)))}
              />
              {nameOf(agent)}
            </span>
          ))}
        </figcaption>
      )}
    </figure>
  );
}

// Classic Med's chart (UsagePage.tsx), value for value.
const styles = stylex.create({
  chart: { margin: 0, marginTop: 36 },
  plot: { position: "relative", height: PLOT, marginLeft: 44 },
  grid: { position: "absolute", inset: 0, pointerEvents: "none" },
  gridLine: {
    position: "absolute",
    left: 0,
    right: 0,
    height: 0,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  bottom: (at: string) => ({ bottom: at }),
  tick: {
    position: "absolute",
    right: "100%",
    marginRight: 10,
    transform: "translateY(-50%)",
    color: tokens.faint,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  columns: { position: "absolute", inset: 0, display: "grid", columnGap: 2 },
  columnCount: (count: number) => ({ gridTemplateColumns: `repeat(${count}, minmax(0, 1fr))` }),
  column: {
    position: "relative",
    display: "flex",
    alignItems: "flex-end",
    justifyContent: "center",
    minWidth: 0,
    height: "100%",
    padding: 0,
    borderWidth: 0,
    borderRadius: 4,
    backgroundColor: "transparent",
    cursor: "default",
    outline: "none",
    boxShadow: { default: "none", ":focus-visible": `0 0 0 2px ${tokens.accentLine}` },
  },
  stack: {
    display: "flex",
    flexDirection: "column",
    gap: 2,
    width: "min(24px, 100%)",
    minHeight: 0,
    overflow: "hidden",
    borderTopLeftRadius: 4,
    borderTopRightRadius: 4,
    transitionProperty: "filter",
    transitionDuration: "120ms",
  },
  height: (height: string) => ({ height }),
  stackActive: { filter: "brightness(1.12) saturate(1.05)" },
  segment: (grow: number, color: string) => ({
    flexGrow: grow,
    flexBasis: 0,
    minHeight: 0,
    backgroundColor: color,
  }),
  left: (at: string) => ({ left: at }),
  right: (at: string) => ({ right: at }),
  fill: (color: string) => ({ backgroundColor: color }),
  readout: {
    position: "absolute",
    top: 0,
    zIndex: 2,
    display: "grid",
    gap: 3,
    minWidth: 150,
    paddingBlock: 9,
    paddingInline: 11,
    // Classic's 8px corner at Codex's 1.4 rounding.
    borderRadius: "11.2px",
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    pointerEvents: "none",
    whiteSpace: "nowrap",
  },
  readoutTitle: { color: tokens.muted, fontSize: 12 },
  readoutTotal: { fontSize: 15, fontWeight: 550, fontVariantNumeric: "tabular-nums" },
  readoutRow: { display: "flex", alignItems: "center", gap: 7, fontSize: 12.5 },
  lineKey: { width: 10, height: 2, borderRadius: 1, flexShrink: 0 },
  readoutValue: { fontWeight: 500, fontVariantNumeric: "tabular-nums" },
  readoutName: { color: tokens.muted },
  labels: { display: "flex", gap: 2, marginLeft: 44, marginTop: 8 },
  label: {
    display: "flex",
    justifyContent: "center",
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    overflow: "visible",
    whiteSpace: "nowrap",
    color: tokens.faint,
    fontSize: 11,
    fontVariantNumeric: "tabular-nums",
  },
  legend: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: 16,
    rowGap: 6,
    marginLeft: 44,
    marginTop: 14,
    color: tokens.muted,
    fontSize: 12.5,
  },
  legendItem: { display: "inline-flex", alignItems: "center", gap: 6 },
  swatch: { width: 8, height: 8, borderRadius: 2 },
});
