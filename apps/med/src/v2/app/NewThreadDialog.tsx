import * as stylex from "@stylexjs/stylex";
import type { NewThreadForm } from "@/v2/app/use-new-thread";
import { focusOnMount } from "@/v2/effects/focus";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { tokens } from "@/v2/theme/tokens.stylex";

interface NewThreadDialogProps {
  form: NewThreadForm;
  onClose: () => void;
}

/** The New thread dialog: a repository, an agent, the worktree choice, and the prompt. */
export function NewThreadDialog({ form, onClose }: NewThreadDialogProps) {
  return (
    <div
      role="presentation"
      {...stylex.props(styles.backdrop)}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div role="dialog" aria-modal="true" aria-label="New thread" {...stylex.props(styles.card)}>
        <div {...stylex.props(styles.header)}>
          <span {...stylex.props(styles.title)}>New thread</span>
          <IconButton aria-label="Close" onClick={onClose}>
            <V2Icon name="x" size={14} />
          </IconButton>
        </div>

        <div {...stylex.props(styles.fields)}>
          <select
            aria-label="Repository"
            value={form.effectiveRepoId}
            onChange={(e) => form.setNewRepoId(e.target.value)}
            {...stylex.props(styles.select, styles.repoSelect)}
          >
            {form.repos.length === 0 && <option value="">No registered repositories</option>}
            {form.repos.map((repo) => (
              <option key={repo.id} value={repo.id}>
                {repo.name}
              </option>
            ))}
          </select>

          <select
            aria-label="Agent"
            value={form.effectivePreset}
            onChange={(e) => form.setNewPreset(e.target.value)}
            {...stylex.props(styles.select)}
          >
            {form.availablePresets.length === 0 ? (
              <>
                <option value="claude">Claude</option>
                <option value="codex">Codex</option>
                <option value="pi">Pi</option>
              </>
            ) : (
              form.availablePresets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))
            )}
          </select>

          <label {...stylex.props(styles.worktree)}>
            <input
              type="checkbox"
              checked={form.newWorktree}
              onChange={(e) => form.setNewWorktree(e.target.checked)}
            />
            Worktree
          </label>
        </div>

        <textarea
          ref={focusOnMount}
          rows={4}
          value={form.newPrompt}
          onChange={(e) => form.setNewPrompt(e.target.value)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void form.handleCreateThread();
            }
          }}
          placeholder="Describe the task for the agent…"
          {...stylex.props(styles.prompt)}
        />

        <div {...stylex.props(styles.actions)}>
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant="primary"
            disabled={!form.effectiveRepoId || !form.newPrompt.trim() || form.creatingThread}
            onClick={() => void form.handleCreateThread()}
          >
            {form.creatingThread ? "Starting…" : "Start thread"}
          </Button>
        </div>
      </div>
    </div>
  );
}

const styles = stylex.create({
  backdrop: {
    position: "fixed",
    inset: 0,
    zIndex: 80,
    backgroundColor: "rgb(0 0 0 / 0.45)",
    display: "flex",
    alignItems: "flex-start",
    justifyContent: "center",
    paddingTop: "12vh",
  },
  card: {
    width: "min(520px, 92vw)",
    borderRadius: 12,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.lineStrong,
    backgroundColor: tokens.menu,
    boxShadow: "0 20px 60px rgb(0 0 0 / 0.35)",
    padding: 16,
    display: "flex",
    flexDirection: "column",
    gap: 12,
  },
  header: { display: "flex", alignItems: "center", justifyContent: "space-between" },
  title: { fontSize: 14, fontWeight: 560, color: tokens.text },
  fields: { display: "flex", gap: 8, flexWrap: "wrap" },
  select: {
    height: 30,
    borderRadius: 7,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    paddingBlock: 0,
    paddingInline: 8,
    fontSize: 12.5,
    fontFamily: "inherit",
  },
  repoSelect: { flex: "1", minWidth: 160 },
  worktree: {
    display: "inline-flex",
    alignItems: "center",
    gap: 6,
    fontSize: 12.5,
    color: tokens.muted,
    cursor: "pointer",
  },
  prompt: {
    width: "100%",
    resize: "vertical",
    borderRadius: 8,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    paddingBlock: 10,
    paddingInline: 12,
    fontSize: 13.5,
    lineHeight: 1.5,
    fontFamily: "inherit",
    outline: "none",
  },
  actions: { display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8 },
});
