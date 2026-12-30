import { forgetImages, promptImages } from "@/v2/effects/use-prompt-images";
import { AgentBar, SettingProblem } from "@/v2/app/ComposerSettings";
import {
  useComposerSettings,
  useSettingWrite,
  type SettingWrites,
} from "@/v2/app/use-composer-settings";
import { useFollowUps } from "@/v2/app/use-follow-ups";
import { WindowColumn } from "@/v2/app/WindowColumn";
import { lastReply } from "@/v2/behaviors/turn-work";
import { useThreadFiles } from "@/v2/app/use-thread-files";
import type { ReadingFile } from "@/v2/app/use-file-window";
import { ThreadFiles } from "@/v2/primitives/markdown/ThreadFile";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import { useMemo, useState } from "react";
import type { Thread } from "@/shared/threads";
import { SessionAgents, agentsOf } from "@/v2/app/SessionAgents";
import { ComposerBanner } from "@/v2/app/ComposerBanner";
import { ChangesPanel } from "@/v2/app/panels/ChangesPanel";
import { InspectorPanel } from "@/v2/app/panels/InspectorPanel";
import { NotesPanel } from "@/v2/app/panels/NotesPanel";
import { ReviewPanel } from "@/v2/app/panels/ReviewPanel";
import type { ReviewAs, RightPanel, VaultNote } from "@/v2/app/types";
import { useGuidedReview } from "@/v2/app/use-guided-review";
import { useReviewFile } from "@/v2/app/use-review-file";
import { useThreadSession } from "@/v2/app/use-thread-session";
import { useWorkingChanges } from "@/v2/app/use-working-changes";
import type { ReplyDrafts } from "@/v2/app/reply-drafts";
import type { TriggerOption } from "@/v2/behaviors/token-input";
import type { ReadingPositions } from "@/v2/behaviors/scroll-anchor";
import { SessionThreadView } from "@/v2/primitives/SessionThreadView";
import { tokens } from "@/v2/theme/tokens.stylex";
import { openIn } from "@/web/data/agent-inbox";
import { browserFetch } from "@/web/data/live";
import { forkSession } from "@/web/data/owned-session";
import { useMinuteClock } from "@/web/data/relative-time";

interface ThreadWorkspaceProps {
  thread: Thread;
  onReadFile: (file: ReadingFile, origin: HTMLElement) => void;
  positions: ReadingPositions;
  comments: ReturnType<typeof createDocumentDrafts>;
  drafts: ReplyDrafts;
  settingWrites: SettingWrites;
  /** A note or a page covers the thread: it stays mounted, so its stream and draft stay. */
  hidden: boolean;
  rightSidebarOpen: boolean;
  rightPanel: RightPanel;
  /** The panel fills the workspace; the thread stays mounted, out of view. */
  rightExpanded: boolean;
  onSelectRightPanel: (panel: RightPanel, expand?: boolean) => void;
  /** How the Review panel shows a review: the window's choice, the same for each thread. */
  reviewAs: ReviewAs;
  onReviewAs: (as: ReviewAs) => void;
  /** The composer's note options; the thread adds its session's commands. */
  noteTriggerOptions: readonly TriggerOption[];
  vaultNotes: readonly VaultNote[];
  onOpenVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
  onOpenObsidianPalette: () => void;
  onSelectThread: (id: string) => void;
  /** When set from a `/review/<id>` deep link, selects that review on this thread. */
  requestedReview?: { readonly id: string; readonly seq: number } | null;
  onNotice: (message: string | null) => void;
}

