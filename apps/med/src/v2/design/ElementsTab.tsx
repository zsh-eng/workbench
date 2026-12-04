import { useEffect, useReducer, useRef, useState } from "react";
import { agentCommentsReducer, githubReviewReducer } from "../behaviors/comments";
import { createSidebarListState, sidebarListReducer } from "../behaviors/sidebar-list";
import {
  createTokenInputState,
  serializeTokenInput,
  tokenInputReducer,
} from "../behaviors/token-input";
import { BranchDiffView, CommitDiffView, GuidedReviewView } from "../primitives/DiffViewer";
import {
  AgentCommentCard,
  GitHubCommentCard,
  GitHubReviewSubmitBar,
} from "../primitives/CommentCards";
import { MarkdownSurface } from "../primitives/MarkdownSurface";
import { DashboardPanel } from "../primitives/PaletteAndDashboard";
import { SidebarList } from "../primitives/SidebarList";
import { TokenInput } from "../primitives/TokenInput";
import { V2Icon, V2_ICON_NAMES } from "../theme/icons";
import { DESIGN_TOKENS, type MedThemeMode } from "../theme/tokens";
import {
  SAMPLE_AGENT_COMMENTS,
  SAMPLE_COMMIT_DIFF,
  SAMPLE_DASHBOARD,
  SAMPLE_DIFF_FILES,
  SAMPLE_GITHUB_REVIEW,
  SAMPLE_GUIDED_REVIEW,
  SAMPLE_OBSIDIAN_NOTES,
  SAMPLE_SIDEBAR_ITEMS,
  SAMPLE_TRIGGER_OPTIONS,
} from "./fixtures";

function Section({
  id,
  title,
  note,
  children,
}: {
  id: string;
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <section
      id={id}
      style={{
        padding: "24px 0",
        borderBottom: "1px solid var(--v2-line)",
        display: "flex",
        flexDirection: "column",
        gap: 14,
      }}
    >
      <div>
        <h2 style={{ margin: "0 0 4px", fontSize: 16, fontWeight: 600, letterSpacing: "-0.015em" }}>
          {title}
        </h2>
        <p style={{ margin: 0, fontSize: 12.5, color: "var(--v2-muted)" }}>{note}</p>
      </div>
      {children}
    </section>
  );
}

