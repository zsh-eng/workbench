import * as stylex from "@stylexjs/stylex";
import { useRef } from "react";
import { useExpiringState } from "@/v2/effects/use-expiring-state";
import type { Thread } from "@/shared/threads";
import { linkedPullsOf } from "@/v2/app/daemon-adapter";
import { reviewTarget, type Destination, type Tab } from "@/v2/app/workspace-tabs";
import type { WorkspaceController } from "@/v2/app/use-workspace";
import type { VaultNote } from "@/v2/app/types";
import type { PaletteCommandItem } from "@/v2/behaviors/palette";
import type { CommandPalettePlugin } from "@/v2/primitives/CommandPalette";
import { IconButton } from "@/v2/primitives/controls";
import { tooltip } from "@/v2/primitives/Tooltip";
import { FileIcon, V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import { font, tokens, radius } from "@/v2/theme/tokens.stylex";

export type WorkspaceControls = Omit<WorkspaceController, "open"> & {
  open: (target: Destination, expand?: boolean) => void;
  newTab: () => void;
};

function icon(target: Destination): V2IconName {
  switch (target.kind) {
    case "review":
      return target.pull ? "pr" : "review";
    case "changes":
      return "changes";
    case "note":
      return "note";
    default:
      return "files";
  }
}

export function workspacePicker(
  thread: Thread,
  workspace: WorkspaceControls,
  find: () => void,
  notes: readonly VaultNote[],
): CommandPalettePlugin {
  return {
    id: "workspace",
    title: "New tab",
    placeholder: "Search tabs, reviews and notes…",
    noun: "tabs",
    items: () => {
      const items: PaletteCommandItem<V2IconName>[] = [
        {
          id: "find",
          title: "Open file",
          icon: "files",
          shortcut: "Mod+Shift+K",
          keywords: "repository search",
          run: find,
        },
        {
          id: "changes",
          title: "Changes",
          icon: "changes",
          shortcut: "Alt+2",
          keywords: "diff working tree",
          run: () => workspace.open({ kind: "changes" }),
        },
        {
          id: "notes",
          title: "Browse notes",
          icon: "note",
          run: () => workspace.open({ kind: "notes" }),
        },
      ];
      const openedNotes = new Set<string>();
      for (const tab of workspace.tabs) {
        if (tab.target.kind === "note")
          openedNotes.add(JSON.stringify([tab.target.note.vaultId, tab.target.note.path]));
        if (tab.target.kind === "file" || tab.target.kind === "note")
          items.push({
            id: "tab" + tab.id,
            group: "Open",
            title: tab.title,
            aside: tab.description,
            filePath: tab.target.kind === "file" ? tab.target.file.path : tab.target.note.path,
            run: () => workspace.select(tab.id),
          });
      }
      for (const review of thread.reviews) {
        if (review.fromPull) continue;
        items.push({
          id: "review" + review.id,
          group: "Reviews",
          icon: "review",
          title: review.title,
          keywords: "review",
          run: () => workspace.open(reviewTarget(thread, review.id)),
        });
      }
      for (const pull of linkedPullsOf(thread))
        items.push({
          id: pull.url,
          group: "Pull requests",
          icon: pull.icon,
          title: pull.title,
          aside: pull.detail,
          keywords: "pull request pr",
          run: () => workspace.open(reviewTarget(thread, undefined, pull.url)),
        });
      for (const note of notes) {
        const id = JSON.stringify([note.vaultId, note.path]);
        if (openedNotes.has(id)) continue;
        items.push({
          id: "note" + id,
          group: "Notes",
          icon: "note",
          title: note.title,
          aside: note.vaultName,
          keywords: note.path,
          run: () => workspace.open({ kind: "note", note }),
        });
      }
      return items;
    },
  };
}

function reveal(node: HTMLButtonElement | null) {
  if (!node) return;
  const item = node.parentElement!;
  const strip = item.parentElement!;
  const show = () => {
    const box = item.getBoundingClientRect(),
      viewport = strip.getBoundingClientRect();
    if (box.left < viewport.left) strip.scrollLeft += box.left - viewport.left;
    else if (box.right > viewport.right) strip.scrollLeft += box.right - viewport.right;
  };
  show();
  const observer = new ResizeObserver(show);
  observer.observe(strip);
  observer.observe(item);
  return () => observer.disconnect();
}

export function WorkspaceTabs({ workspace, id }: { workspace: WorkspaceControls; id: string }) {
  const list = useRef<HTMLDivElement>(null);
  const { tabs, active } = workspace;
  const counts = new Map<string, number>();
  for (const tab of tabs) counts.set(tab.title, (counts.get(tab.title) ?? 0) + 1);
  function focusSelected() {
    requestAnimationFrame(() =>
      list.current
        ?.querySelector<HTMLButtonElement>('[aria-selected="true"]')
        ?.focus({ preventScroll: true }),
    );
  }
  const [heldCount, holdCount] = useExpiringState<number>(550);
  function close(tab: Tab, pointer = false) {
    // Keep the scroll extent as well as the widths so a burst of clicks
    // stays on the same close button even at the end of a scrolled strip.
    holdCount(pointer && tabs.length > 1 ? Math.max(heldCount ?? 0, tabs.length) : null);
    workspace.close(tab.id);
    if (tabs.length > 1) focusSelected();
  }
  return (
    <div {...stylex.props(styles.bar)}>
      <div role="tablist" aria-label="Workspace tabs" ref={list} {...stylex.props(styles.list)}>
        {tabs.map((tab, index) => {
          const selected = active === tab;
          const duplicate = (counts.get(tab.title) ?? 0) > 1;
          const folder =
            tab.target.kind === "file"
              ? tab.target.file.path
              : tab.target.kind === "note"
                ? tab.target.note.path
                : "";
          const hint = folder.split("/").slice(0, -1).join("/") || tab.description.split(" · ")[0];
          return (
            <div
              role="presentation"
              key={tab.id}
              {...stylex.props(styles.cell, selected && styles.current)}
            >
              <button
                type="button"
                role="tab"
                data-kind={tab.target.kind}
                id={selected ? id + "-tab" : undefined}
                aria-label={duplicate ? tab.description : undefined}
                aria-selected={selected}
                aria-controls={selected ? id : undefined}
                {...tooltip(tab.description)}
                tabIndex={selected ? 0 : -1}
                ref={selected ? reveal : undefined}
                onClick={() => workspace.select(tab.id)}
                onAuxClick={(e) => {
                  if (e.button === 1) close(tab, true);
                }}
                onKeyDown={(e) => {
                  if (e.ctrlKey || e.metaKey || e.altKey) return;
                  const next =
                    e.key === "ArrowRight"
                      ? (index + 1) % tabs.length
                      : e.key === "ArrowLeft"
                        ? (index - 1 + tabs.length) % tabs.length
                        : e.key === "Home"
                          ? 0
                          : e.key === "End"
                            ? tabs.length - 1
                            : -1;
                  if (next !== -1) {
                    e.preventDefault();
                    list.current
                      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      [next]?.focus({ preventScroll: true });
                    workspace.select(tabs[next]!.id);
                  } else if (e.key === "Delete" || e.key === "Backspace") {
                    e.preventDefault();
                    close(tab);
                  }
                }}
                {...stylex.props(styles.tab, selected && styles.selected)}
              >
                {folder ? <FileIcon path={folder} /> : <V2Icon name={icon(tab.target)} size={14} />}
                <span {...stylex.props(text.truncate)}>{tab.title}</span>
                {duplicate && <span {...stylex.props(text.truncate, styles.hint)}>{hint}</span>}
              </button>
              <button
                type="button"
                tabIndex={-1}
                aria-label={"Close " + (duplicate ? tab.description : tab.title)}
                onClick={(e) => close(tab, e.detail > 0)}
                {...stylex.props(styles.close)}
              >
                <V2Icon name="x" size={11} />
              </button>
            </div>
          );
        })}
        {heldCount &&
          Array.from({ length: Math.max(0, heldCount - tabs.length) }, (_, i) => (
            <div key={"gap-" + i} aria-hidden="true" {...stylex.props(styles.cell, styles.gap)} />
          ))}
      </div>
      <IconButton xstyle={styles.add} aria-label="New tab" shape="pill" onClick={workspace.newTab}>
        <V2Icon name="plus" size={15} />
      </IconButton>
    </div>
  );
}

const styles = stylex.create({
  add: { flexShrink: 0 },
  bar: {
    display: "flex",
    flexShrink: 0,
    alignItems: "center",
    width: "100%",
    paddingInlineStart: 6,
    gap: 4,
  },
  list: {
    flexShrink: 1,
    minWidth: 0,
    display: "flex",
    overflowX: "auto",
    scrollbarWidth: "none",
    gap: 3,
    overscrollBehaviorX: "contain",
  },
  gap: { visibility: "hidden" },
  cell: {
    display: "flex",
    alignItems: "center",
    borderRadius: radius.row,
    width: 174,
    minWidth: "min(92px, 100%)",
    backgroundColor: {
      default: "transparent",
      ":hover": `color-mix(in srgb, ${tokens.hover} 50%, transparent)`,
    },
  },
  current: {
    backgroundColor: { default: tokens.hover, ":hover": tokens.hover },
  },
  tab: {
    flex: "1",
    display: "flex",
    alignItems: "center",
    minWidth: 0,
    paddingInline: 8,
    height: 28,
    gap: 6,
    color: tokens.muted,
    borderWidth: 0,
    backgroundColor: "transparent",
    cursor: "pointer",
    fontFamily: font.ui,
    fontSize: 12.5,
    borderRadius: radius.row,
    outlineOffset: -2,
  },
  selected: { color: tokens.text },
  hint: { color: tokens.faint, fontSize: 11, maxWidth: 75 },
  close: {
    display: "grid",
    placeItems: "center",
    flexShrink: 0,
    width: 23,
    height: 24,
    marginInlineEnd: 2,
    color: { default: tokens.faint, ":hover": tokens.text },
    backgroundColor: { default: "transparent", ":hover": tokens.fillStrong },
    borderWidth: 0,
    borderRadius: `calc(${radius.row} - 2px)`,
    cursor: "pointer",
    padding: 0,
  },
});