/** The active thread: its session in the main column, and the right panel beside it. */
export function ThreadWorkspace({
  thread,
  onReadFile,
  positions,
  comments,
  drafts,
  settingWrites,
  hidden,
  rightSidebarOpen,
  rightPanel,
  rightExpanded,
  onSelectRightPanel,
  reviewAs,
  onReviewAs,
  noteTriggerOptions,
  vaultNotes,
  onOpenVaultNote,
  onOpenObsidianPalette,
  onSelectThread,
  requestedReview,
  onNotice,
}: ThreadWorkspaceProps) {
  const write = useSettingWrite(settingWrites, thread.id);
  const {
    earlier,
    items,
    isSession,
    streamConn,
    owned,
    inbox,
    usage,
    agentLabel,
    commands,
    streamState,
  } = useThreadSession(thread, write.refresh);
  const settings = useComposerSettings(owned, write);
  const [composer] = useState(() => drafts.open(thread.id));
  const follow = useFollowUps(
    thread.id,
    thread.agent,
    owned.state,
    inbox,
    composer,
    drafts.queued,
    onNotice,
  );
  const agents = useMemo(() => agentsOf(items), [items]);
  const [agentId, selectAgent] = useState<string | null>(null);
  const activeAgent = agents.find((agent) => agent.id === agentId);
  const references = useThreadFiles(
    thread,
    !hidden && !activeAgent && !rightExpanded,
    lastReply(streamState),
    onReadFile,
  );
  const triggerOptions = useMemo(
    () => [...commands, ...noteTriggerOptions],
    [commands, noteTriggerOptions],
  );

  // Live working diff (Changes panel): read again when the thread or its diff count changes.
  const activeRepoPath = thread.checkout ?? thread.repository?.path;
  const changes = useWorkingChanges(
    rightSidebarOpen,
    rightPanel,
    activeRepoPath,
    `${thread.updatedAt}:${thread.changes?.additions ?? 0}:${thread.changes?.deletions ?? 0}`,
  );

  // Live saved review (Review panel) + daemon-persisted review notes.
  // The Review panel shows a review as its Markdown file, or as classic's
  // guide: each is read only while it shows.
  const reviewShows = rightSidebarOpen && rightPanel === "review";
  const review = useGuidedReview(
    thread,
    reviewShows && reviewAs === "guide",
    rightPanel,
    onNotice,
    comments,
  );
  const [appliedReviewSeq, setAppliedReviewSeq] = useState(0);
  if (
    requestedReview &&
    requestedReview.seq !== appliedReviewSeq &&
    thread.reviews.some((entry) => entry.id === requestedReview.id)
  ) {
    setAppliedReviewSeq(requestedReview.seq);
    review.setSelectedReviewId(requestedReview.id);
  }
  // A review's file that showed stays mounted, out of view, when another
  // panel shows or the panel closes: the reader finds the page where they
  // left it, with its open thread and its find. The host is asked for a new
  // text only while the page shows.
  const fileShows = reviewShows && reviewAs === "file";
  const [fileShowed, setFileShowed] = useState(false);
  if (fileShows && !fileShowed) setFileShowed(true);
  const fileKept = fileShowed && reviewAs === "file";
  const reviewFile = useReviewFile(
    fileShows || fileKept ? review.activeReviewId : null,
    // Not under a note or a page that covers the thread.
    fileShows && !hidden,
    onNotice,
    comments,
  );
  const openReview = (reviewId: string) => {
    review.setSelectedReviewId(reviewId);
    onSelectRightPanel("review", streamState.turns.length === 0);
  };

  const latestReview = thread.reviews[0];
  const reviewDock = latestReview
    ? {
        reviewId: latestReview.id,
        title: streamState.turns.length === 0 ? latestReview.title : undefined,
        files: latestReview.changes?.files ?? 0,
        added: latestReview.changes?.additions ?? 0,
        removed: latestReview.changes?.deletions ?? 0,
      }
    : undefined;

  // The clock for each reply's age ("27 min ago"): the thread view takes it
  // as a prop, so it reads no clock of its own.
  const now = useMinuteClock(!hidden);

  // Permission prompt, elsewhere line, or lost stream above the composer.
  const permission = owned.state?.permission;
  const elsewherePlace = isSession
    ? openIn(inbox.state, thread.session?.id ?? thread.id)
    : undefined;
  const reconnecting = streamConn?.status === "error";
  const composerBanner =
    permission || elsewherePlace || reconnecting || !isSession ? (
      <ComposerBanner
        reconnecting={reconnecting}
        permission={permission}
        onNotice={onNotice}
        onAnswerPermission={(id, option, reply) =>
          owned.act({ action: "permission", id, option, ...reply })
        }
        elsewherePlace={elsewherePlace}
        isSession={isSession}
      />
    ) : undefined;

  return (
    <div {...stylex.props(styles.workspace, hidden && styles.hidden)}>
      <main {...stylex.props(styles.main, rightExpanded && styles.hidden)}>
        <SessionAgents
          agents={agents}
          active={activeAgent}
          select={selectAgent}
          now={now}
          seq={streamState.seq}
        />
        <div {...stylex.props(styles.main, activeAgent && styles.hidden)}>
          <ThreadFiles value={references}>
            <SessionThreadView
              positions={positions}
              earlier={earlier}
              generation={streamConn?.generation}
              replyBox={composer}
              height="100%"
              store={streamState}
              placeholder={`Message ${agentLabel}, or @ to mention…`}
              now={now}
              loading={
                isSession &&
                items.length === 0 &&
                (streamConn === null || streamConn.status === "connecting")
              }
              triggerOptions={triggerOptions}
              reviewDock={reviewDock}
              composerBanner={composerBanner}
              agentTools={{
                awaitingAnswer: !!permission,
                controls: <AgentBar settings={settings} />,
                problem: settings.problem && <SettingProblem settings={settings} />,
                cycle: settings.cycle,
                pending: settings.pending,
                follow,
              }}
              hideComposer={!isSession}
              onSend={async (payload, id, original) => {
                if (!isSession) return;
                const attachments = payload.tokens.map((tok) => ({
                  label: tok.label,
                  text: tok.value,
                }));
                const images = promptImages("reply", payload.images);
                // A silent connection must not strand later messages.
                const message = await inbox.send(
                  {
                    id,
                    text: payload.text.trim() || payload.tokens.map((t) => t.label).join(" "),
                    noteIds: [],
                    ...(images.length ? { images } : {}),
                    ...(payload.afterTurn ? { afterTurn: true } : {}),
                    ...(attachments.length > 0 ? { attachments } : {}),
                  },
                  AbortSignal.timeout(30_000),
                );
                if (message.delivery === "failed")
                  return { failed: message.error || "The agent could not take this message." };
                drafts.queued.save(thread.id, message, original, images);
                forgetImages("reply", payload.images);
              }}
              onStop={
                owned.state
                  ? () => {
                      void owned.act({ action: "interrupt" }).catch(() => {});
                    }
                  : undefined
              }
              onForkTurn={
                isSession && thread.agent === "claude"
                  ? (turnId) => {
                      void forkSession(thread.id, { at: turnId }, browserFetch)
                        .then((forked) => {
                          if (forked.id) onSelectThread(forked.id);
                        })
                        .catch((err: unknown) => {
                          onNotice(err instanceof Error ? err.message : "Could not fork turn.");
                        });
                    }
                  : undefined
              }
              onOpenReview={openReview}
              onWikiLink={(target) => {
                const match = vaultNotes.find(
                  (n) =>
                    n.title.toLowerCase() === target.toLowerCase() ||
                    n.path.toLowerCase().includes(target.toLowerCase()),
                );
                if (match) {
                  void onOpenVaultNote(match.vaultId, match.vaultName, match.path);
                } else {
                  onOpenObsidianPalette();
                }
              }}
            />
          </ThreadFiles>
        </div>
      </main>

      {(rightSidebarOpen || fileKept) && (
        <WindowColumn
          kind={rightPanel}
          full={rightExpanded}
          hidden={!rightSidebarOpen || hidden}
          xstyle={[
            styles.sidebar,
            rightExpanded && styles.sidebarExpanded,
            !rightSidebarOpen && styles.hidden,
          ]}
        >
          {/* A review's file has its own box, which stays when another panel shows. */}
          {(fileShows || fileKept) && (
            <div {...stylex.props(styles.panel, styles.panelFile, !fileShows && styles.hidden)}>
              <ReviewPanel
                review={review}
                file={reviewFile}
                as="file"
                comments={comments}
                onAs={onReviewAs}
                expanded={rightExpanded}
                isSession={isSession}
                agentLabel={agentLabel}
                inbox={inbox}
                onNotice={onNotice}
              />
            </div>
          )}
          {/* One box for every other panel: its scroll position stays when the panel changes. */}
          {rightSidebarOpen && (
            <div
              {...stylex.props(
                styles.panel,
                rightPanel === "inspector"
                  ? styles.panelInspector
                  : rightPanel === "notes"
                    ? styles.panelNotes
                    : styles.panelDiff,
                fileShows && styles.hidden,
              )}
            >
              {rightPanel === "inspector" ? (
                <InspectorPanel
                  thread={thread}
                  agentLabel={agentLabel}
                  ownedState={owned.state}
                  activeReviewId={review.activeReviewId}
                  onOpenReview={openReview}
                  usage={usage}
                  onCompact={
                    isSession
                      ? () => {
                          void inbox
                            .send({
                              id: crypto.randomUUID(),
                              text: "/compact",
                              noteIds: [],
                              afterTurn: true,
                            })
                            .catch((err: unknown) =>
                              onNotice(
                                err instanceof Error ? err.message : "Could not send /compact.",
                              ),
                            );
                        }
                      : undefined
                  }
                />
              ) : rightPanel === "changes" ? (
                <ChangesPanel thread={thread} changes={changes} />
              ) : rightPanel === "review" ? (
                reviewAs === "guide" && (
                  <ReviewPanel
                    review={review}
                    file={reviewFile}
                    as="guide"
                    onAs={onReviewAs}
                    expanded={rightExpanded}
                    isSession={isSession}
                    agentLabel={agentLabel}
                    inbox={inbox}
                    onNotice={onNotice}
                  />
                )
              ) : (
                <NotesPanel vaultNotes={vaultNotes} onOpenVaultNote={onOpenVaultNote} />
              )}
            </div>
          )}
        </WindowColumn>
      )}
    </div>
  );
}

