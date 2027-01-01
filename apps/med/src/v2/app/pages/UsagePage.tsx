import { Button } from "@/v2/primitives/controls";
import { LoadingText } from "@/v2/primitives/LoadingText";
import * as stylex from "@stylexjs/stylex";
import { Fragment, useMemo, useState } from "react";
import type { UsageReport } from "@/shared/usage-report";
import { modelName } from "@/v2/app/panels/UsageRows";
import { pathOfPage } from "@/v2/behaviors/main-mode";
import {
  AGENT_NAMES,
  USAGE_RANGES,
  chooseRange,
  countShort,
  countWhole,
  fromCache,
  isDay,
  money,
  periodOf,
  rangeOfSearch,
  searchOfRange,
  summarize,
  tokensIn,
  type UsageRange,
} from "@/v2/behaviors/usage";
import { Page, PageHeading, PageSection } from "@/v2/primitives/Page";
import { Segmented } from "@/v2/primitives/Segmented";
import { tooltip } from "@/v2/primitives/Tooltip";
import { agentColor } from "@/v2/primitives/usage/agent-colors";
import { SpendChart } from "@/v2/primitives/usage/SpendChart";
import { SpendTable } from "@/v2/primitives/usage/SpendTable";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";
import { browserFetch } from "@/web/data/live";
import { useAgentPresets } from "@/web/data/owned-session";
import { useUsageReport } from "@/web/data/usage-report";

/**
 * What every session on this Mac spent in a range of days: the total, each
 * day's spend by agent, the tokens by kind, and the spend by agent and by
 * model. Classic Med's Usage page (docs/usage/usage.md). The range is in the
 * address's query, so a reload keeps it.
 */