export function ElementsTab({ theme }: { theme: MedThemeMode }) {
  const [sidebar, dispatchSidebar] = useReducer(sidebarListReducer, undefined, () =>
    createSidebarListState(SAMPLE_SIDEBAR_ITEMS, "ws-restart"),
  );
  const [tokenState, dispatchToken] = useReducer(tokenInputReducer, undefined, () =>
    createTokenInputState(
      [
        {
          id: "seed:1",
          kind: "file",
          value: "src/v2/behaviors/workspace-shell.ts",
          label: "workspace-shell.ts",
        },
        {
          id: "seed:2",
          kind: "note",
          value: "Architecture/Clean-Slate-Med.md",
          label: "Clean-Slate-Med.md",
        },
      ],
      "Verify invariants on ",
    ),
  );
  const [lastSubmitted, setLastSubmitted] = useState<string | null>(null);
  const [agentComments, dispatchAgent] = useReducer(agentCommentsReducer, SAMPLE_AGENT_COMMENTS);
  const [ghReview, dispatchGh] = useReducer(githubReviewReducer, SAMPLE_GITHUB_REVIEW);
  const [diffMode, setDiffMode] = useState<"guided" | "branch" | "commit">("guided");
  const [branchFiles, setBranchFiles] = useState(SAMPLE_DIFF_FILES);
  const [lastWiki, setLastWiki] = useState<string | null>(null);
  const timersRef = useRef<number[]>([]);

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);

  const serialized = serializeTokenInput(tokenState);

  return (
    <div style={{ maxWidth: 1080, margin: "0 auto", padding: "0 24px 64px" }}>
      {/* 1. Foundations */}
      <Section
        id="foundations"
        title="Foundations — Two Crafted Themes"
        note={`Showing ${theme === "light" ? "Med Light" : "Med Dark"} semantic tokens (Codex-derived surfaces, hairlines, diff tones, and strictly separated Agent vs. GitHub comment tokens).`}
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(215px, 1fr))",
            gap: 10,
          }}
        >
          {DESIGN_TOKENS.map((token) => (
            <div
              key={token.cssVar}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "8px 10px",
                borderRadius: "var(--v2-radius-md)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
              }}
            >
              <span
                style={{
                  width: 28,
                  height: 28,
                  borderRadius: 7,
                  background: `var(${token.cssVar})`,
                  border: "1px solid var(--v2-line-strong)",
                  flexShrink: 0,
                }}
              />
              <div style={{ minWidth: 0 }}>
                <div style={{ fontSize: 12, fontWeight: 550 }}>{token.name}</div>
                <div className="v2-mono" style={{ fontSize: 10.5, color: "var(--v2-faint)" }}>
                  {theme === "light" ? token.light : token.dark}
                </div>
              </div>
            </div>
          ))}
        </div>
      </Section>

      {/* 2. Custom Icon Language */}
      <Section
        id="icons"
        title="Icon Language (16×16 · 1.5px stroke)"
        note="Cohesive geometric stroke icons built specifically for Med's shell, diff modes, agent notes, GitHub PRs, and Obsidian notes."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fill, minmax(112px, 1fr))",
            gap: 8,
          }}
        >
          {V2_ICON_NAMES.map((name) => (
            <div
              key={name}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                padding: "7px 9px",
                borderRadius: "var(--v2-radius-sm)",
                border: "1px solid var(--v2-line)",
                background: "var(--v2-panel)",
                fontSize: 11.5,
                color: "var(--v2-muted)",
              }}
            >
              <V2Icon name={name} size={15} style={{ color: "var(--v2-text)" }} />
              <span className="v2-mono" style={{ fontSize: 10.5 }}>
                {name}
              </span>
            </div>
          ))}
        </div>
      </Section>

      {/* 3. Token Input Behavior */}
      <Section
        id="token-input"
        title="Token Input (ui-sdk.dev-inspired hybrid editor)"
        note="Try typing @ for files/Obsidian notes, # for branches, / for commands, or pressing Backspace at the start to select and delete a token atomically."
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10, maxWidth: 740 }}>
          <TokenInput
            state={tokenState}
            dispatch={dispatchToken}
            options={SAMPLE_TRIGGER_OPTIONS}
            onSubmit={(payload) => setLastSubmitted(payload.text)}
          />
          <div
            className="v2-mono"
            style={{
              padding: "8px 10px",
              borderRadius: "var(--v2-radius-sm)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-panel)",
              fontSize: 11.5,
              color: "var(--v2-muted)",
              display: "flex",
              justifyContent: "space-between",
              gap: 12,
              flexWrap: "wrap",
            }}
          >
            <span>Serialized: {serialized.text || "(empty)"}</span>
            <span>
              Tokens: {serialized.tokens.length}
              {lastSubmitted ? ` · Last sent: "${lastSubmitted}"` : ""}
            </span>
          </div>
        </div>
      </Section>

      {/* 4. Sidebar Pin & Drag-and-Drop Behavior */}
      <Section
        id="sidebar-behavior"
        title="Sidebar List (Pin, Drag & Drop, Repo Grouping)"
        note="Drag any thread row to reorder within a group or drop into Pinned. Click the pin icon or press P while focused; toggle repo grouping in the search bar."
      >
        <div
          style={{
            width: 310,
            padding: 10,
            borderRadius: "var(--v2-radius-md)",
            border: "1px solid var(--v2-line)",
            background: "var(--v2-panel)",
          }}
        >
          <SidebarList state={sidebar} dispatch={dispatchSidebar} />
        </div>
      </Section>

      {/* 5. Distinct Comment Systems */}
      <Section
        id="comments"
        title="Comments — Local Agent Notes vs. Remote GitHub PR Comments"
        note="Two unmistakably distinct visual surfaces and lifecycles so local agent scratch notes are never confused with remote GitHub PR reviews."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            gap: 16,
            alignItems: "start",
          }}
        >
          <div style={{ display: "flex", flexDirection: "column", gap: 10, minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: "var(--v2-agent-accent)" }}>
              Local Agent Review Comments (warm surface)
            </div>
            {agentComments.map((thread) => (
              <AgentCommentCard
                key={thread.id}
                thread={thread}
                onSendToAgent={(id) => {
                  dispatchAgent({ type: "send-to-agent", ids: [id] });
                  const timer = window.setTimeout(() => {
                    dispatchAgent({
                      type: "agent-reply",
                      threadId: id,
                      replyId: `reply-${Date.now()}`,
                      agentName: "Claude Opus",
                      body: "Added the 50-step random toggle property test in behaviors.test.ts — all passed.",
                      createdAt: "just now",
                    });
                  }, 350);
                  timersRef.current.push(timer);
                }}
                onUserReply={(threadId, body) =>
                  dispatchAgent({
                    type: "user-reply",
                    threadId,
                    replyId: `u-${Date.now()}`,
                    body,
                    createdAt: "just now",
                  })
                }
                onToggleResolve={(threadId) => dispatchAgent({ type: "toggle-resolve", threadId })}
              />
            ))}
          </div>

          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <span style={{ fontSize: 12, fontWeight: 600 }}>
                Remote GitHub PR Comments (GitHub-framed surface)
              </span>
              <button
                type="button"
                className="v2-btn"
                style={{ height: 22, fontSize: 11 }}
                onClick={() =>
                  dispatchGh({
                    type: "set-connector",
                    ready: !ghReview.connectorReady,
                    viewerLogin: "zsheng",
                  })
                }
              >
                gh auth: {ghReview.connectorReady ? "connected" : "off"}
              </button>
            </div>
            {ghReview.threads.map((thread) => (
              <GitHubCommentCard
                key={thread.id}
                thread={thread}
                connectorReady={ghReview.connectorReady}
                onReply={(threadId, body) =>
                  dispatchGh({
                    type: "reply",
                    threadId,
                    replyId: `gh-r-${Date.now()}`,
                    body,
                    createdAt: "just now",
                  })
                }
                onToggleResolve={(threadId) => dispatchGh({ type: "toggle-resolve", threadId })}
              />
            ))}
            <GitHubReviewSubmitBar
              review={ghReview}
              onSubmit={(event) =>
                dispatchGh({ type: "submit-review", event, submittedAt: "just now" })
              }
            />
          </div>
        </div>
      </Section>

      {/* 6. Three Explicit Diff Modes */}
      <Section
        id="diff-modes"
        title="Diff Viewing — Three Explicit Modes"
        note="Guided Review (narrative + rearranged hunks + agent comments), Branch / Working Changes (tree + stage/commit), and Commit Diff (immutable SHA header)."
      >
        <div style={{ display: "flex", gap: 6 }}>
          {(
            [
              { id: "guided", label: "1. Guided Review" },
              { id: "branch", label: "2. Branch / Working Diff" },
              { id: "commit", label: "3. Commit Diff" },
            ] as const
          ).map((mode) => (
            <button
              key={mode.id}
              type="button"
              className={`v2-btn ${diffMode === mode.id ? "v2-btn-primary" : ""}`}
              onClick={() => setDiffMode(mode.id)}
            >
              {mode.label}
            </button>
          ))}
        </div>

        {diffMode === "guided" && (
          <GuidedReviewView
            review={SAMPLE_GUIDED_REVIEW}
            comments={agentComments}
            onAddComment={(path, line, body) =>
              dispatchAgent({
                type: "add-draft",
                id: `ac-${Date.now()}`,
                path,
                line,
                body,
                createdAt: "just now",
              })
            }
            onSendAllToAgent={() => dispatchAgent({ type: "send-to-agent" })}
            onSendOne={(id) => dispatchAgent({ type: "send-to-agent", ids: [id] })}
            onToggleResolve={(threadId) => dispatchAgent({ type: "toggle-resolve", threadId })}
          />
        )}
        {diffMode === "branch" && (
          <BranchDiffView
            repoName="workbench"
            branch="feat/fast-restart"
            baseBranch="main"
            files={branchFiles}
            onToggleStage={(path) =>
              setBranchFiles((prev) =>
                prev.map((file) => (file.path === path ? { ...file, staged: !file.staged } : file)),
              )
            }
            onCommit={() =>
              setBranchFiles((prev) => prev.map((file) => ({ ...file, staged: false })))
            }
          />
        )}
        {diffMode === "commit" && <CommitDiffView commit={SAMPLE_COMMIT_DIFF} />}
      </Section>

      {/* 7. Rich Rendered Formats + Generic Dashboard */}
      <Section
        id="rendered-elements"
        title="Rendered Elements — Markdown, Mermaid, Obsidian Wikilinks & Generic Dashboard"
        note="Live Pele Mermaid rendering inheriting theme tokens, clickable Obsidian [[wikilinks]], and a data-provider-agnostic Dashboard panel."
      >
        <div
          style={{
            display: "grid",
            gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))",
            gap: 16,
            alignItems: "start",
          }}
        >
          <div
            style={{
              padding: "14px 16px",
              borderRadius: "var(--v2-radius-md)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-panel)",
            }}
          >
            <MarkdownSurface
              markdown={SAMPLE_OBSIDIAN_NOTES[0]!.markdown}
              onWikiLink={(target) => setLastWiki(target)}
            />
            {lastWiki && (
              <div style={{ marginTop: 8, fontSize: 11.5, color: "var(--v2-purple)" }}>
                Clicked Obsidian wikilink: [[{lastWiki}]]
              </div>
            )}
          </div>
          <div
            style={{
              padding: 14,
              borderRadius: "var(--v2-radius-md)",
              border: "1px solid var(--v2-line)",
              background: "var(--v2-panel)",
            }}
          >
            <DashboardPanel spec={SAMPLE_DASHBOARD} />
          </div>
        </div>
      </Section>
    </div>
  );
}
