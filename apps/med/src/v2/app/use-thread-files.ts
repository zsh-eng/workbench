import { useLatest } from "@/v2/effects/use-latest";
import { useCallback, useMemo, useState } from "react";
import type { Thread } from "@/shared/threads";
import type { ReadingFile } from "@/v2/app/use-file-window";
import { fileTarget } from "@/v2/behaviors/file-target";
import type { ResolveFile } from "@/v2/primitives/markdown/ThreadFile";
import { createBrowseApi, useBrowseFiles } from "@/web/data/browse";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";
import { createFileIndex, parseBriefHref, parseCodeTarget, refTitle } from "@/web/data/file-refs";

/** A message never supplies a repository. Resolve only inside the active
 * thread's checkout, and only list its files once a reference is drawn. */
export function useThreadFiles(
  thread: Thread,
  shown: boolean,
  lastReply: string | undefined,
  open: (file: ReadingFile, button: HTMLElement) => void,
) {
  const openFile = useLatest(open);
  const target = fileTarget([], thread);
  const root = target?.path;
  const label = target?.label;
  const cwd = thread.session?.cwd;
  const [api] = useState(() => createBrowseApi(browserFetch, readBrowserToken()));
  const [requested, request] = useState<string>();
  const needed = !!root && requested === root;
  const load = useCallback(
    (node: HTMLElement | null) => {
      if (node) request(root);
    },
    [root],
  );
  const { entries, truncated, refreshing, loading } = useBrowseFiles(
    root ? { kind: "worktree", repo: root } : null,
    shown && needed,
    lastReply,
    { api },
  );
  // The same listing survives a refresh with unchanged entries. Building
  // an index for every reply in a large checkout would undo that saving.
  const index = useMemo(
    () => (root && entries.length ? createFileIndex(root, entries, !truncated) : null),
    [root, entries, truncated],
  );
  return useMemo<ResolveFile | null>(() => {
    if (!root) return null;
    return (value, inline) => {
      if (!value || value.startsWith("//")) return null;
      const ref = inline ? parseCodeTarget(value) : parseBriefHref(value);
      if (!ref) return null;
      if (!needed || loading) return { request: load };
      const match = index?.resolve(ref, cwd, { exactOnly: refreshing });
      if (!match) return null;
      return {
        title: refTitle(match),
        path: match.path,
        open: (button) =>
          openFile.current(
            { ...match, source: { kind: "worktree", repo: root }, label: label ?? root },
            button,
          ),
      };
    };
  }, [cwd, root, label, index, refreshing, needed, loading, load, openFile]);
}