export function UsagePage() {
  useDocumentTitle("Usage", 3);
  const [range, setRange] = useState(() => rangeOfSearch(location.search));
  const { report, stale, pending, error, retry } = useUsageReport(
    range.from,
    range.to,
    browserFetch,
  );
  const presets = useAgentPresets(true, browserFetch);
  const nameOf = (agent: string) =>
    AGENT_NAMES[agent] ?? presets?.find((preset) => preset.id === agent)?.name ?? agent;
  const choose = (next: UsageRange) => {
    setRange(next);
    history.replaceState(null, "", `${pathOfPage("usage")}${searchOfRange(next)}`);
  };
  const shown = useMemo(() => report && summarize(report.from, report.to, report.rows), [report]);

  return (
    <Page label="Usage">
      <PageHeading title="Usage" />
      <div {...stylex.props(styles.controls)}>
        <Segmented
          label="Range"
          options={USAGE_RANGES.map(({ key, label }) => ({ value: key, label }))}
          value={range.key}
          onChange={(key) => choose(chooseRange(key, range))}
        />
        {range.key === "custom" && (
          <div {...stylex.props(styles.dates)}>
            <input
              type="date"
              aria-label="From"
              value={range.from}
              max={range.to}
              onChange={(event) =>
                isDay(event.target.value) &&
                choose({ key: "custom", from: event.target.value, to: range.to })
              }
              {...stylex.props(styles.date)}
            />
            <span {...stylex.props(styles.to)}>to</span>
            <input
              type="date"
              aria-label="To"
              value={range.to}
              min={range.from}
              onChange={(event) =>
                isDay(event.target.value) &&
                choose({ key: "custom", from: range.from, to: event.target.value })
              }
              {...stylex.props(styles.date)}
            />
          </div>
        )}
      </div>

      {error && (
        <p role="alert" {...stylex.props(styles.error)}>
          {error}{" "}
          <Button variant="ghost" onClick={retry}>
            Try again
          </Button>
        </p>
      )}

      <section
        aria-label="Spend"
        aria-busy={pending || undefined}
        {...stylex.props(styles.body, stale && shown && !error && styles.stale)}
      >
        <p data-slot="usage-period" {...stylex.props(styles.period)}>
          {periodOf(report ?? range)}
          {pending && shown && (
            <span role="status">
              <LoadingText> · Updating usage…</LoadingText>
            </span>
          )}
        </p>
        {!shown ? (
          !error && (
            <p role="status" {...stylex.props(styles.reading)}>
              <LoadingText>Reading the transcripts…</LoadingText>
            </p>
          )
        ) : (
          <>
            {report?.incomplete && (
              <p role="status" {...stylex.props(styles.note)}>
                Some transcripts couldn’t be read. These totals may be low.
              </p>
            )}
            <p data-slot="usage-total" {...stylex.props(styles.hero)}>
              {money(shown.total.cost)}
            </p>
            <p {...stylex.props(styles.summary)}>
              <span>
                {countWhole(shown.total.requests)}{" "}
                {shown.total.requests === 1 ? "request" : "requests"}
              </span>
              <span>{countShort(tokensIn(shown.total))} tokens</span>
              {shown.total.requests > 0 && (
                <span>{Math.round(fromCache(shown.total) * 100)}% of prompts from cache</span>
              )}
            </p>

            {shown.buckets.length > 1 && shown.total.requests > 0 && (
              <SpendChart buckets={shown.buckets} nameOf={nameOf} />
            )}

            {shown.total.requests === 0 ? (
              <p {...stylex.props(styles.empty)}>No sessions in this range.</p>
            ) : (
              <>
                {/* The tokens by kind: figures in type, as the summary is. */}
                <dl {...stylex.props(styles.figures)}>
                  {(
                    [
                      ["Input", shown.total.input],
                      ["Cache write", shown.total.cacheWrite],
                      ["Cache read", shown.total.cacheRead],
                      ["Output", shown.total.output],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} {...stylex.props(styles.figure)}>
                      <dt {...stylex.props(styles.figureLabel)}>{label}</dt>
                      <dd {...tooltip(countWhole(value))} {...stylex.props(styles.figureValue)}>
                        {countShort(value)}
                      </dd>
                    </div>
                  ))}
                </dl>

                <PageSection title="Agents">
                  <SpendTable
                    label="Agent"
                    total={shown.total.cost}
                    rows={shown.agents.map(([agent, sum]) => ({
                      key: agent,
                      name: nameOf(agent),
                      colors: [agentColor(agent)],
                      sum,
                    }))}
                  />
                </PageSection>

                <PageSection title="Models">
                  <SpendTable
                    label="Model"
                    total={shown.total.cost}
                    rows={shown.models.map(([model, sum, agents]) => ({
                      key: model,
                      name: modelName(model),
                      // Which agents ran it, where more than one ran.
                      ...(shown.agents.length > 1 ? { detail: agents.map(nameOf).join(", ") } : {}),
                      colors: agents.map(agentColor),
                      sum,
                    }))}
                  />
                </PageSection>
              </>
            )}

            <footer {...stylex.props(styles.notes)}>
              {shown.theirs.length > 0 && (
                <p {...stylex.props(styles.note)}>
                  {[
                    ...new Set(
                      shown.theirs.map(
                        (row) => `${nameOf(row.agent)}'s own price for ${modelName(row.model)}`,
                      ),
                    ),
                  ].join("; ")}
                  .
                </p>
              )}
              {shown.unpriced.length > 0 && (
                <p {...stylex.props(styles.note)}>
                  No price for{" "}
                  {[...new Set(shown.unpriced.map((row) => modelName(row.model)))].join(", ")}: its
                  tokens count, its cost does not.
                </p>
              )}
              {report && <PriceNote prices={report.prices} />}
              <p {...stylex.props(styles.note)}>
                Local Claude Code, Codex, Pi and Antigravity Desktop sessions, plus Antigravity
                sessions run by Med.
              </p>
            </footer>
          </>
        )}
      </section>
    </Page>
  );
}

