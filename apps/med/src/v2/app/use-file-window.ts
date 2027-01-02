import type { BrowseSource } from "@/shared/browse";
import { useCallback, useEffect, useRef, useState } from "react";
import type { RegisteredRepository } from "@/shared/protocol";
import type { MainMode } from "@/v2/app/types";
import type { TabSource } from "@/web/data/file-workspace";
import { createApi, repositoriesSchema } from "@/web/data/api";
import { readBrowserToken } from "@/web/data/auth";
import { browserFetch } from "@/web/data/live";

export interface PickerSession {
  picker: Picker;
  open: boolean;
  resume: boolean;
  revision: number;
}
export interface Picker {
  mode: "files" | "content";
  source?: BrowseSource;
  label?: string;
}
export interface SymbolScope {
  source: BrowseSource;
  label: string;
  open: boolean;
}
export interface ReadingFile {
  edit?: boolean;
  path: string;
  line?: number;
  endLine?: number;
  source: TabSource;
  label: string;
}

export function fileAtAddress(params: URLSearchParams): ReadingFile | undefined {
  const repo = params.get("repo"),
    path = params.get("path");
  if (!repo || !path) return;
  const line = Number(params.get("line"));
  return {
    path,
    edit: params.get("edit") === "1",
    source: { kind: "worktree", repo },
    label: repo.split("/").at(-1) ?? "Working files",
    line: Number.isSafeInteger(line) && line > 0 ? line : undefined,
  };
}

/** Reading a file covers exactly the page that opened it. Neither a file
 * nor a late read can follow the reader into a different thread. */
export function useFileWindow(mode: MainMode, thread: string | null, tab?: ReadingFile) {
  const [owner, setOwner] = useState({ mode, thread });
  const [request, setPicker] = useState<PickerSession | null>(null);
  const [symbols, setSymbols] = useState<SymbolScope | null>(null);
  const [reading, setReading] = useState<(ReadingFile & { revision: number }) | undefined>(() => {
    if (location.pathname !== "/file") return;
    const file = fileAtAddress(new URLSearchParams(location.search));
    if (file) return { ...file, revision: 1 };
  });
  const trigger = useRef<HTMLElement | null>(null);
  if (owner.mode !== mode || owner.thread !== thread) {
    setOwner({ mode, thread });
    setPicker(null);
    setSymbols(null);
    if (owner.thread || owner.mode !== mode || location.pathname !== "/file") setReading(undefined);
  }
  function find(
    next: Picker | { mode: "symbols"; source?: BrowseSource; label?: string },
    resume = false,
  ) {
    if (!reading)
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const context = reading ?? tab;
    const current = context && context.source.kind !== "vault" ? context : undefined;
    const source = current?.source ?? next.source;
    const label = current?.label ?? next.label;
    if (source?.kind === "vault") return;
    if (next.mode === "symbols") {
      if (source) setSymbols({ source, label: label ?? "Sources", open: true });
      return;
    }
    const picker = { mode: next.mode, source, label };
    // FilePicker keeps the query, selection and scroll by source. Re-read
    // the checkout each time, including when resuming a search.
    setPicker({
      picker,
      open: true,
      resume: resume && (Boolean(current) || request?.picker.source?.repo === picker.source?.repo),
      revision: (request?.revision ?? 0) + 1,
    });
  }
  const open = useCallback((file: ReadingFile, origin?: HTMLElement) => {
    if (origin) trigger.current = origin;
    // Re-read even an identical path. Its contents may have changed.
    setReading((previous) => ({ ...file, revision: (previous?.revision ?? 0) + 1 }));
  }, []);
  function close() {
    if (location.pathname === "/file") history.replaceState(history.state, "", "/");
    setReading(undefined);
    restore();
  }
  function restore() {
    const before = trigger.current;
    // The covered editor becomes visible again in this commit.
    requestAnimationFrame(() => {
      if (!before || document.activeElement !== document.body) return;
      if (before.isConnected && before.checkVisibility()) before.focus({ preventScroll: true });
      else if (before.dataset.slot === "thread-file") {
        // A stream update can replace the cited passage while it is covered.
        const conversation = document.querySelector<HTMLElement>(
          '[data-slot="thread-scroll-viewport"]',
        );
        if (conversation?.checkVisibility()) conversation.focus({ preventScroll: true });
      }
    });
  }
  return {
    picker: request,
    find,
    file: reading,
    symbols,
    close,
    remember: (origin: HTMLElement) => {
      trigger.current = origin;
    },
    restore,
    open,
    cancel: () => {
      if (symbols?.open) setSymbols({ ...symbols, open: false });
      if (request?.open) setPicker({ ...request, open: false });
    },
  };
}

/** Request worktrees only while the picker is open. The thread's own
 * checkout can already list its files while other repositories arrive. */
export function useFileRepositories(open: boolean) {
  const [repos, setRepos] = useState<RegisteredRepository[]>();
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    void createApi(browserFetch, readBrowserToken())
      .json("/api/repositories", repositoriesSchema, { signal: controller.signal })
      .then(({ repositories }) => {
        if (!controller.signal.aborted) setRepos(repositories);
      })
      .catch(() => {
        if (!controller.signal.aborted) setRepos([]);
      });
    return () => controller.abort();
  }, [open]);
  return repos;
}
