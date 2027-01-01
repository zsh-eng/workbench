import { LoadingText } from "@/v2/primitives/LoadingText";
import { ComposerModel } from "@/v2/app/ComposerModel";
import { AddImages, Pictures } from "@/v2/primitives/PromptImages";
import { composing } from "@/v2/effects/keyboard";
import * as stylex from "@stylexjs/stylex";
import { type KeyboardEvent, useState } from "react";
import { useDraftEditor, type NewThreadForm } from "@/v2/app/use-new-thread";
import { focusOnMount } from "@/v2/effects/focus";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { radius, tokens } from "@/v2/theme/tokens.stylex";

export function NewThreadPage({
  form,
  onOpenSources,
}: {
  form: NewThreadForm;
  onOpenSources: () => void;
}) {
  const { loading, availablePresets, repos, waitingForRepos } = form;
  const { draft, ready, starting, edit, start, repository, agent, focusEditor, pictures, picker } =
    useDraftEditor(form);
  const [confirmation, setConfirmation] = useState<typeof draft>();
  const hasDraft = Boolean(draft.prompt.trim() || draft.images?.length);
  function keep(button: HTMLButtonElement) {
    setConfirmation(undefined);
    button.closest("main")?.querySelector("textarea")?.focus({ preventScroll: true });
  }
  function cancelDiscard(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key !== "Escape" || composing(e.nativeEvent)) return;
    e.preventDefault();
    keep(e.currentTarget);
  }
  return (
    <main aria-label="New thread" data-slot="v2-page" {...stylex.props(styles.page)}>
      <div {...stylex.props(styles.column)}>
        <div {...stylex.props(styles.heading)}>
          <h1 {...stylex.props(styles.title)}>New thread</h1>
          {hasDraft &&
            !starting &&
            (confirmation === draft ? (
              <>
                <Button
                  variant="ghost"
                  ref={focusOnMount}
                  onKeyDown={cancelDiscard}
                  onClick={(e) => keep(e.currentTarget)}
                >
                  Keep
                </Button>
                <Button variant="danger" onKeyDown={cancelDiscard} onClick={form.discard}>
                  Discard
                </Button>
              </>
            ) : (
              <>
                {draft.saved && !pictures.temporary && !pictures.blocked && (
                  <span {...stylex.props(styles.saved)}>Saved locally</span>
                )}
                <IconButton
                  shape="pill"
                  aria-label="Discard draft"
                  xstyle={styles.discard}
                  onClick={() => setConfirmation(draft)}
                >
                  <V2Icon name="trash" size={14} />
                </IconButton>
              </>
            ))}
        </div>
        <div {...stylex.props(styles.composer)} {...pictures.field}>
          <Pictures pictures={pictures} />
          <textarea
            ref={focusEditor}
            data-slot="task-editor"
            aria-label="Task"
            rows={4}
            value={draft.prompt}
            readOnly={starting}
            onChange={(e) => {
              setConfirmation(undefined);
              edit({ prompt: e.target.value });
            }}
            onKeyDown={(e) => {
              if (
                !composing(e.nativeEvent) &&
                !e.shiftKey &&
                !e.altKey &&
                (e.metaKey || e.ctrlKey) &&
                e.key === "Enter"
              ) {
                e.preventDefault();
                if (!e.repeat) void start();
              }
            }}
            placeholder={
              draft.images?.length ? "What should I look for?" : "What would you like to work on?"
            }
            {...stylex.props(styles.prompt)}
          />
          <div {...stylex.props(styles.actions)}>
            <label {...stylex.props(styles.picker)}>
              <V2Icon name="repo" size={14} />
              <select
                aria-label="Repository"
                value={repository?.id ?? ""}
                disabled={starting || !repos.length}
                onChange={(e) => edit({ repositoryId: e.target.value })}
                {...stylex.props(styles.select)}
              >
                {!repository && (
                  <option value="" disabled>
                    {waitingForRepos
                      ? "Repository"
                      : repos.length
                        ? "Choose repository"
                        : "No repositories"}
                  </option>
                )}
                {repos.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
              </select>
              <V2Icon name="chevron" size={12} xstyle={styles.caret} />
            </label>
            <label {...stylex.props(styles.picker, styles.agent)}>
              <V2Icon
                name={
                  agent?.id === "codex" ? "codex" : agent?.id === "claude" ? "sparkle" : "terminal"
                }
                size={14}
              />
              <select
                aria-label="Agent"
                value={agent?.id ?? ""}
                disabled={starting || !availablePresets.length}
                onChange={(e) => edit({ preset: e.target.value })}
                {...stylex.props(styles.select)}
              >
                {!agent && (
                  <option value="" disabled>
                    {form.agentsFailed
                      ? "Unavailable"
                      : loading
                        ? "Agent"
                        : availablePresets.length
                          ? "Choose agent"
                          : "No agents"}
                  </option>
                )}
                {availablePresets.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              <V2Icon name="chevron" size={12} xstyle={styles.caret} />
            </label>
            <label {...stylex.props(styles.picker, styles.worktree)}>
              <V2Icon name="branch" size={14} />
              <select
                aria-label="Where to work"
                value={draft.worktree ? "new" : "local"}
                disabled={starting}
                onChange={(e) => edit({ worktree: e.target.value === "new" })}
                {...stylex.props(styles.select)}
              >
                <option value="new">New worktree</option>
                <option value="local">
                  {repository?.branch ? `Checkout · ${repository.branch}` : "Local checkout"}
                </option>
              </select>
              <V2Icon name="chevron" size={12} xstyle={styles.caret} />
            </label>
            <div data-slot="draft-model" {...stylex.props(styles.model)}>
              {picker.options ? (
                <ComposerModel
                  key={agent?.id}
                  model={
                    picker.model && picker.options.model
                      ? { ...picker.options.model, value: picker.model }
                      : undefined
                  }
                  effort={
                    picker.effort && picker.options.effort
                      ? { ...picker.options.effort, value: picker.effort, options: picker.efforts }
                      : undefined
                  }
                  disabled={() => starting || !picker.verified}
                  onChoose={(setting, value) =>
                    picker.choose(
                      setting.category === "model" ? { model: value } : { effort: value },
                    )
                  }
                />
              ) : picker.failed ? (
                <Button variant="ghost" onClick={picker.retry} disabled={starting}>
                  Retry models
                </Button>
              ) : (
                agent && (
                  <span role="status" {...stylex.props(styles.waiting)}>
                    <LoadingText>Loading models…</LoadingText>
                  </span>
                )
              )}
            </div>
            <div {...stylex.props(styles.attachment)}>
              <AddImages pictures={pictures} />
            </div>
            <IconButton
              aria-label="Start thread"
              keys="Mod+Enter"
              shape="pill"
              xstyle={styles.start}
              disabled={!ready}
              onClick={() => void start()}
            >
              <V2Icon name="arrow-up" size={16} />
            </IconButton>
          </div>
        </div>
        {starting && (
          <div role="status" {...stylex.props(styles.hint)}>
            <LoadingText>Starting thread…</LoadingText>
          </div>
        )}
        {(waitingForRepos || (loading && !form.agentsFailed)) && (
          <div role="status" {...stylex.props(styles.hint)}>
            <LoadingText>
              {waitingForRepos ? "Loading repositories…" : "Loading agents…"}
            </LoadingText>
          </div>
        )}
        {!waitingForRepos && !repos.length && (
          <Button variant="ghost" xstyle={styles.add} onClick={onOpenSources}>
            <V2Icon name="plus" size={14} />
            Add a repository
          </Button>
        )}
        {form.agentsFailed && (
          <div role="alert" {...stylex.props(styles.hint)}>
            Couldn’t load agents.{" "}
            <Button variant="ghost" onClick={form.retryAgents}>
              Try again
            </Button>
          </div>
        )}
        {!loading && !availablePresets.length && (
          <div role="status" {...stylex.props(styles.hint)}>
            No agents are available on this computer.
          </div>
        )}
        {agent && picker.last && picker.options && !picker.verified && (
          <div role="status" {...stylex.props(styles.hint)}>
            <LoadingText>Checking saved model…</LoadingText>
          </div>
        )}
        {agent && picker.last && (picker.failed || (picker.unavailable && picker.verified)) && (
          <div role="alert" {...stylex.props(styles.hint)}>
            {picker.failed
              ? "Couldn’t check the saved model."
              : `The saved choice (${[picker.last?.model, picker.last?.effort].filter(Boolean).join(", ")}) is unavailable.`}{" "}
            <Button variant="ghost" onClick={() => picker.choose()} disabled={starting}>
              Use default
            </Button>
          </div>
        )}
        {hasDraft && !draft.saved && (
          <div role="alert" {...stylex.props(styles.hint)}>
            Draft kept in this window only. Browser storage is unavailable.
          </div>
        )}
        {draft.prompt.trim().length > 100_000 && (
          <div role="alert" {...stylex.props(styles.error)}>
            Shorten the task to 100,000 characters to start.
          </div>
        )}
        {form.error && (
          <div role="alert" {...stylex.props(styles.error)}>
            {form.error}
          </div>
        )}
      </div>
    </main>
  );
}

const narrow = "@container (max-width: 581px)";
const tight = "@container (max-width: 319px)";
const styles = stylex.create({
  page: {
    flex: "1",
    minWidth: 0,
    minHeight: 0,
    overflowY: "auto",
    backgroundColor: tokens.canvas,
    color: tokens.text,
  },
  column: {
    maxWidth: 680,
    boxSizing: "content-box",
    marginInline: "auto",
    paddingInline: { default: 36, "@media (max-width: 640px)": 14 },
    paddingTop: {
      default: "clamp(48px, 22dvh, 250px)",
      "@media (max-width: 640px)": "clamp(20px, 9dvh, 88px)",
      "@media (max-height: 480px)": 14,
    },
    paddingBottom: 24,
  },
  heading: { display: "flex", alignItems: "center", gap: 4, minHeight: 40, marginBottom: 12 },
  title: {
    margin: 0,
    marginRight: "auto",
    fontSize: { default: 24, "@media (max-width: 480px)": 21 },
    fontWeight: 550,
    letterSpacing: "-0.022em",
    lineHeight: 1.25,
  },
  saved: { fontSize: 12, color: tokens.faint },
  discard: {
    width: { default: 34, "@media (pointer: coarse)": 40 },
    height: { default: 34, "@media (pointer: coarse)": 40 },
    transform: "none",
  },
  composer: {
    containerType: "inline-size",
    padding: 8,
    borderRadius: radius.xl,
    backgroundColor: tokens.raised,
    boxShadow: { default: tokens.shadowComposer, ":focus-within": tokens.shadowComposerFocus },
  },
  prompt: {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    fieldSizing: "content",
    minHeight: "clamp(76px, 14dvh, 132px)",
    maxHeight: "max(100px, 44dvh)",
    paddingBlock: 10,
    paddingInline: 10,
    resize: "none",
    backgroundColor: "transparent",
    borderWidth: 0,
    color: tokens.text,
    fontFamily: "inherit",
    fontSize: { default: 15, "@media (pointer: coarse)": 16 },
    lineHeight: 1.55,
    outline: "none",
    "::placeholder": { color: tokens.faint },
  },
  // The grid depends on the space for the task, never on the names of
  // the repository, agent or branch. The arrow keeps its own column.
  actions: {
    display: "grid",
    gridTemplateColumns: {
      // Reserve the width of “New worktree” including its arrow.
      // Below 582px it shares the first column with the repository.
      default: "minmax(0, 1fr) minmax(0, 1fr) 144px minmax(0, 1.5fr) 44px 44px",
      [narrow]: "minmax(min(144px, 49%), 1fr) minmax(0, 1.14fr) 44px",
    },
    alignItems: "center",
    gap: 2,
    marginTop: 6,
  },
  agent: { gridColumn: "2" },
  attachment: {
    gridColumn: { default: "5", [narrow]: "3" },
    gridRow: "1",
    display: "flex",
    justifyContent: "center",
  },
  worktree: { gridColumn: { default: "3", [narrow]: "1" } },
  model: {
    minWidth: 0,
    gridColumn: { default: "4", [narrow]: "2" },
    display: "flex",
    alignItems: "center",
  },
  waiting: {
    color: tokens.faint,
    fontSize: 12,
    paddingInline: 8,
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  picker: {
    position: "relative",
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingInline: { default: 9, [tight]: 4 },
    minWidth: 0,
    maxWidth: "100%",
    height: { default: 34, "@media (pointer: coarse)": 42 },
    borderRadius: radius.pill,
    color: tokens.muted,
    backgroundColor: {
      default: "transparent",
      ":hover": tokens.fill,
      ":focus-within": tokens.fillStrong,
    },
  },
  caret: { pointerEvents: "none", color: tokens.faint },
  // The native control covers the whole target. Draw the same arrow as
  // Model so WebKit's double arrow can't clip a short agent name.
  select: {
    position: "absolute",
    inset: 0,
    boxSizing: "border-box",
    appearance: "none",
    paddingInlineStart: { default: 28, [tight]: 23 },
    paddingInlineEnd: { default: 25, [tight]: 20 },
    minWidth: 0,
    width: "100%",
    textOverflow: "ellipsis",
    backgroundColor: "transparent",
    borderWidth: 0,
    color: "inherit",
    fontSize: 12.5,
    fontFamily: "inherit",
    cursor: "pointer",
    height: "100%",
  },
  start: {
    marginLeft: "auto",
    marginRight: 2,
    width: { default: 34, "@media (pointer: coarse)": 40 },
    height: { default: 34, "@media (pointer: coarse)": 40 },
    backgroundColor: { default: tokens.text, ":hover": tokens.text },
    color: { default: tokens.canvas, ":hover": tokens.canvas },
    transform: "none",
  },
  hint: { overflowWrap: "anywhere", padding: 10, fontSize: 13, color: tokens.muted },
  add: { marginTop: 12 },
  error: { color: tokens.red, padding: 10, fontSize: 13, overflowWrap: "anywhere" },
});