const styles = stylex.create({
  workspace: {
    flex: "1",
    minHeight: 0,
    display: "flex",
    overflow: "hidden",
  },
  hidden: { display: "none" },
  main: {
    flex: "1",
    minWidth: 0,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
  },
  // The right panel, on the canvas: a hairline at its left edge, drawn
  // inside it, so the inspector's content is its whole 300 pixels less the padding.
  sidebar: {
    flexShrink: 0,
    boxShadow: `inset 1px 0 0 0 ${tokens.line}`,
    backgroundColor: tokens.canvas,
    display: "flex",
    flexDirection: "column",
    minHeight: 0,
  },
  // Expanded: the panel is the workspace, with no hairline at its left edge.
  sidebarExpanded: { flex: "1", width: "auto", maxWidth: "none", boxShadow: "none" },
  // Each panel's padding and flow inside the shared scroll box.
  panel: { flex: "1", minHeight: 0, overflowY: "auto" },
  panelInspector: {
    paddingTop: 0,
    paddingInline: 16,
    paddingBottom: 16,
    display: "flex",
    flexDirection: "column",
  },
  panelDiff: { padding: 14 },
  // A review's file is a page that scrolls itself: the box only holds it.
  panelFile: { display: "flex", flexDirection: "column", overflowY: "hidden" },
  panelNotes: {
    padding: 14,
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
});
