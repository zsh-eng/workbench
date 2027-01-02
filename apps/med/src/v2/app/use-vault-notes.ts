import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type Dispatch,
  type SetStateAction,
} from "react";
import type { MainMode, VaultNote } from "@/v2/app/types";
import { useRefresh } from "@/v2/app/use-refresh";
import { noteLinkFollowed, noteRequested, type NoteRef } from "@/v2/behaviors/main-mode";
import type { TriggerOption } from "@/v2/behaviors/token-input";
import { collectVaultNotes } from "@/v2/behaviors/vault-notes";
import { readBrowserToken } from "@/web/data/auth";
import { createBrowseApi, type Vault } from "@/web/data/browse";
import { browserFetch } from "@/web/data/live";
import { SOURCES_CHANGED } from "@/web/data/setup";

/** Vaults and notes change in Obsidian, not often: one read each ten seconds at most. */
const VAULTS_PAUSE = 10_000;

/**
 * The registered Obsidian vaults and their Markdown files, for the Notes
 * panel, the ⌘K Obsidian Notes plugin, and the composer's note options. They
 * are read at the start, and again when the Notes panel shows (`notesShown`)
 * or the window gets focus. `onMainMode` switches which note is open;
 * `useNoteFile` reads, polls, and writes the open note's text.
 */
export function useVaultNotes(onMainMode: Dispatch<SetStateAction<MainMode>>, notesShown: boolean) {
  const browseApi = useMemo(() => createBrowseApi(browserFetch, readBrowserToken()), []);
  const [vaults, setVaults] = useState<readonly Vault[]>([]);
  const [vaultNotes, setVaultNotes] = useState<readonly VaultNote[]>([]);
  const [sourcesTick, setSourcesTick] = useState(0);
  // Outside system: window event dispatched when Sources adds or removes a vault.
  useEffect(() => {
    const onChanged = () => setSourcesTick((tick) => tick + 1);
    window.addEventListener(SOURCES_CHANGED, onChanged);
    return () => window.removeEventListener(SOURCES_CHANGED, onChanged);
  }, []);

  useRefresh(
    `vaults:${sourcesTick}`,
    notesShown ? 1 : 0,
    VAULTS_PAUSE,
    (_scope, signal, accept) => {
      void (async () => {
        // No answer for the vaults: keep what the window has.
        const list = await browseApi.vaults(signal).catch(() => null);
        if (!list || signal.aborted) return;
        // Each vault answers for itself: one that fails does not stop the others.
        const listings = await Promise.all(
          list.map(async (vault) => ({
            vault,
            files: await browseApi.vaultFiles(vault.id, signal).catch(() => null),
          })),
        );
        // Publish one consistent snapshot, even when a later list arrives
        // while the current file requests are still running.
        if (!accept()) return;
        setVaults((previous) =>
          JSON.stringify(previous) === JSON.stringify(list) ? previous : list,
        );
        setVaultNotes((previous) => collectVaultNotes(previous, listings));
      })();
    },
  );

  const openVaultNote = useCallback(
    async (vaultId: string, vaultName: string, path: string) => {
      onMainMode(noteRequested({ vaultId, vaultName, path }));
    },
    [onMainMode],
  );

  /** Opens the note that a wiki link in the note `from` leads to. */
  const followNoteLink = useCallback(
    async (from: NoteRef, href: string, syntax: "wiki" | "markdown" = "wiki") => {
      const target = await browseApi
        .followVaultLink(from.vaultId, from.path, { href, syntax })
        .catch(() => null);
      if (!target?.path) return;
      const to = { vaultId: from.vaultId, vaultName: from.vaultName, path: target.path };
      // The vault took time to answer: the link opens only if its note still shows.
      onMainMode((mode) => noteLinkFollowed(mode, from, to));
    },
    [browseApi, onMainMode],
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

  return {
    vaults,
    vaultNotes,
    openVaultNote,
    followNoteLink,
    noteTriggerOptions,
    resolveLink: browseApi.followVaultLink,
  };
}
