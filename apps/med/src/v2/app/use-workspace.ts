import { useState } from "react";
import type { Thread } from "@/shared/threads";
import {
  emptyWorkspace,
  openTab,
  closeTab,
  tabFor,
  type Workspace,
  type Destination,
} from "@/v2/app/workspace-tabs";
import type { ReviewAs } from "@/v2/app/types";

// Only tab identities and view choices survive changing threads. A background
// thread doesn't keep a second live stream, editor or checkout watcher.
export function useWorkspace(thread: Thread | undefined, compact: boolean) {
  const [windows, setWindows] = useState(() => new Map<string, Workspace>());
  const key = compact ? "compact" : "desktop";
  const workspace = (thread && windows.get(thread.id)) || emptyWorkspace;
  const active = workspace.tabs.find((tab) => tab.id === workspace.selected);
  function change(fn: (current: Workspace) => Workspace, owner = thread) {
    if (!owner) return;
    setWindows((before) => {
      const next = new Map(before);
      const value = fn(before.get(owner.id) ?? emptyWorkspace);
      if (value.tabs.length) next.set(owner.id, value);
      else next.delete(owner.id);
      return next;
    });
  }
  function visible(w: Workspace, value: boolean) {
    const kind = w.tabs.find((t) => t.id === w.selected)?.target.kind;
    // A document stays on screen across a resize, even on a phone.
    if (kind === "note" || kind === "file") return { ...w, desktop: value, compact: value };
    return { ...w, [key]: value };
  }
  function open(target: Destination, owner = thread) {
    if (!owner) return;
    const tab = tabFor(owner, target);
    change((w) => visible(openTab(w, tab), true), owner);
  }
  function show(value: boolean) {
    if (!active && value) open({ kind: "changes" });
    else change((w) => visible(w, value));
  }
  function select(id: string) {
    change((w) => (w.tabs.some((t) => t.id === id) ? visible({ ...w, selected: id }, true) : w));
  }
  function close(id: string) {
    change((w) => closeTab(w, id));
  }
  function setView(view: ReviewAs) {
    change((w) => ({ ...w, tabs: w.tabs.map((t) => (t.id === active?.id ? { ...t, view } : t)) }));
  }
  return {
    active,
    tabs: workspace.tabs,
    visible: workspace[key],
    open,
    show,
    select,
    close,
    setView,
  };
}
export type WorkspaceController = ReturnType<typeof useWorkspace>;
