import * as stylex from "@stylexjs/stylex";
import { useId, useState } from "react";
import type { PullInboxRow } from "@/shared/pull-inbox";
import { PullRows, PullSkeleton } from "@/v2/app/pages/pulls/PullRows";
import { useOpenPull, usePullInbox } from "@/v2/app/use-pull-inbox";
import { pullKey } from "@/v2/behaviors/pull-inbox";
import { focusOnMount } from "@/v2/effects/focus";
import { Button, IconButton } from "@/v2/primitives/controls";
import { Page, PageHeading } from "@/v2/primitives/Page";
import { Select } from "@/v2/primitives/settings/SettingsParts";
import { V2Icon } from "@/v2/theme/icons";
import { motion } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import { useDocumentTitle } from "@/web/data/document-title";
import { browserFetch } from "@/web/data/live";
import { useAgentPresets } from "@/web/data/owned-session";
import { relativeTime } from "@/web/data/relative-time";

interface PullRequestsPageProps {
  /** The thread that shows a review, once the window's list has it. */
  threadOf: (reviewId: string, withAgent: boolean) => string | undefined;
  onOpenThread: (threadId: string) => void;
}

/**
 * Every open pull request that involves you, as gh reads GitHub on the host:
 * what waits on you, then your own. A row opens the pull request in a
 * worktree with its review, as a thread; ⌘↵ starts an agent there to review
 * it; ⌥↵ shows it on GitHub. Classic Med's Pull requests page.
 */
export function PullRequestsPage({ threadOf, onOpenThread }: PullRequestsPageProps) {
  useDocumentTitle("Pull requests", 3);
  const id = useId();
  const [all, setAll] = useState(false);
  const { inbox, error, refreshing, now, refresh } = usePullInbox(all);
  const { opening, open } = useOpenPull(threadOf, onOpenThread);
  const [active, setActive] = useState(0);
  const agents = useAgentPresets(true, browserFetch)?.filter((agent) => agent.available) ?? [];
  const agent = agents.find((entry) => entry.id === "claude") ?? agents[0];
  const rows = inbox ? [...inbox.waiting, ...inbox.yours] : [];
  const selected = Math.min(active, Math.max(0, rows.length - 1));
  const rowId = (index: number) => `${id}-row-${index}`;
  const act = (row: PullInboxRow | undefined, how: "open" | "review" | "github") => {
    if (!row) return;
    if (how === "github") window.open(row.url, "_blank", "noopener");
    else open(row.url, how === "review" ? agent?.id : undefined);
  };
  const choose = (scope: "registered" | "all") => {
    setAll(scope === "all");
    setActive(0);
  };
  const repositories = inbox?.scope === "registered" ? inbox.repositories.length : 0;
  // A read that fails behind a list on screen says so quietly.
  const failure = inbox && (error || inbox.failed?.reason);
  return (
    <Page label="Pull requests">
      <PageHeading
        title="Pull requests"
        lead={
          <>
            Requests you opened or need to review.{" "}
            <span role="status" {...stylex.props(styles.readAt)}>
              {repositories > 0 &&
                `${repositories} ${repositories === 1 ? "repository" : "repositories"} · `}
              {inbox ? `Updated ${relativeTime(Date.parse(inbox.readAt), now)}.` : ""}
            </span>
          </>
        }
      >
        <div {...stylex.props(styles.tools)}>
          <IconButton aria-label="Refresh pull requests" aria-busy={refreshing} onClick={refresh}>
            <V2Icon name="refresh" size={14} xstyle={refreshing && motion.spin} />
          </IconButton>
          <Select
            label="Where to look"
            value={all ? "all" : "registered"}
            choices={[
              {
                value: "registered",
                label: "Your repositories",
              },
              { value: "all", label: "All of GitHub" },
            ]}
            onChange={choose}
          />
        </div>
      </PageHeading>
      {error && !inbox && (
        <p role="alert" {...stylex.props(styles.notice, styles.bad)}>
          {error}
        </p>
      )}
      {failure && (
        <p role="note" {...stylex.props(styles.note)}>
          Med could not refresh the list: {failure}
        </p>
      )}
      {/* A GitHub host that gh could not read, while the others listed. */}
      {!!inbox?.skipped?.length && (
        <div role="note" {...stylex.props(styles.note)}>
          {inbox.skipped.map((entry) => (
            <p key={entry.host} {...stylex.props(styles.noteLine)}>
              Med could not read {entry.host}: {entry.reason}
            </p>
          ))}
        </div>
      )}
      {inbox?.unavailable && (
        <div {...stylex.props(styles.empty)}>
          <p {...stylex.props(styles.emptyTitle)}>No pull requests to show</p>
          <p {...stylex.props(styles.emptyNote)}>{inbox.unavailable}</p>
          {!all && (
            <Button onClick={() => choose("all")} xstyle={styles.emptyAction}>
              Show all of GitHub
            </Button>
          )}
        </div>
      )}
      {/* The list has the focus; the rows are its options, and its keys act
          on the selected one. */}
      <div
        ref={focusOnMount}
        role="listbox"
        aria-label="Pull requests"
        aria-busy={!inbox && !error}
        aria-keyshortcuts={agent ? "Enter Space Meta+Enter Alt+Enter" : "Enter Space Alt+Enter"}
        hidden={!!inbox?.unavailable || (!!error && !inbox)}
        tabIndex={0}
        aria-activedescendant={rows[selected] ? rowId(selected) : undefined}
        onKeyDown={(event) => {
          const action = pullKey(event, selected, rows.length, !!agent);
          if (!action) return;
          event.preventDefault();
          if (action.kind === "act") return act(rows[selected], action.how);
          setActive(action.to);
          document.getElementById(rowId(action.to))?.scrollIntoView({ block: "nearest" });
        }}
        {...stylex.props(styles.list)}
      >
        {inbox ? (
          <>
            <PullRows
              title="Waiting on you"
              rows={inbox.waiting}
              offset={0}
              empty="Nothing waits on you."
              {...{ rowId, selected, now, viewer: inbox.viewer, agent, opening, act }}
              onHover={setActive}
            />
            <PullRows
              title="Yours"
              rows={inbox.yours}
              offset={inbox.waiting.length}
              empty="None open."
              {...{ rowId, selected, now, viewer: inbox.viewer, agent, opening, act }}
              onHover={setActive}
            />
          </>
        ) : (
          <PullSkeleton />
        )}
      </div>
    </Page>
  );
}

const styles = stylex.create({
  readAt: { display: "block", minHeight: "1lh", fontVariantNumeric: "tabular-nums" },
  tools: { display: "flex", alignItems: "center", gap: 8 },
  list: { outline: "none" },
  notice: { margin: 0, marginTop: 44, fontSize: 14 },
  bad: { color: tokens.red },
  note: { margin: 0, marginTop: 24, color: tokens.muted, fontSize: 13, lineHeight: 1.5 },
  noteLine: { margin: 0 },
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
  emptyAction: { marginTop: 14 },
});
