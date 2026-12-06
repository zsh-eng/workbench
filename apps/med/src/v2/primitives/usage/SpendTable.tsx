import * as stylex from "@stylexjs/stylex";
import { countShort, countWhole, money, type Sum } from "@/v2/behaviors/usage";
import { tooltip } from "@/v2/primitives/Tooltip";
import { tokens } from "@/v2/theme/tokens.stylex";

export interface SpendTableRow {
  key: string;
  name: string;
  /** A quiet note after the name, such as the agents that ran a model. */
  detail?: string;
  /** The agents' colours; the first one draws the share line. */
  colors: readonly string[];
  sum: Sum;
}

const COUNTS = [
  ["Input", "input"],
  ["Output", "output"],
  ["Cache read", "cacheRead"],
  ["Cache write", "cacheWrite"],
] as const;

/** Spend and tokens by agent or by model, largest first, each with its share of the spend. */
export function SpendTable({
  label,
  total,
  rows,
}: {
  /** The first column's name: Agent, or Model. */
  label: string;
  total: number;
  rows: readonly SpendTableRow[];
}) {
  return (
    <div {...stylex.props(styles.scroll)}>
      <table {...stylex.props(styles.table)}>
        <thead>
          <tr>
            <th scope="col" {...stylex.props(styles.th, styles.nameCell)}>
              {label}
            </th>
            <th scope="col" {...stylex.props(styles.th, styles.number, styles.wide)}>
              Requests
            </th>
            {COUNTS.map(([name]) => (
              <th key={name} scope="col" {...stylex.props(styles.th, styles.number, styles.wide)}>
                {name}
              </th>
            ))}
            <th scope="col" {...stylex.props(styles.th, styles.number)}>
              Spend
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map(({ key, name, detail, colors, sum }) => (
            <tr key={key}>
              <th scope="row" {...stylex.props(styles.td, styles.nameCell)}>
                <span {...stylex.props(styles.name)}>
                  <span aria-hidden="true" {...stylex.props(styles.dots)}>
                    {colors.map((color, index) => (
                      // Two agents outside the four share one colour.
                      <span
                        key={`${index}:${color}`}
                        {...stylex.props(styles.dot, styles.fill(color))}
                      />
                    ))}
                  </span>
                  <span {...stylex.props(styles.nameText)}>{name}</span>
                  {detail && <span {...stylex.props(styles.detail)}>{detail}</span>}
                </span>
                <span aria-hidden="true" {...stylex.props(styles.shareTrack)}>
                  <span
                    {...stylex.props(
                      styles.share(
                        `${total > 0 ? (sum.cost / total) * 100 : 0}%`,
                        colors[0] ?? tokens.faint,
                      ),
                    )}
                  />
                </span>
              </th>
              <td {...stylex.props(styles.td, styles.number, styles.wide)}>
                {countWhole(sum.requests)}
              </td>
              {COUNTS.map(([name, field]) => (
                <td
                  key={name}
                  {...tooltip(countWhole(sum[field]))}
                  {...stylex.props(styles.td, styles.number, styles.wide)}
                >
                  {countShort(sum[field])}
                </td>
              ))}
              <td {...stylex.props(styles.td, styles.number, styles.spend)}>
                {sum.unpriced === sum.requests ? "—" : money(sum.cost)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const NARROW = "@media (max-width: 640px)";

// Classic Med's table (UsagePage.tsx), value for value.
const styles = stylex.create({
  scroll: { overflowX: "auto", maxWidth: "100%" },
  table: { width: "100%", borderCollapse: "collapse", fontSize: 13 },
  th: {
    paddingBottom: 8,
    color: tokens.faint,
    fontSize: 12,
    fontWeight: 400,
    textAlign: "left",
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  td: {
    paddingBlock: 10,
    verticalAlign: "top",
    fontWeight: 400,
    textAlign: "left",
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
  },
  nameCell: { width: "34%", paddingRight: 12 },
  number: {
    paddingLeft: 10,
    textAlign: "right",
    color: tokens.muted,
    fontVariantNumeric: "tabular-nums",
    whiteSpace: "nowrap",
  },
  wide: { display: { default: "table-cell", [NARROW]: "none" } },
  spend: { color: tokens.text, fontWeight: 500 },
  name: { display: "flex", alignItems: "center", gap: 8, minWidth: 0 },
  dots: { display: "inline-flex", flexShrink: 0 },
  dot: {
    width: 8,
    height: 8,
    borderRadius: 2,
    marginLeft: { default: -2, ":first-child": 0 },
    boxShadow: `0 0 0 2px ${tokens.canvas}`,
  },
  fill: (color: string) => ({ backgroundColor: color }),
  nameText: { color: tokens.text, fontWeight: 500, whiteSpace: "nowrap" },
  detail: {
    minWidth: 0,
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.faint,
  },
  shareTrack: {
    display: "block",
    height: 2,
    marginTop: 7,
    marginLeft: 16,
    borderRadius: 1,
    backgroundColor: tokens.fill,
    overflow: "hidden",
  },
  share: (width: string, color: string) => ({
    display: "block",
    width,
    height: "100%",
    borderRadius: 1,
    opacity: 0.85,
    backgroundColor: color,
  }),
});
