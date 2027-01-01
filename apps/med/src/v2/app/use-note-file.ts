import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { LocalRead, FileWrite } from "@/shared/local-file";
import type { DocumentEdit } from "@/v2/behaviors/document-edit";
import type { NoteRef } from "@/v2/behaviors/main-mode";
import { HttpError } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { createBrowseApi } from "@/web/data/browse";
import { browserFetch } from "@/web/data/live";

/** How often the window checks whether an agent or Obsidian edited the open note on disk. */
const ASK_EVERY = 3000;
/** How many times a comment edit is replayed on a newer note text before giving up. */
const TRIES = 4;
/** Backoff before retrying a write when the host is restarting. */
const WAITS = [400, 1200, 3000];

const keyOf = (note: NoteRef) => `${note.vaultId}\0${note.path}`;

interface Shown {
  key: string;
  /** The note as the host last read or wrote it. */
  file?: LocalRead;
  /** The text with the reader's edits that the host has not saved yet. */
  ahead?: string;
  /** Why the note has no text to show. */
  failure?: string;
}

function readFailure(file: LocalRead): string | undefined {
  if (file.kind === "text") return undefined;
  return file.reason ?? `Cannot show this ${file.kind} note.`;
}

/**
 * An Obsidian vault note on disk, kept in sync with external edits (Obsidian
 * or an agent) while the note is open, and written back through
 * `POST /api/local-files/write` with optimistic concurrency when the reader
 * adds, replies to, or resolves a footnote comment in `DocumentView`.
 *
 * Edits go one at a time. When the note changed on disk first (409) or the
 * host restarted (`file-not-open`), the hook re-reads the note and replays the
 * edit (`DocumentEdit`) on the fresh text so both writers' changes stay.
 */
export function useNoteFile(note: NoteRef, onNotice: (message: string | null) => void) {
  const browseApi = useMemo(() => createBrowseApi(browserFetch, readBrowserToken()), []);
  const noteKey = keyOf(note);
  const { vaultId, path } = note;

  const [shown, setShown] = useState<Shown | null>(null);
  // Authoritative note on the host for sequential writes without waiting for render.
  const host = useRef<{ key: string; file: LocalRead } | null>(null);
  const writes = useRef<Promise<void>>(Promise.resolve());
  const waiting = useRef(0);
  const written = useRef(0);

  const current = shown && shown.key === noteKey ? shown : null;
  const file = current?.file;

  // Sync the open note with the vault on disk: read at once, then poll gently
  // while visible and on return to the window.
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let asking = false;

    const ask = async () => {
      if (asking || waiting.current > 0 || document.hidden) return;
      asking = true;
      const at = written.current;
      const had = host.current?.key === noteKey ? host.current.file : undefined;
      try {
        const answer = await browseApi.readVault(vaultId, path, signal);
        if (signal.aborted || at !== written.current || waiting.current > 0) return;
        const problem = readFailure(answer);
        if (problem) {
          host.current = null;
          setShown({ key: noteKey, failure: problem });
          return;
        }
        if (had && had.identity === answer.identity && had.text === answer.text) {
          setShown((previous) =>
            previous?.key === noteKey && previous.file ? previous : { key: noteKey, file: had },
          );
          return;
        }
        host.current = { key: noteKey, file: answer };
        setShown({ key: noteKey, file: answer });
      } catch (error) {
        if (signal.aborted) return;
        // Keep a note that already loaded if a background poll transiently fails.
        if (host.current?.key === noteKey) return;
        setShown({
          key: noteKey,
          failure: error instanceof Error ? error.message : "Could not read note.",
        });
      } finally {
        asking = false;
      }
    };

    void ask();
    const timer = window.setInterval(() => void ask(), ASK_EVERY);
    const onVisible = () => void ask();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [browseApi, noteKey, vaultId, path]);

  const change = useCallback(
    (next: string, again: DocumentEdit, base: string) => {
      if (host.current?.key !== noteKey) return;
      setShown((previous) =>
        previous?.key === noteKey && previous.file ? { ...previous, ahead: next } : previous,
      );
      waiting.current++;

      const send = async (): Promise<string | undefined> => {
        try {
          let waits = 0;
          for (let tries = 0; ;) {
            const before = host.current;
            if (before?.key !== noteKey) return undefined;
            const currentText = before.file.text ?? "";
            const text = currentText === base ? next : again(currentText);
            if (text === undefined) return "The note changed under your comment. It was not saved.";
            try {
              const saved = await browseApi.writeVault(before.file, text);
              if (host.current?.key === noteKey) host.current = { key: noteKey, file: saved };
              return undefined;
            } catch (error) {
              const conflict =
                error instanceof HttpError &&
                (error.status === 409 || (error.status === 403 && error.code === "file-not-open"));
              const away = !(error instanceof HttpError) || error.status >= 500;
              if (!conflict && away && waits < WAITS.length) {
                await new Promise((done) => setTimeout(done, WAITS[waits++]));
                continue;
              }
              if (!conflict || tries++ >= TRIES) throw error;
              // Re-read the note (also re-registers it in localFiles.opened after a restart).
              const fresh = await browseApi.readVault(vaultId, path);
              const problem = readFailure(fresh);
              if (problem) return problem;
              if (host.current?.key === noteKey) host.current = { key: noteKey, file: fresh };
            }
          }
        } catch (error) {
          return error instanceof Error ? error.message : "Could not save the note.";
        }
      };

      const write = async () => {
        const failure = await send();
        written.current++;
        waiting.current--;
        const now = host.current;
        if (waiting.current === 0 && now?.key === noteKey) {
          setShown((previous) =>
            previous?.key === noteKey ? { key: noteKey, file: now.file } : previous,
          );
        }
        if (failure) onNotice(failure);
      };
      writes.current = writes.current.then(write, write);
    },
    [browseApi, noteKey, vaultId, path, onNotice],
  );

  const save: FileWrite = async (before, text) => {
    waiting.current++;
    try {
      const result = await browseApi.writeVault(before as LocalRead, text);
      if (host.current?.key === noteKey) {
        host.current = { key: noteKey, file: result };
        setShown({ key: noteKey, file: result });
      }
      return result;
    } finally {
      written.current++;
      waiting.current--;
    }
  };

  return {
    file,
    save,
    saving: current?.ahead !== undefined,
    loading: !current,
    failure: current?.failure,
    text: current?.ahead ?? file?.text,
    /** Absolute path of the note on disk, so relative vault images resolve. */
    vaultDocument: file?.path,
    change,
  };
}
