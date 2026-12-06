import * as stylex from "@stylexjs/stylex";
import { useDashboardList } from "@/v2/app/use-dashboards";
import { groupsOf, panelFacts } from "@/v2/behaviors/dashboard-grid";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Page, PageHeading, PageSection } from "@/v2/primitives/Page";
import { tooltip } from "@/v2/primitives/Tooltip";
import { V2Icon } from "@/v2/theme/icons";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";
import { relativeTime } from "@/web/data/relative-time";

/**
 * Every dashboard that the host finds, by where it lives: Med's own folder
 * ("Personal") and each repository. The list is read again while it shows.
 */
export function DashboardList({ onOpen }: { onOpen: (id: string) => void }) {
  useDocumentTitle("Dashboards");
  const { list, error, busy, now, read } = useDashboardList();
  const [copied, setCopied] = useExpiringState<boolean>(1500);
  const total = list?.dashboards.length ?? 0;
  const copyDoc = () => {
    navigator.clipboard
      .writeText("med docs dashboards")
      .then(() => setCopied(true))
      .catch(() => {});
  };
  return (
    <Page label="Dashboards">
      <PageHeading
        title="Dashboards"
        count={list ? `${total} ${total === 1 ? "dashboard" : "dashboards"}` : undefined}
        lead={
          <>
            A dashboard is a <code {...stylex.props(styles.code)}>.dashboard.yaml</code> file that
            opens as its own page: inputs, views, and live chart panels found in your repositories
            and in <span {...tooltip(list?.folder)}>Med&apos;s dashboards folder</span>.
          </>
        }
      >
        <IconButton
          aria-label="Find dashboards again"
          aria-busy={busy}
          onClick={read}
          xstyle={busy && styles.busy}
        >
          <V2Icon name="refresh" size={14} />
        </IconButton>
      </PageHeading>
      {error && (
        <p role="alert" {...stylex.props(styles.problem)}>
          {error}
        </p>
      )}
      {list && !total && (
        <div {...stylex.props(styles.empty)}>
          <p {...stylex.props(styles.emptyTitle)}>No dashboards yet</p>
          <p {...stylex.props(styles.emptyNote)}>
            Ask an agent for one: it writes a{" "}
            <code {...stylex.props(styles.code)}>.dashboard.yaml</code>, checks it with{" "}
            <code {...stylex.props(styles.code)}>med dashboard check</code>, and it appears here.
          </p>
          <Button variant="ghost" onClick={copyDoc} xstyle={styles.copy}>
            <code {...stylex.props(styles.code)}>med docs dashboards</code>
            <V2Icon name={copied ? "check" : "copy"} size={12} />
          </Button>
        </div>
      )}
      {groupsOf(list?.dashboards ?? []).map(([where, entries]) => (
        <PageSection key={where} title={where} count={entries.length}>
          <div {...stylex.props(styles.rows)}>
            {entries.map((entry) => (
              <button
                key={entry.id}
                type="button"
                data-dashboard-row={entry.id}
                onClick={() => onOpen(entry.id)}
                {...stylex.props(styles.row)}
              >
                <span {...stylex.props(styles.text)}>
                  <span {...stylex.props(styles.title)}>{entry.title}</span>
                  <span {...stylex.props(styles.facts, !!entry.problem && styles.warning)}>
                    {entry.problem ?? entry.description ?? entry.relative}
                  </span>
                </span>
                <span {...stylex.props(styles.end)}>
                  <span>{panelFacts(entry.panels, entry.views)}</span>
                  <span {...stylex.props(styles.when)}>{relativeTime(entry.modified, now)}</span>
                </span>
              </button>
            ))}
          </div>
        </PageSection>
      ))}
    </Page>
  );
}

const spin = stylex.keyframes({ to: { transform: "rotate(360deg)" } });

const styles = stylex.create({
  code: { fontFamily: font.mono, fontSize: 12.5 },
  busy: {
    animationName: { default: spin, "@media (prefers-reduced-motion: reduce)": "none" },
    animationDuration: "0.9s",
    animationTimingFunction: "linear",
    animationIterationCount: "infinite",
  },
  problem: { margin: 0, marginTop: 24, color: tokens.red, fontSize: 13 },
  empty: { marginTop: 44 },
  emptyTitle: { margin: 0, fontSize: 15, fontWeight: 550 },
  emptyNote: {
    margin: 0,
    marginTop: 6,
    maxWidth: 520,
    color: tokens.muted,
    fontSize: 13.5,
    lineHeight: 1.55,
  },
  // The command's own button: its words, and a mark that says it was copied.
  copy: { gap: 8, marginTop: 12, marginInlineStart: -8, color: tokens.muted },
  rows: { display: "flex", flexDirection: "column" },
  // A line of the list: the hover's fill reaches past the column's edge, the
  // text keeps to it, and a hairline between rows keeps to the text.
  row: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    gap: 16,
    boxSizing: "border-box",
    minHeight: 60,
    marginInline: -12,
    paddingBlock: 12,
    paddingInline: 12,
    borderWidth: 0,
    borderRadius: radius.row,
    backgroundColor: { default: "transparent", ":hover": tokens.hover },
    color: tokens.text,
    fontFamily: font.ui,
    textAlign: "start",
    cursor: "pointer",
    outline: { default: "none", ":focus-visible": `2px solid ${tokens.accentLine}` },
    outlineOffset: -2,
    "::before": {
      content: '""',
      position: "absolute",
      top: 0,
      left: 12,
      right: 12,
      height: 1,
      backgroundColor: tokens.line,
    },
  },
  text: { display: "flex", flexDirection: "column", gap: 3, flex: "1", minWidth: 0 },
  title: { fontSize: 14, fontWeight: 500 },
  facts: {
    overflow: "hidden",
    textOverflow: "ellipsis",
    whiteSpace: "nowrap",
    color: tokens.muted,
    fontSize: 12.5,
  },
  warning: { color: tokens.warning },
  end: {
    display: "flex",
    alignItems: "center",
    gap: 12,
    flexShrink: 0,
    color: tokens.muted,
    fontSize: 12,
    fontVariantNumeric: "tabular-nums",
  },
  when: { color: tokens.faint },
});
