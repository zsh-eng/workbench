import * as stylex from "@stylexjs/stylex";
import type { NewThreadForm } from "@/v2/app/use-new-thread";
import { Button, IconButton } from "@/v2/primitives/controls";
import { V2Icon } from "@/v2/theme/icons";
import { tokens } from "@/v2/theme/tokens.stylex";

function present(dialog: HTMLDialogElement | null) {
  if (!dialog) return;
  dialog.showModal();
  dialog.querySelector("textarea")?.focus();
  return () => dialog.close();
}

export function NewThreadDialog({ form, onClose }: { form: NewThreadForm; onClose: () => void }) {
  return (
    <dialog
      ref={present}
      closedby={form.creatingThread ? "none" : "any"}
      aria-modal="true"
      aria-label="New thread"
      {...stylex.props(styles.card)}
      onCancel={(e) => {
        e.preventDefault();
        if (!form.creatingThread) onClose();
      }}
    >
      <div {...stylex.props(styles.body)}>
        <div {...stylex.props(styles.header)}>
          <span>New thread</span>
          <IconButton
            aria-label="Close"
            disabled={form.creatingThread}
            onClick={onClose}
            xstyle={styles.close}
          >
            <V2Icon name="x" size={14} />
          </IconButton>
        </div>
        <textarea
          aria-label="Task"
          rows={4}
          value={form.newPrompt}
          readOnly={form.creatingThread}
          onChange={(e) => form.setNewPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (!e.nativeEvent.isComposing && (e.metaKey || e.ctrlKey) && e.key === "Enter") {
              e.preventDefault();
              void form.handleCreateThread();
            }
          }}
          placeholder="Describe the task for the agent…"
          {...stylex.props(styles.prompt)}
        />
        {form.error && (
          <div role="alert" {...stylex.props(styles.error)}>
            {form.error}
          </div>
        )}
        <div {...stylex.props(styles.actions)}>
          <label {...stylex.props(styles.picker)}>
            <V2Icon name="repo" size={14} />
            <select
              aria-label="Repository"
              value={form.effectiveRepoId}
              disabled={form.creatingThread}
              onChange={(e) => form.setNewRepoId(e.target.value)}
              {...stylex.props(styles.select)}
            >
              {!form.effectiveRepoId && (
                <option value="">
                  {form.repos.length ? "Choose repository" : "No repositories"}
                </option>
              )}
              {form.repos.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.name}
                </option>
              ))}
            </select>
          </label>
          <label {...stylex.props(styles.picker)}>
            <V2Icon name="sparkle" size={14} />
            <select
              aria-label="Agent"
              value={form.effectivePreset}
              disabled={form.creatingThread}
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
          </label>
          <label {...stylex.props(styles.picker)}>
            <V2Icon name="branch" size={14} />
            <select
              aria-label="Where to work"
              value={form.newWorktree ? "new" : "local"}
              disabled={form.creatingThread}
              onChange={(e) => form.setNewWorktree(e.target.value === "new")}
              {...stylex.props(styles.select)}
            >
              <option value="new">New worktree</option>
              <option value="local">Local checkout</option>
            </select>
          </label>
          <Button
            variant="primary"
            pill
            xstyle={styles.start}
            disabled={!form.effectiveRepoId || !form.newPrompt.trim() || form.creatingThread}
            onClick={() => void form.handleCreateThread()}
          >
            {form.creatingThread ? "Starting…" : "Start thread"}
          </Button>
        </div>
      </div>
    </dialog>
  );
}

const styles = stylex.create({
  card: {
    position: "fixed",
    inset: 0,
    marginInline: "auto",
    marginTop: "min(15dvh, 120px)",
    marginBottom: "auto",
    width: "min(620px, 94vw)",
    maxWidth: "none",
    maxHeight: "82dvh",
    padding: 0,
    borderWidth: 0,
    borderRadius: 18,
    backgroundColor: tokens.canvas,
    color: tokens.text,
    boxShadow: tokens.shadowPop,
    overflow: "auto",
    "::backdrop": { backgroundColor: "rgb(0 0 0 / 0.32)" },
  },
  body: { padding: 10 },
  header: {
    display: "flex",
    alignItems: "center",
    justifyContent: "space-between",
    paddingLeft: 10,
    fontSize: 13,
    fontWeight: 550,
  },
  close: { width: 34, height: 34 },
  prompt: {
    display: "block",
    width: "100%",
    boxSizing: "border-box",
    padding: 10,
    resize: "none",
    borderWidth: 0,
    color: tokens.text,
    fontFamily: "inherit",
    fontSize: { default: 15, "@media (pointer: coarse)": 16 },
    lineHeight: 1.5,
    outline: "none",
    borderRadius: 10,
    backgroundColor: { default: "transparent", ":focus-visible": tokens.fill },
    maxHeight: "40dvh",
    "::placeholder": { color: tokens.faint },
  },
  actions: {
    display: "flex",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 4,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopStyle: "solid",
    borderTopColor: tokens.line,
  },
  picker: {
    display: "flex",
    alignItems: "center",
    gap: 4,
    paddingInline: 8,
    minWidth: 0,
    maxWidth: "100%",
    height: { default: 34, "@media (pointer: coarse)": 42 },
    borderRadius: 10,
    color: tokens.muted,
    backgroundColor: {
      default: "transparent",
      ":hover": tokens.hover,
      ":focus-within": tokens.fillStrong,
    },
  },
  select: {
    minWidth: 0,
    maxWidth: "min(210px, 68vw)",
    fieldSizing: "content",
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
    height: { default: 34, "@media (pointer: coarse)": 42 },
    paddingInline: 15,
  },
  error: { color: tokens.red, padding: 10, fontSize: 13, overflowWrap: "anywhere" },
});
