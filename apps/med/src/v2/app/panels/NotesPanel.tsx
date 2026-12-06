import * as stylex from "@stylexjs/stylex";
import type { VaultNote } from "@/v2/app/types";
import { Button } from "@/v2/primitives/controls";
import { tokens } from "@/v2/theme/tokens.stylex";

interface NotesPanelProps {
  vaultNotes: readonly VaultNote[];
  onOpenVaultNote: (vaultId: string, vaultName: string, path: string) => Promise<void>;
}

/**
 * The Notes panel: the first 80 notes of the registered Obsidian vaults.
 * `ThreadWorkspace` owns the box that it scrolls in.
 */
export function NotesPanel({ vaultNotes, onOpenVaultNote }: NotesPanelProps) {
  return (
    <>
      <div {...stylex.props(styles.heading)}>Obsidian Notes ({vaultNotes.length})</div>
      {vaultNotes.length === 0 ? (
        <div {...stylex.props(styles.empty)}>No Obsidian vaults configured in Med.</div>
      ) : (
        vaultNotes.slice(0, 80).map((note) => (
          <Button
            key={`${note.vaultId}:${note.path}`}
            variant="ghost"
            xstyle={styles.note}
            onClick={() => void onOpenVaultNote(note.vaultId, note.vaultName, note.path)}
          >
            <span {...stylex.props(styles.noteTitle)}>{note.title}</span>
            <span {...stylex.props(styles.notePath)}>{note.path}</span>
          </Button>
        ))
      )}
    </>
  );
}

const styles = stylex.create({
  heading: {
    fontSize: 12,
    fontWeight: 560,
    color: tokens.muted,
    paddingTop: 2,
    paddingInline: 6,
    paddingBottom: 6,
  },
  empty: {
    paddingBlock: 8,
    paddingInline: 6,
    fontSize: 12.5,
    color: tokens.muted,
  },
  note: {
    height: "auto",
    paddingBlock: 7,
    paddingInline: 8,
    justifyContent: "flex-start",
    flexDirection: "column",
    alignItems: "flex-start",
    gap: 2,
  },
  noteTitle: { fontSize: 13, color: tokens.text },
  notePath: { fontSize: 11.5, color: tokens.faint },
});
