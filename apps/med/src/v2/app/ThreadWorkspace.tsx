import { isDesktopAgy } from "@/shared/found-sessions";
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
import FileWindow from "@/v2/app/FileWindow";
import { NoteView } from "@/v2/app/NoteView";
import { type WorkspaceControls } from "@/v2/app/WorkspaceTabs";
import { reviewTarget, documentTarget } from "@/v2/app/workspace-tabs";
import type { useVaultNotes } from "@/v2/app/use-vault-notes";
import { linkedPullsOf } from "@/v2/app/daemon-adapter";
import type { ReadingFile, SymbolScope } from "@/v2/app/use-file-window";
import { ThreadFiles } from "@/v2/primitives/markdown/ThreadFile";
import type { createDocumentDrafts } from "@/v2/behaviors/document-drafts";
import * as stylex from "@stylexjs/stylex";
import { useId, useMemo, useState } from "react";
import type { Thread } from "@/shared/threads";
import { SessionAgents, agentsOf } from "@/v2/app/SessionAgents";
import { ComposerBanner } from "@/v2/app/ComposerBanner";
import { ChangesPanel } from "@/v2/app/panels/ChangesPanel";
import { ThreadSummary } from "@/v2/app/panels/ThreadSummary";
import { NotesPanel } from "@/v2/app/panels/NotesPanel";
import { ReviewPanel } from "@/v2/app/panels/ReviewPanel";
import type { VaultNote } from "@/v2/app/types";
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
  summaryOpen: boolean;
  onCloseSummary: (restoreFocus?: boolean) => void;
  workspace: WorkspaceControls;
  symbols: SymbolScope | null;
  cancelPicker: () => void;
  vaults: ReturnType<typeof useVaultNotes>["vaults"];
  resolveLink: ReturnType<typeof useVaultNotes>["resolveLink"];
  /** The panel fills the workspace; the thread stays mounted, out of view. */
  rightExpanded: boolean;
  /** The composer's note options; the thread adds its session's commands. */
  noteTriggerOptions: readonly TriggerOption[];
  vaultNotes: readonly VaultNote[];
  onOpenVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
  onOpenObsidianPalette: () => void;
  onFork: (at?: string) => void;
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
  summaryOpen,
  onCloseSummary,
  workspace,
  symbols,
  cancelPicker,
  vaults,
  resolveLink,
  rightExpanded,
  noteTriggerOptions,
  vaultNotes,
  onOpenVaultNote,
  onOpenObsidianPalette,
  onFork,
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
  const panelId = useId();
  const agents = useMemo(() => agentsOf(items), [items]);
  const [agentId, selectAgent] = useState<string | null>(null);
  const activeAgent = agents.find((agent) => agent.id === agentId);
  const conversationVisible = !hidden && !activeAgent && !rightExpanded;
  const settings = useComposerSettings(owned, write, conversationVisible);
  const references = useThreadFiles(
    thread,
    conversationVisible,
    lastReply(streamState),
    onReadFile,
  );
  const triggerOptions = useMemo(
    () => [...commands, ...noteTriggerOptions],
    [commands, noteTriggerOptions],
  );

  const tab = workspace.active;
  const target = tab?.target;
  const tabPanelId = "workspace-content";
  const reviewAs = tab?.view ?? "file";
  const reviewId = target?.kind === "review" ? (target.reviewId ?? null) : null;
  const pull =
    target?.kind === "review" && target.pull
      ? linkedPullsOf(thread).find((p) => p.url === target.pull)
      : undefined;
  const pullState = pull
    ? thread.reviews.find((r) => r.id === reviewId)?.pullRequest?.state
    : undefined;
  const shown = rightSidebarOpen && !hidden;
  const changes = useWorkingChanges(
    shown && target?.kind === "changes",
    "changes",
    thread.checkout ?? thread.repository?.path,
    `${thread.updatedAt}:${thread.changes?.additions ?? 0}:${thread.changes?.deletions ?? 0}`,
  );
  const review = useGuidedReview(
    thread,
    reviewId,
    shown && reviewAs === "guide",
    "review",
    onNotice,
    comments,
  );
  const reviewFile = useReviewFile(reviewId, shown && reviewAs === "file", onNotice, comments);
  function leaveSummary(target: "agent" | "panel") {
    onCloseSummary(false);
    requestAnimationFrame(() => {
      if (document.activeElement !== document.body) return;
      const node =
        target === "agent"
          ? document.getElementById(panelId + "-tab")
          : document.querySelector<HTMLElement>('[data-slot="v2-right-sidebar"]');
      node?.focus({ preventScroll: true });
    });
  }
  const openReview = (reviewId: string) => {
    workspace.open(reviewTarget(thread, reviewId), streamState.turns.length === 0);
  };

  const desktopHistory = thread.agent === "acp" && isDesktopAgy(thread.session?.id ?? "");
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
        onFork={thread.agent === "claude" ? onFork : undefined}
        isSession={isSession}
      />
    ) : undefined;

  return (
    <div {...stylex.props(styles.workspace, hidden && styles.hidden)}>
      <main {...stylex.props(styles.main, styles.thread, rightExpanded && styles.hidden)}>
        <div {...stylex.props(styles.main)}>
          <SessionAgents
            panelId={panelId}
            agents={agents}
            active={activeAgent}
            select={selectAgent}
            now={now}
            seq={streamState.seq}
          />
          <div
            {...(agents.length && !activeAgent
              ? { id: panelId, role: "tabpanel", "aria-labelledby": panelId + "-tab" }
              : {})}
            {...stylex.props(styles.main, activeAgent && styles.hidden)}
          >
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
                  external: !!elsewherePlace,
                  awaitingAnswer: !!permission,
                  controls: <AgentBar settings={settings} />,
                  problem: settings.problem && <SettingProblem settings={settings} />,
                  cycle: settings.cycle,
                  pending: settings.pending,
                  follow,
                }}
                hideComposer={!isSession || desktopHistory}
                onSend={async (payload, id, original) => {
                  if (!isSession || desktopHistory) return;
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
                onForkTurn={isSession && !desktopHistory ? onFork : undefined}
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
            {desktopHistory && (
              <div {...stylex.props(styles.readOnly)}>Antigravity Desktop · Read only</div>
            )}
          </div>
        </div>
        {summaryOpen && (
          <ThreadSummary
            thread={thread}
            agentLabel={agentLabel}
            ownedState={owned.state}
            activeReviewId={review.activeReviewId}
            onClose={onCloseSummary}
            agents={agents}
            activeAgent={activeAgent?.id}
            onOpenAgent={(id) => {
              selectAgent(id);
              leaveSummary("agent");
            }}
            onOpenPull={(url) => {
              leaveSummary("panel");
              workspace.open(reviewTarget(thread, undefined, url));
            }}
            onOpenChanges={() => {
              leaveSummary("panel");
              workspace.open({ kind: "changes" });
            }}
            onOpenReview={(id) => {
              leaveSummary("panel");
              openReview(id);
            }}
            usage={usage}
            onCompact={
              isSession && !desktopHistory
                ? () => {
                    void inbox
                      .send({
                        id: crypto.randomUUID(),
                        text: "/compact",
                        noteIds: [],
                        afterTurn: true,
                      })
                      .catch((err: unknown) =>
                        onNotice(err instanceof Error ? err.message : "Could not send /compact."),
                      );
                  }
                : undefined
            }
          />
        )}
      </main>

      {tab && target && shown && (
        <WindowColumn
          kind="workspace"
          full={rightExpanded}
          hidden={hidden}
          xstyle={[styles.sidebar, rightExpanded && styles.sidebarExpanded]}
        >
          <div
            key={JSON.stringify([tab.id, tab.revision])}
            id={tabPanelId}
            role="tabpanel"
            aria-labelledby={tabPanelId + "-tab"}
            data-view={target.kind}
            ref={(node) => {
              if (node && (target.kind === "changes" || target.kind === "notes") && tab.place.top)
                node.scrollTop = tab.place.top;
            }}
            onScroll={(e) => {
              if (target.kind === "changes" || target.kind === "notes")
                tab.place.remember(e.currentTarget.scrollTop);
            }}
            {...stylex.props(
              styles.panel,
              target.kind === "changes"
                ? styles.panelDiff
                : target.kind === "notes"
                  ? styles.panelNotes
                  : styles.panelReview,
            )}
          >
            {target.kind === "review" && (
              <>
                {pull && (
                  <div {...stylex.props(styles.overview)}>
                    <div {...stylex.props(styles.pullLine)}>
                      <span {...stylex.props(styles.pullTitle)} title={pull.title}>
                        {pull.title}
                      </span>
                      <a
                        href={pull.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        {...stylex.props(styles.pull)}
                      >
                        Open on GitHub ↗
                      </a>
                    </div>
                    <span {...stylex.props(styles.pullTitle)}>
                      {[
                        new URL(pull.url).pathname.split("/pull/")[0]?.slice(1),
                        pullState,
                        reviewId ? "Saved review" : "No saved review",
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </div>
                )}
                {(!pull || reviewId) && (
                  <ReviewPanel
                    place={tab.place}
                    review={review}
                    file={reviewFile}
                    as={reviewAs}
                    comments={comments}
                    onAs={workspace.setView}
                    expanded={rightExpanded}
                    isSession={isSession && !desktopHistory}
                    agentLabel={agentLabel}
                    inbox={inbox}
                    onNotice={onNotice}
                  />
                )}
              </>
            )}
            {target.kind === "changes" && <ChangesPanel thread={thread} changes={changes} />}
            {target.kind === "notes" && (
              <NotesPanel vaultNotes={vaultNotes} onOpenVaultNote={onOpenVaultNote} />
            )}
            {target.kind === "file" && (
              <FileWindow
                place={tab.place}
                picker={null}
                symbols={symbols}
                vaults={vaults}
                file={{ ...target.file, revision: tab.revision }}
                onOpen={(file) => workspace.open(documentTarget(file))}
                onCancel={cancelPicker}
                onClose={() => workspace.close(tab.id)}
              />
            )}
            {target.kind === "note" && (
              <NoteView
                alone={rightExpanded}
                place={tab.place}
                note={{ ...target.note, kind: "note", text: "", loading: true }}
                drafts={comments(`note:${target.note.vaultId}\0${target.note.path}`)}
                close={() => workspace.close(tab.id)}
                onFollowLink={async (from, href, syntax = "wiki") => {
                  const current = document.getElementById(tabPanelId);
                  const link = await resolveLink(from.vaultId, from.path, { href, syntax }).catch(
                    () => null,
                  );
                  if (current?.isConnected && current.checkVisibility() && link?.path)
                    workspace.open({ kind: "note", note: { ...target.note, path: link.path } });
                }}
                onNotice={onNotice}
              />
            )}
          </div>
        </WindowColumn>
      )}
    </div>
  );
}

const styles = stylex.create({
  readOnly: { textAlign: "center", fontSize: 12.5, paddingBlock: 12, color: tokens.muted },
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
  thread: { flexDirection: "row", position: "relative", containerType: "inline-size" },
  sidebar: {
    minWidth: 0,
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
  panelDiff: { padding: 14 },
  overview: {
    display: "flex",
    flexDirection: "column",
    gap: 4,
    padding: 14,
    flexShrink: 0,
    boxShadow: `inset 0 -1px 0 ${tokens.line}`,
    color: tokens.muted,
    fontSize: 13,
  },
  pullLine: {
    display: "flex",
    gap: 8,
    alignItems: "center",
    justifyContent: "space-between",
    color: tokens.text,
    fontWeight: 500,
  },
  pullTitle: { whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", minWidth: 0 },
  pull: { color: tokens.accent, flexShrink: 0, fontSize: 12.5, fontWeight: 400 },
  // File and Guide scroll independently of their shared toolbar.
  panelReview: { display: "flex", flexDirection: "column", overflowY: "hidden" },
  panelNotes: {
    padding: 14,
    display: "flex",
    flexDirection: "column",
    gap: 4,
  },
});
