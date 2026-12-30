import type { BrowseSource } from "@/shared/browse";
import { useEffect, useRef, useState } from "react";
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
export interface ReadingFile {
  path: string;
  line?: number;
  source: TabSource;
  label: string;
}

/** Reading a file covers exactly the page that opened it. Neither a file
 * nor a late read can follow the reader into a different thread. */
export function useFileWindow(mode: MainMode, thread: string | null) {
  const [request, setPicker] = useState<
    | (PickerSession & {
        mode: MainMode;
        thread: string | null;
      })
    | null
  >(null);
  if (request && (request.mode !== mode || request.thread !== thread)) setPicker(null);
  const [reading, setReading] = useState<{
    file: ReadingFile;
    mode: MainMode;
    thread: string | null;
  } | null>(null);
  const trigger = useRef<HTMLElement | null>(null);
  if (reading && (reading.mode !== mode || reading.thread !== thread)) setReading(null);
  function find(next: Picker, resume = false) {
    if (!reading)
      trigger.current =
        document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const current = reading?.file;
    const picker =
      current && current.source.kind !== "vault"
        ? { ...next, source: current.source, label: current.label }
        : next;
    // FilePicker keeps the query, selection and scroll by source. Re-read
    // the checkout each time, including when resuming a search.
    setPicker({
      picker,
      mode,
      thread,
      open: true,
      resume: resume && (Boolean(current) || request?.picker.source?.repo === picker.source?.repo),
      revision: (request?.revision ?? 0) + 1,
    });
  }
  function close() {
    setReading(null);
    const before = trigger.current;
    // The covered editor becomes visible again in this commit.
    requestAnimationFrame(() => {
      if (before?.isConnected && document.activeElement === document.body)
        before.focus({ preventScroll: true });
    });
  }
  return {
    picker: request,
    find,
    file: reading?.file,
    close,
    open: (file: ReadingFile) => setReading({ file, mode, thread }),
    cancel: () => setPicker((last) => last && { ...last, open: false }),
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
