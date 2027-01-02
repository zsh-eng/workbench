import { safeHttpUrl } from "@/v2/app/daemon-adapter";
import { ReadingPosition } from "@/web/data/reading-position";
import { isMarkdownPath } from "@/shared/local-file";
import type { Thread } from "@/shared/threads";
import type { ReadingFile } from "@/v2/app/use-file-window";
import type { ReviewAs, RightPanel } from "@/v2/app/types";
import { sourceKey } from "@/web/data/file-workspace";
import type { NoteRef } from "@/v2/behaviors/main-mode";

export type Destination =
  | { kind: "changes" | "notes" }
  | { kind: "review"; reviewId?: string; pull?: string }
  | { kind: "file"; file: ReadingFile }
  | { kind: "note"; note: NoteRef };

export interface Tab {
  id: string;
  target: Destination;
  title: string;
  description: string;
  view: ReviewAs;
  revision: number;
  // Mutable view coordinates belong to this open tab. They never trigger a window render.
  place: ReadingPosition;
}

export interface Workspace {
  tabs: readonly Tab[];
  selected: string;
  desktop: boolean;
  compact: boolean;
}
export const emptyWorkspace: Workspace = { tabs: [], selected: "", desktop: false, compact: false };

export function reviewTarget(thread: Thread, id?: string, pull?: string): Destination {
  const review = id
    ? thread.reviews.find((r) => r.id === id)
    : pull
      ? thread.reviews.find((r) => safeHttpUrl(r.pullRequest?.url) === pull)
      : thread.reviews[0];
  return {
    kind: "review",
    reviewId: review?.id ?? id,
    pull,
  };
}

export function documentTarget(file: ReadingFile): Destination {
  if (file.source.kind === "vault" && isMarkdownPath(file.path) && !file.line)
    return {
      kind: "note",
      note: { vaultId: file.source.id, vaultName: file.label, path: file.path },
    };
  return { kind: "file", file };
}

export function tabFor(thread: Thread, target: Destination): Tab {
  let id: string = target.kind;
  let title: string;
  let description = "";
  switch (target.kind) {
    case "changes":
      title = "Changes";
      break;
    case "notes":
      title = "Notes";
      break;
    case "review": {
      const r = thread.reviews.find((r) => r.id === target.reviewId);
      if (target.pull) {
        id = "pull:" + target.pull;
        title = "PR #" + (r?.pullRequest?.number ?? target.pull.match(/\/pull\/(\d+)/)?.[1] ?? "");
        if (title === "PR #") title = "Pull request";
        description = r?.pullRequest?.title ?? target.pull;
      } else {
        id = "review:" + (target.reviewId ?? "");
        title = r?.title || "Review";
        description = "Review · " + title;
      }
      break;
    }
    case "file":
    case "note": {
      const { path, label, source } =
        target.kind === "file"
          ? target.file
          : {
              path: target.note.path,
              label: target.note.vaultName,
              source: { kind: "vault" as const, id: target.note.vaultId },
            };
      id = JSON.stringify([sourceKey(source), path]);
      title = path.split("/").at(-1) || path;
      description = [label, source.kind === "commit" ? source.oid.slice(0, 8) : "", path]
        .filter(Boolean)
        .join(" · ");
      break;
    }
  }
  return {
    id,
    title,
    description: description || title,
    target,
    view: "file",
    revision: 0,
    place: new ReadingPosition(),
  };
}

export function openTab(state: Workspace, tab: Tab): Workspace {
  const existing = state.tabs.find((t) => t.id === tab.id);
  const jump =
    tab.target.kind === "file" && (tab.target.file.line !== undefined || tab.target.file.edit);
  const newer =
    tab.target.kind === "review" &&
    existing?.target.kind === "review" &&
    existing.target.reviewId !== tab.target.reviewId;
  const tabs = existing
    ? state.tabs.map((t) =>
        t === existing && (jump || newer) ? { ...tab, revision: t.revision + 1 } : t,
      )
    : [...state.tabs, tab];
  return { ...state, tabs, selected: tab.id };
}

export function closeTab(state: Workspace, id: string): Workspace {
  const index = state.tabs.findIndex((t) => t.id === id);
  if (index < 0) return state;
  const tabs = state.tabs.filter((t) => t.id !== id);
  if (!tabs.length) return emptyWorkspace;
  return {
    ...state,
    tabs,
    selected: state.selected === id ? tabs[Math.min(index, tabs.length - 1)]!.id : state.selected,
  };
}

export function panelTarget(thread: Thread, kind: RightPanel): Destination {
  return kind === "review" ? reviewTarget(thread) : { kind };
}
