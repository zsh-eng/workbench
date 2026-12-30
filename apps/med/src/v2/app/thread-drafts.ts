import { agentChoicesSchema } from "@/shared/owned-session";
import { threadTitle } from "@/shared/threads";
import { z } from "zod";
import type { DraftPage } from "@/v2/behaviors/main-mode";

// One key per local page. Two windows writing different tasks never replace
// one another's drafts. No prompt, repository name or path goes in the URL.
const prefix = "med:v2:thread-draft:";
const fields = z.object({
  prompt: z.string(),
  images: z.array(z.string().uuid()).max(10).optional(),
  repositoryId: z.string(),
  preset: z.string(),
  choices: z.record(z.string(), agentChoicesSchema.pick({ model: true, effort: true })).optional(),
  worktree: z.boolean(),
  updatedAt: z.number(),
});

export type DraftFields = z.infer<typeof fields>;
export type ThreadDraft = DraftFields & { page: DraftPage; saved: boolean; persisted?: string };

export function draftTitle(draft: ThreadDraft) {
  return draft.prompt.trim() ? threadTitle(draft.prompt.trimStart().slice(0, 128)) : "Image draft";
}

export function emptyDraft(): ThreadDraft {
  return {
    page: `new/${crypto.randomUUID()}`,
    prompt: "",
    repositoryId: "",
    preset: "",
    worktree: true,
    updatedAt: 0,
    saved: false,
  };
}

export function draftPageOfKey(key: string | null): DraftPage | undefined {
  if (!key?.startsWith(prefix)) return;
  const page = key.slice(prefix.length);
  if (/^new\/[a-zA-Z0-9_-]+$/.test(page)) return page as DraftPage;
}

export function readDraft(page: DraftPage): ThreadDraft | undefined {
  try {
    const persisted = localStorage.getItem(prefix + page);
    if (!persisted) return;
    const draft = fields.parse(JSON.parse(persisted));
    if (draft.prompt.trim() || draft.images?.length)
      return { ...draft, page, saved: true, persisted };
  } catch {
    // One bad entry must not hide the others.
  }
}

export function readDrafts(): ThreadDraft[] {
  const drafts: ThreadDraft[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const page = draftPageOfKey(localStorage.key(i));
      const draft = page && readDraft(page);
      if (draft) drafts.push(draft);
    }
  } catch {
    // Storage may be disabled. Drafts still live in the window.
  }
  return drafts.sort((a, b) => b.updatedAt - a.updatedAt);
}

/** Each window has its own working copy, even with storage disabled.
 * Editing a prompt only wakes the editor and the Drafts rows. The window
 * listens to membership for navigation, never to individual keystrokes. */
export function createThreadDrafts() {
  let entries = readDrafts();
  let pages = entries.map((row) => row.page);
  const find = (page: DraftPage) => entries.find((row) => row.page === page);
  const listeners = new Set<() => void>();
  function replace(page: DraftPage, incoming?: ThreadDraft) {
    const exists = pages.includes(page);
    if (!exists && !incoming) return;
    entries = entries.filter((row) => row.page !== page);
    if (incoming) entries.unshift(incoming);
    if (exists !== !!incoming) pages = entries.map((row) => row.page);
    if (!incoming) carets.delete(page);
    for (const notify of listeners) notify();
  }
  const carets = new Map<DraftPage, { start: number; end: number; top: number }>();
  return {
    carets,
    all: () => entries,
    pages: () => pages,
    find,
    subscribe: (fn: () => void) => {
      listeners.add(fn);
      return () => {
        listeners.delete(fn);
      };
    },
    refresh(key: string | null) {
      const page = draftPageOfKey(key);
      if (page && !entries.some((row) => row.page === page && !row.saved))
        replace(page, readDraft(page));
    },
    canStart(draft: ThreadDraft) {
      if (find(draft.page) !== draft) return false;
      if (!draft.saved) return true;
      try {
        if (localStorage.getItem(prefix + draft.page) === draft.persisted) return true;
      } catch {
        // Storage was disabled after the last edit. The task is still here.
        return true;
      }
      replace(draft.page, readDraft(draft.page));
      return false;
    },
    write(page: DraftPage, draft: DraftFields) {
      let persisted = find(page)?.persisted;
      try {
        // Storage events arrive asynchronously. If another window wrote
        // since the last one, preserve both tasks rather than clobber it.
        const previous = localStorage.getItem(prefix + page);
        if (previous !== null && previous !== persisted) {
          const other = readDraft(page);
          if (other) {
            replace(page, other);
            page = emptyDraft().page;
            persisted = undefined;
          }
        }
        const value = JSON.stringify(draft);
        localStorage.setItem(prefix + page, value);
        replace(page, { ...draft, page, saved: true, persisted: value });
      } catch {
        replace(page, { ...draft, page, saved: false, persisted });
      }
      return page;
    },
    remove(page: DraftPage): "removed" | "changed" | "failed" {
      const draft = find(page);
      if (!draft) return "removed";
      try {
        const stored = localStorage.getItem(prefix + page);
        if (stored !== null && stored !== draft.persisted) {
          const other = readDraft(page);
          if (other) {
            replace(page, other);
            return "changed";
          }
        }
        localStorage.removeItem(prefix + page);
      } catch {
        if (draft.persisted) return "failed";
      }
      replace(page);
      return "removed";
    },
  };
}

export type ThreadDrafts = ReturnType<typeof createThreadDrafts>;