/** Where the prices come from, and the day each price page was read. */
function PriceNote({ prices }: { prices: UsageReport["prices"] }) {
  const pages = [
    { name: "Anthropic", source: prices.source, readAt: prices.readAt },
    ...(prices.openai ? [{ name: "OpenAI", ...prices.openai }] : []),
    ...(prices.google ? [{ name: "Google", ...prices.google }] : []),
  ];
  // One date in the note when the price pages were read on the same day.
  const oneDate = pages.every((page) => page.readAt === prices.readAt);
  return (
    <p {...stylex.props(styles.note)}>
      Estimate at list prices{oneDate ? ` of ${prices.readAt}` : ""}:{" "}
      {pages.map((page, index) => (
        <Fragment key={page.name}>
          {index > 0 && ", "}
          <a href={page.source} target="_blank" rel="noreferrer" {...stylex.props(styles.link)}>
            {page.name}
          </a>
          {!oneDate && ` ${page.readAt}`}
        </Fragment>
      ))}
      .
    </p>
  );
}

const NARROW = "@media (max-width: 640px)";
const reduced = "@media (prefers-reduced-motion: reduce)";

// Classic Med's Usage page (UsagePage.tsx), value for value, but for the
// token figures, which are type and not tiles.
const styles = stylex.create({
  controls: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, marginTop: 18 },
  dates: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 8 },
  date: {
    boxSizing: "border-box",
    width: 150,
    height: 30,
    paddingBlock: 0,
    paddingInline: 9,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: { default: tokens.line, ":hover": tokens.lineStrong, ":focus": tokens.accentLine },
    borderRadius: radius.sm,
    backgroundColor: tokens.fill,
    color: tokens.text,
    fontFamily: font.ui,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
    outline: "none",
    boxShadow: { default: "none", ":focus": `0 0 0 3px ${tokens.accentSoft}` },
  },
  to: { color: tokens.faint, fontSize: 13 },
  error: { margin: 0, marginTop: 16, color: tokens.red, fontSize: 13, lineHeight: 1.5 },
  body: {
    marginTop: 36,
    transitionProperty: "opacity",
    transitionDuration: { default: "160ms", [reduced]: "0ms" },
    transitionDelay: "0ms",
  },
  // Another range's figures fade after a moment, while the new ones load.
  stale: { opacity: 0.55, transitionDelay: "250ms" },
  period: { margin: 0, color: tokens.muted, fontSize: 13 },
  // It shows only when the read takes a while.
  reading: {
    margin: 0,
    marginTop: 10,
    color: tokens.faint,
    fontSize: 15,
  },
  hero: {
    margin: 0,
    marginTop: 6,
    fontSize: { default: 52, [NARROW]: 42 },
    lineHeight: 1.05,
    fontWeight: 550,
    letterSpacing: "-0.035em",
    fontVariantNumeric: "tabular-nums",
  },
  summary: {
    display: "flex",
    flexWrap: "wrap",
    columnGap: 18,
    rowGap: 4,
    margin: 0,
    marginTop: 12,
    color: tokens.muted,
    fontSize: 13.5,
    fontVariantNumeric: "tabular-nums",
  },
  empty: { margin: 0, marginTop: 40, color: tokens.faint, fontSize: 14 },
  figures: {
    display: "grid",
    gridTemplateColumns: {
      default: "repeat(4, minmax(0, 1fr))",
      [NARROW]: "repeat(2, minmax(0, 1fr))",
    },
    gap: 10,
    margin: 0,
    marginTop: 40,
  },
  figure: { display: "grid", gap: 4 },
  figureLabel: { color: tokens.muted, fontSize: 12.5 },
  figureValue: {
    margin: 0,
    justifySelf: "start",
    fontSize: 20,
    fontWeight: 550,
    letterSpacing: "-0.015em",
    fontVariantNumeric: "tabular-nums",
  },
  notes: { display: "grid", gap: 6, marginTop: 40 },
  note: { margin: 0, color: tokens.faint, fontSize: 12.5, lineHeight: 1.55 },
  link: {
    color: tokens.muted,
    textDecorationLine: "underline",
    textDecorationColor: tokens.lineStrong,
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
  },
});
