import * as stylex from "@stylexjs/stylex";
import { useCallback, useRef, useState } from "react";
import type { PullRequestComment, PullRequestComments } from "@/shared/protocol";
import { safeHttpUrl, type LinkedPull } from "@/v2/app/daemon-adapter";
import { LoadingText } from "@/v2/primitives/LoadingText";
import { MarkdownSurface } from "@/v2/primitives/MarkdownSurface";
import { IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { tokens } from "@/v2/theme/tokens.stylex";
import { createApi, livePullRequestSchema, pullRequestCommentsSchema } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";
import {
  useLivePullRequest,
  checkCounts,
  checkWord,
  mergeLines,
} from "@/web/data/live-pull-request";
import type { ReadingPosition } from "@/web/data/reading-position";

const onScreen = () => true;

function usePull(reviewId: string | undefined, shown: boolean) {
  const [discussion, setDiscussion] = useState<PullRequestComments>();
  const [error, setError] = useState<string>();
  const request = useRef(0);
  const base = "/api/reviews/" + encodeURIComponent(reviewId ?? "") + "/pull-request";
  const load = useCallback(
    (refresh: boolean) =>
      createApi(browserFetch, readBrowserToken()).json(
        base + "-live" + (refresh ? "?refresh=1" : ""),
        livePullRequestSchema,
      ),
    [base],
  );
  const comments = useCallback(
    (refresh: boolean) => {
      const id = ++request.current;
      void createApi(browserFetch, readBrowserToken())
        .json(base + (refresh ? "?refresh=1" : ""), pullRequestCommentsSchema)
        .then(
          (data) => {
            if (request.current !== id) return;
            setDiscussion(data);
            setError(undefined);
          },
          (err: unknown) => {
            if (request.current === id)
              setError(err instanceof Error ? err.message : "Could not read comments.");
          },
        );
    },
    [base],
  );
  const live = useLivePullRequest(load, shown && !!reviewId, onScreen, comments);
  return { live, discussion, error };
}

function Comment({ item }: { item: PullRequestComment & { state?: string } }) {
  const url = safeHttpUrl(item.url);
  const date = new Date(item.createdAt);
  const when = Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
  return (
    <article {...stylex.props(styles.comment)}>
      <div {...stylex.props(styles.row)}>
        <strong>@{item.author}</strong>
        {item.state && item.state !== "COMMENTED" && (
          <span>{item.state.toLowerCase().replaceAll("_", " ")}</span>
        )}
        {item.draft && <span>Pending</span>}
        {url ? (
          <a
            href={url}
            title={date.toLocaleString()}
            target="_blank"
            rel="noopener noreferrer"
            {...stylex.props(styles.link)}
          >
            {when}
          </a>
        ) : (
          when
        )}
      </div>
      {item.body && <MarkdownSurface kind="description" markdown={item.body} />}
    </article>
  );
}

function Discussion({ data }: { data: PullRequestComments }) {
  const entries = [
    ...data.conversation.map((item) => ({
      key: "comment" + item.id,
      date: item.createdAt,
      content: <Comment item={item} />,
    })),
    ...data.reviews
      .filter((item) => item.body.trim() || item.state !== "COMMENTED")
      .map((item) => ({
        key: "review" + item.id,
        date: item.createdAt,
        content: <Comment item={item} />,
      })),
    ...data.threads
      .filter((thread) => thread.comments.length)
      .map((thread) => ({
        key: "thread" + thread.id,
        date: thread.comments[0]!.createdAt,
        content: (
          <div {...stylex.props(styles.thread)}>
            <code>
              {thread.path}
              {thread.line !== null ? ":" + thread.line : " · Outdated"}
            </code>
            {thread.comments.map((item) => (
              <Comment key={item.id} item={item} />
            ))}
          </div>
        ),
      })),
  ].sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  return entries.length ? (
    entries.map((entry) => (
      <div key={entry.key} {...stylex.props(styles.entry)}>
        {entry.content}
      </div>
    ))
  ) : (
    <p>No comments yet.</p>
  );
}

/** A saved review identifies the PR for the host. Its snapshot opens separately. */
export function PullRequestPanel({
  pull,
  reviewId,
  shown,
  place,
  openReview,
}: {
  pull: LinkedPull;
  reviewId?: string;
  shown: boolean;
  place: ReadingPosition;
  openReview: (id: string) => void;
}) {
  const { live, discussion, error } = usePull(reviewId, shown);
  const data = live.data;
  const ready = !!(data || live.error) && !!(discussion || error);
  const restore = useCallback(
    (node: HTMLDivElement | null) => {
      if (node && ready && place.top) node.scrollTop = place.top;
    },
    [place, ready],
  );
  return (
    <div
      data-slot="pull-request"
      ref={restore}
      onScroll={(e) => place.remember(e.currentTarget.scrollTop)}
      {...stylex.props(styles.scroll)}
    >
      <div {...stylex.props(styles.body)}>
        <div {...stylex.props(styles.row)}>
          <span>
            {new URL(pull.url).pathname.split("/pull/")[0]?.slice(1)} {pull.detail}
          </span>
          <a
            href={pull.url}
            target="_blank"
            rel="noopener noreferrer"
            {...stylex.props(styles.link, styles.github)}
          >
            Open on GitHub
          </a>
          {reviewId && (
            <IconButton
              aria-label="Refresh pull request"
              disabled={live.loading}
              onClick={live.refresh}
            >
              <V2Icon name="refresh" size={14} />
            </IconButton>
          )}
        </div>
        <h1 {...stylex.props(text.documentTitle, styles.heading)}>{data?.title ?? pull.title}</h1>
        {data && (
          <div {...stylex.props(styles.row)}>
            <span>{data.state[0]!.toUpperCase() + data.state.slice(1)}</span> · @{data.author} ·{" "}
            <code>
              {data.head} → {data.base}
            </code>
          </div>
        )}
        {!reviewId ? (
          <p>
            This thread has no saved review for this pull request. Open it on GitHub to read the
            discussion.
          </p>
        ) : (
          <>
            {live.error && <p role="alert">{live.error}</p>}
            {data ? (
              <>
                <div {...stylex.props(styles.description)}>
                  {data.body.trim() ? (
                    <MarkdownSurface
                      kind="description"
                      markdown={data.body}
                      pullDescription={reviewId}
                    />
                  ) : (
                    "No description provided."
                  )}
                </div>
                <details>
                  <summary {...stylex.props(styles.action)}>
                    Merge status{data.checks.length ? " · " + checkCounts(data.checks) : ""}
                  </summary>
                  {mergeLines(data).map((line) => (
                    <div key={line.text}>{line.text}</div>
                  ))}
                  {data.checks.map((check) => (
                    <div key={check.id}>
                      {check.name} · {checkWord(check)}
                    </div>
                  ))}
                </details>
              </>
            ) : (
              live.loading && <LoadingText>Reading pull request…</LoadingText>
            )}
            <button
              type="button"
              onClick={() => openReview(reviewId)}
              {...stylex.props(styles.action)}
            >
              Open saved review <V2Icon name="arrow-right" size={13} />
            </button>
            <h2 {...stylex.props(styles.discussion)}>Discussion</h2>
            {error && <p role="alert">{error}</p>}
            {discussion ? (
              <Discussion data={discussion} />
            ) : (
              !error && <LoadingText>Reading comments…</LoadingText>
            )}
          </>
        )}
      </div>
    </div>
  );
}

const styles = stylex.create({
  scroll: { overflowY: "auto", minHeight: 0, flex: "1" },
  body: {
    maxWidth: 800,
    marginInline: "auto",
    paddingBlock: 22,
    paddingInline: "5%",
    overflowWrap: "anywhere",
    color: tokens.muted,
    fontSize: 13,
    lineHeight: 1.6,
  },
  heading: { marginBlock: 10, color: tokens.text },
  row: { display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", fontSize: 12.5 },
  github: { marginInlineStart: "auto" },
  link: { color: { default: tokens.muted, ":hover": tokens.text }, textDecoration: "none" },
  description: { marginBlock: 22 },
  action: {
    color: { default: tokens.muted, ":hover": tokens.text },
    backgroundColor: "transparent",
    padding: 0,
    borderWidth: 0,
    cursor: "pointer",
    fontSize: 13,
    lineHeight: "30px",
  },
  discussion: { marginTop: 28, marginBottom: 8, fontWeight: 500, color: tokens.text, fontSize: 18 },
  entry: {
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
    paddingBlock: 16,
  },
  comment: { display: "grid", gridTemplateColumns: "minmax(0, 1fr)", gap: 6 },
  thread: {
    display: "grid",
    gap: 14,
    borderInlineStartWidth: 2,
    borderInlineStartStyle: "solid",
    borderInlineStartColor: tokens.line,
    paddingInlineStart: 14,
  },
});
