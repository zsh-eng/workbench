import { useCallback, useMemo, useState, type Dispatch, type SetStateAction } from "react";
import type { MainMode, VaultNote } from "@/v2/app/types";
import { useRefresh } from "@/v2/app/use-refresh";
import {
  noteLinkFollowed,
  noteLoaded,
  noteRequested,
  type NoteRef,
} from "@/v2/behaviors/main-mode";
import type { TriggerOption } from "@/v2/behaviors/token-input";
import { collectVaultNotes } from "@/v2/behaviors/vault-notes";
import { readBrowserToken } from "@/web/data/auth";
import { createBrowseApi, type Vault } from "@/web/data/browse";
import { browserFetch } from "@/web/data/live";

/** Vaults and notes change in Obsidian, not often: one read each ten seconds at most. */
const VAULTS_PAUSE = 10_000;

/**
 * The registered Obsidian vaults and their Markdown files, for the Notes
 * panel, the ⌘K Obsidian Notes plugin, and the composer's note options. They
 * are read at the start, and again when the Notes panel shows (`notesShown`)
 * or the window gets focus. `onMainMode` is the setter of what the main column
 * shows: a note's text takes it only while the column still waits for that note.
 */
export function useVaultNotes(onMainMode: Dispatch<SetStateAction<MainMode>>, notesShown: boolean) {
  const browseApi = useMemo(() => createBrowseApi(browserFetch, readBrowserToken()), []);
  const [vaults, setVaults] = useState<readonly Vault[]>([]);
  const [vaultNotes, setVaultNotes] = useState<readonly VaultNote[]>([]);

  useRefresh("vaults", notesShown ? 1 : 0, VAULTS_PAUSE, (_scope, signal) => {
    void (async () => {
      // No answer for the vaults: keep what the window has.
      const list = await browseApi.vaults(signal).catch(() => null);
      if (!list || signal.aborted) return;
      setVaults((previous) =>
        JSON.stringify(previous) === JSON.stringify(list) ? previous : list,
      );
      // Each vault answers for itself: one that fails does not stop the others.
      const listings = await Promise.all(
        list.map(async (vault) => ({
          vault,
          files: await browseApi.vaultFiles(vault.id, signal).catch(() => null),
        })),
      );
      if (!signal.aborted) setVaultNotes((previous) => collectVaultNotes(previous, listings));
    })();
  });

  const readNote = useCallback(
    async (note: NoteRef) => {
      let text: string;
      try {
        text = (await browseApi.readVault(note.vaultId, note.path)).text ?? "(Empty note)";
      } catch {
        text = "Could not read note.";
      }
      onMainMode((mode) => noteLoaded(mode, note, text));
    },
    [browseApi, onMainMode],
  );

  const openVaultNote = useCallback(
    async (vaultId: string, vaultName: string, path: string) => {
      const note = { vaultId, vaultName, path };
      onMainMode(noteRequested(note));
      await readNote(note);
    },
    [onMainMode, readNote],
  );

  /** Opens the note that a wiki link in the note `from` leads to. */
  const followNoteLink = useCallback(
    async (from: NoteRef, href: string) => {
      const target = await browseApi
        .followVaultLink(from.vaultId, from.path, { href, syntax: "wiki" })
        .catch(() => null);
      if (!target?.path) return;
      const to = { vaultId: from.vaultId, vaultName: from.vaultName, path: target.path };
      // The vault took time to answer: the link opens only if its note still shows.
      onMainMode((mode) => noteLinkFollowed(mode, from, to));
      await readNote(to);
    },
    [browseApi, onMainMode, readNote],
  );

  // Trigger options for TokenInput (Obsidian notes).
  const noteTriggerOptions = useMemo<TriggerOption[]>(
    () =>
      vaultNotes.slice(0, 20).map((note) => ({
        id: `note:${note.vaultId}:${note.path}`,
        kind: "file",
        label: note.title,
        value: note.path,
        meta: note.path,
      })),
    [vaultNotes],
  );

  return { vaults, vaultNotes, openVaultNote, followNoteLink, noteTriggerOptions };
}
