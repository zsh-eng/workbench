import * as stylex from "@stylexjs/stylex";
import { useRef, useState } from "react";
import type { Thread } from "@/shared/threads";
import { safeHttpUrl } from "@/v2/app/daemon-adapter";
import type { MainMode, RightPanel } from "@/v2/app/types";
import { focusMenu, menuKey } from "@/v2/primitives/menu-keys";
import { useDocumentEvent, useWindowEvent } from "@/v2/effects/use-event";
import { Button, IconButton } from "@/v2/primitives/controls";
import { tooltip } from "@/v2/primitives/Tooltip";
import { SidebarToggle } from "@/v2/primitives/SidebarToggle";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import type { MedThemeMode } from "@/v2/theme/tokens";
import { font, radius, tokens } from "@/v2/theme/tokens.stylex";

const RIGHT_PANELS: readonly { id: RightPanel; icon: V2IconName; label: string }[] = [
  { id: "inspector", icon: "inspector", label: "Thread inspector" },
  { id: "review", icon: "review", label: "Review" },
  { id: "changes", icon: "changes", label: "Changes" },
  { id: "notes", icon: "files", label: "Notes" },
];

interface WorkspaceBarProps {
  leftSidebarOpen: boolean;
  onShowLeftSidebar: () => void;
  mainMode: MainMode;
  file?: { label: string; path: string; source: { kind: string; oid?: string } };
  onCloseFile: () => void;
  onFindFile: () => void;
  onBackToThread: () => void;
  activeThread: Thread | undefined;
  statusNotice: string | null;
  onDismissNotice: () => void;
  onNotice: (message: string) => void;
  onNewThreadInRepo: (repoId: string) => void;
  onOpenPulls: () => void;
  onOpenPalette: () => void;
  theme: MedThemeMode;
  onToggleTheme: () => void;
  rightSidebarOpen: boolean;
  onRightSidebarOpenChange: (open: boolean) => void;
  rightPanel: RightPanel;
  onRightPanelChange: (panel: RightPanel) => void;
  /** The open panel fills the workspace and the thread is out of view. */
  rightExpanded: boolean;
  /** Absent while no panel can fill the workspace. */
  onToggleRightExpanded?: () => void;
}

/**
 * The 36px bar over the main column, level with the sidebar's top row: the
 * thread's repository and branch, or the open note's path, or the way back
 * from a page; then the notice, palette, theme and panel toggles, and the
 * control that expands the open panel. A page has no panels.
 */
export function WorkspaceBar({
  leftSidebarOpen,
  onShowLeftSidebar,
  mainMode,
  file,
  onCloseFile,
  onFindFile,
  onBackToThread,
  activeThread,
  statusNotice,
  onDismissNotice,
  onNotice,
  onNewThreadInRepo,
  onOpenPulls,
  onOpenPalette,
  theme,
  onToggleTheme,
  rightSidebarOpen,
  onRightSidebarOpenChange,
  rightPanel,
  onRightPanelChange,
  rightExpanded,
  onToggleRightExpanded,
}: WorkspaceBarProps) {
  const previous = mainMode.kind === "page" ? mainMode.previous : undefined;
  const backLabel =
    previous?.kind === "note"
      ? "Back to note"
      : previous
        ? "Back to previous page"
        : "Back to thread";
  const panelName = RIGHT_PANELS.find((panel) => panel.id === rightPanel)?.label.toLowerCase();
  const [menuState, setMenuState] = useState<{
    kind: "repo" | "branch";
    threadId: string;
    x: number;
    y: number;
  } | null>(null);
  const crumbsRef = useRef<HTMLDivElement>(null);

  const openMenu =
    !file && menuState && mainMode.kind === "thread" && menuState.threadId === activeThread?.id
      ? menuState
      : null;
  if (menuState && !openMenu) setMenuState(null);

  useDocumentEvent(
    "pointerdown",
    (event) => {
      if (!openMenu) return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('[data-slot="bar-menu"]') || crumbsRef.current?.contains(target)) return;
      setMenuState(null);
    },
    { capture: true },
  );

  const closeMenu = () => {
    const triggerSlot = openMenu?.kind === "repo" ? "bar-repo" : "bar-branch";
    setMenuState(null);
    crumbsRef.current
      ?.querySelector<HTMLElement>(`[data-slot="${triggerSlot}"]`)
      ?.focus({ preventScroll: true });
  };

  // A menu is anchored to a specific button position.
  useWindowEvent("resize", () => setMenuState(null));
  const copyText = (value: string, label: string) => {
    closeMenu();
    void navigator.clipboard
      ?.writeText(value)
      .then(() => onNotice(`Copied ${label}.`))
      .catch(() => onNotice(`Could not copy ${label}.`));
  };

  const openChanges = () => {
    closeMenu();
    onRightPanelChange("changes");
    onRightSidebarOpenChange(true);
  };

  const repoPath = activeThread?.checkout ?? activeThread?.repository?.path;
  const pullUrl = safeHttpUrl(activeThread?.pullRequestUrl);
  const menuLeft =
    openMenu && typeof window !== "undefined"
      ? Math.min(openMenu.x, window.innerWidth - 328)
      : (openMenu?.x ?? 0);
  const toggleCrumbMenu = (kind: "repo" | "branch", target: HTMLElement) => {
    if (!activeThread) return;
    const rect = target.getBoundingClientRect();
    setMenuState((prev) =>
      prev?.kind === kind && prev.threadId === activeThread.id
        ? null
        : { kind, threadId: activeThread.id, x: rect.left, y: rect.bottom + 4 },
    );
  };

  return (
    <header
      data-med-title-row=""
      {...stylex.props(styles.bar, !leftSidebarOpen && styles.barAfterToggle)}
    >
      {!leftSidebarOpen && <SidebarToggle open={false} onToggle={onShowLeftSidebar} />}

      {file ? (
        <div {...stylex.props(styles.crumbs)}>
          <IconButton shape="pill" aria-label="Close file" keys="Escape" onClick={onCloseFile}>
            <V2Icon name="arrow-left" size={14} />
          </IconButton>
          <Button
            variant="ghost"
            pill
            xstyle={[styles.part, styles.fileName]}
            aria-label="Find file"
            {...tooltip("Find file", "Mod+Shift+K")}
            onClick={onFindFile}
          >
            <V2Icon name="files" size={14} />
            <span {...stylex.props(text.truncate)}>
              <span {...stylex.props(styles.fileLocation)}>{file.label} / </span>
              {file.source.oid && file.source.oid.slice(0, 8) + " / "}
              {file.path}
            </span>
          </Button>
        </div>
      ) : mainMode.kind === "page" ? (
        // The page says its own name under the bar.
        <div {...stylex.props(styles.crumbs)}>
          {(activeThread || previous) && (
            <Button
              variant="ghost"
              pill
              aria-label={backLabel}
              xstyle={styles.backButton}
              onClick={onBackToThread}
            >
              <V2Icon name="arrow-left" size={14} />
              <span {...stylex.props(styles.backLabel)}>{backLabel}</span>
            </Button>
          )}
        </div>
      ) : mainMode.kind === "note" ? (
        <div {...stylex.props(styles.crumbs)}>
          <Button
            variant="ghost"
            pill
            aria-label="Back to thread"
            xstyle={styles.backButton}
            onClick={onBackToThread}
          >
            <V2Icon name="arrow-left" size={14} />
            <span {...stylex.props(styles.backLabel)}>Back to thread</span>
          </Button>
          <span {...stylex.props(styles.part, styles.name)}>
            <span {...stylex.props(text.truncate)}>
              {mainMode.vaultName} / {mainMode.path}
            </span>
          </span>
        </div>
      ) : (
        <div ref={crumbsRef} {...stylex.props(styles.crumbs)}>
          {activeThread?.repository ? (
            <Button
              variant="ghost"
              pill
              data-slot="bar-repo"
              aria-label={activeThread.repository.name}
              {...tooltip(activeThread.repository.name)}
              aria-haspopup="menu"
              aria-expanded={openMenu?.kind === "repo"}
              xstyle={[styles.part, styles.name]}
              onClick={(event) => toggleCrumbMenu("repo", event.currentTarget)}
            >
              <V2Icon name="repo" size={14} xstyle={styles.repoIcon} />
              <span {...stylex.props(text.truncate, styles.repoName)}>
                {activeThread.repository.name}
              </span>
            </Button>
          ) : (
            <span {...stylex.props(styles.part, styles.name)}>
              <span {...stylex.props(text.truncate)}>Med</span>
            </span>
          )}
          {activeThread?.branch && (
            <Button
              variant="ghost"
              pill
              data-slot="bar-branch"
              aria-label={activeThread.branch}
              {...tooltip(activeThread.branch)}
              aria-haspopup="menu"
              aria-expanded={openMenu?.kind === "branch"}
              xstyle={[styles.part, styles.branch]}
              onClick={(event) => toggleCrumbMenu("branch", event.currentTarget)}
            >
              <V2Icon name="branch" size={14} xstyle={styles.partIcon} />
              <span {...stylex.props(text.truncate, styles.branchName)}>{activeThread.branch}</span>
            </Button>
          )}
        </div>
      )}

      <div {...stylex.props(styles.tools)}>
        {statusNotice && (
          <Button
            variant="ghost"
            pill
            title="Dismiss notice"
            xstyle={styles.notice}
            onClick={onDismissNotice}
          >
            <span {...stylex.props(text.truncate)}>{statusNotice}</span>
            <V2Icon name="x" size={11} />
          </Button>
        )}
        <IconButton
          shape="pill"
          aria-label="Open command palette"
          title="Command palette"
          keys="Mod+K"
          onClick={onOpenPalette}
        >
          <V2Icon name="command" size={15} />
        </IconButton>
        <IconButton
          shape="pill"
          xstyle={styles.secondary}
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          onClick={onToggleTheme}
        >
          <V2Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
        </IconButton>
        {/* The panels, side by side in one ring; the open one is filled. A page has none. */}
        {!file && mainMode.kind !== "page" && (
          <div role="group" aria-label="Panels" {...stylex.props(styles.panels)}>
            {RIGHT_PANELS.map((panel) => {
              const active = rightSidebarOpen && rightPanel === panel.id;
              return (
                <IconButton
                  key={panel.id}
                  aria-label={panel.label}
                  keys={
                    panel.id === "review" ? "Alt+1" : panel.id === "changes" ? "Alt+2" : undefined
                  }
                  aria-pressed={active}
                  active={active}
                  xstyle={styles.panelToggle}
                  onClick={() => {
                    if (active) {
                      onRightSidebarOpenChange(false);
                    } else {
                      onRightPanelChange(panel.id);
                      onRightSidebarOpenChange(true);
                    }
                  }}
                >
                  <V2Icon name={panel.icon} size={15} />
                </IconButton>
              );
            })}
          </div>
        )}
        {/* As classic Med's pane: the open panel takes the whole workspace, then gives it back. */}
        {onToggleRightExpanded && (
          <IconButton
            shape="pill"
            data-slot="expand-panel"
            aria-label={rightExpanded ? "Restore the thread" : `Expand ${panelName}`}
            aria-pressed={rightExpanded}
            keys="Mod+E"
            onClick={onToggleRightExpanded}
          >
            <V2Icon name={rightExpanded ? "restore" : "expand"} size={15} />
          </IconButton>
        )}
        {!file && mainMode.kind !== "page" && (
          <IconButton
            shape="pill"
            data-slot="right-panel-toggle"
            xstyle={styles.rightToggle}
            keys="Mod+Shift+B"
            aria-label={rightSidebarOpen ? "Hide right panel" : "Show right panel"}
            onClick={() => onRightSidebarOpenChange(!rightSidebarOpen)}
          >
            <V2Icon name="sidebar-right" size={15} />
          </IconButton>
        )}
      </div>
      {openMenu && activeThread && (
        <div
          key={openMenu.kind}
          ref={focusMenu}
          onKeyDown={(event) => menuKey(event, closeMenu)}
          role="menu"
          tabIndex={-1}
          data-slot="bar-menu"
          aria-label={openMenu.kind === "repo" ? "Repository actions" : "Branch actions"}
          {...stylex.props(styles.menu, styles.menuAt(menuLeft, openMenu.y))}
        >
          {openMenu.kind === "repo" ? (
            <>
              {repoPath && (
                <div {...stylex.props(text.mono, text.truncate, styles.menuHeader)}>{repoPath}</div>
              )}
              {repoPath && (
                <Button
                  variant="ghost"
                  role="menuitem"
                  tabIndex={-1}
                  xstyle={styles.menuItem}
                  onClick={() => copyText(repoPath, "repository path")}
                >
                  <V2Icon name="copy" size={13} xstyle={styles.menuIcon} />
                  <span>Copy path</span>
                </Button>
              )}
              {activeThread.repository && (
                <Button
                  variant="ghost"
                  role="menuitem"
                  tabIndex={-1}
                  xstyle={styles.menuItem}
                  onClick={() => {
                    const id = activeThread.repository!.id;
                    setMenuState(null);
                    crumbsRef.current
                      ?.querySelector<HTMLElement>('[data-slot="bar-repo"]')
                      ?.focus();
                    onNewThreadInRepo(id);
                  }}
                >
                  <V2Icon name="plus" size={13} xstyle={styles.menuIcon} />
                  <span {...stylex.props(text.truncate)}>
                    New thread in {activeThread.repository.name}
                  </span>
                </Button>
              )}
              <Button
                variant="ghost"
                role="menuitem"
                tabIndex={-1}
                xstyle={styles.menuItem}
                onClick={openChanges}
              >
                <V2Icon name="changes" size={13} xstyle={styles.menuIcon} />
                <span>Show Changes</span>
              </Button>
            </>
          ) : (
            <>
              {activeThread.branch && (
                <div {...stylex.props(text.mono, text.truncate, styles.menuHeader)}>
                  {activeThread.base
                    ? `${activeThread.base} → ${activeThread.branch}`
                    : activeThread.branch}
                </div>
              )}
              {activeThread.branch && (
                <Button
                  variant="ghost"
                  role="menuitem"
                  tabIndex={-1}
                  xstyle={styles.menuItem}
                  onClick={() => copyText(activeThread.branch!, "branch name")}
                >
                  <V2Icon name="copy" size={13} xstyle={styles.menuIcon} />
                  <span>Copy branch</span>
                </Button>
              )}
              <Button
                variant="ghost"
                role="menuitem"
                tabIndex={-1}
                xstyle={styles.menuItem}
                onClick={openChanges}
              >
                <V2Icon name="changes" size={13} xstyle={styles.menuIcon} />
                <span>Show Changes</span>
              </Button>
              {pullUrl && (
                <Button
                  variant="ghost"
                  role="menuitem"
                  tabIndex={-1}
                  xstyle={styles.menuItem}
                  onClick={() => {
                    setMenuState(null);
                    window.open(pullUrl, "_blank", "noopener,noreferrer");
                  }}
                >
                  <V2Icon name="pr" size={13} xstyle={styles.menuIcon} />
                  <span>Open pull request</span>
                </Button>
              )}
              <Button
                variant="ghost"
                role="menuitem"
                tabIndex={-1}
                xstyle={styles.menuItem}
                onClick={() => {
                  setMenuState(null);
                  onOpenPulls();
                }}
              >
                <V2Icon name="pr" size={13} xstyle={styles.menuIcon} />
                <span>Pull requests</span>
              </Button>
            </>
          )}
        </div>
      )}
    </header>
  );
}

// These are the pixels between native controls, after both system insets.
// Chrome temporarily reserves extra space on the right when showing the URL.
const crowded = "@container (max-width: 800px)";
const narrow = "@container (max-width: 508px)";
const short = "@container (max-width: 365px)";
const minimal = "@container (max-width: 289px)";
const tiny = "@container (max-width: 178px)";
const menuInset = "4px";
const panelInset = "2px";
const styles = stylex.create({
  // Level with the sidebar's top row. The hairline at its foot is a shadow.
  bar: {
    // At 200% zoom Chrome’s 38px strip is just 19 CSS pixels.
    height: "max(32px, var(--med-top-row))",
    containerType: "inline-size",
    flexShrink: 0,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    paddingBlock: 0,
    paddingLeft: 6,
    paddingRight: "max(8px, calc(var(--med-titlebar-right) + 4px))",
    boxShadow: `inset 0 -1px 0 0 ${tokens.line}`,
    backgroundColor: {
      default: tokens.canvas,
      "@media (display-mode: window-controls-overlay)": tokens.panel,
    },
    color: tokens.muted,
    fontSize: 12.5,
  },
  // Show sidebar starts where Hide sidebar is in the sidebar's top row.
  barAfterToggle: { paddingLeft: "max(8px, calc(var(--med-titlebar-left) + 4px))" },
  crumbs: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  // The bar's type and the parts' height; the button's own hover colours.
  backLabel: { display: { default: "inline", [narrow]: "none" } },
  backButton: {
    flexShrink: 0,
    paddingBlock: 0,
    paddingInline: 6,
    gap: 5,
    fontWeight: 450,
    lineHeight: 1.5,
  },
  // One part of the checkout: the repository, or the branch.
  part: {
    display: "inline-flex",
    alignItems: "center",
    gap: 5,
    minWidth: 0,
    height: 28,
    paddingBlock: 0,
    paddingInline: 6,
    fontSize: 12.5,
    lineHeight: 1.5,
    whiteSpace: "nowrap",
  },
  fileLocation: { color: tokens.muted, display: { default: "inline", [narrow]: "none" } },
  fileName: { maxWidth: "100%", flexShrink: 1, color: tokens.text, fontWeight: 500 },
  name: {
    color: tokens.text,
    fontWeight: 500,
    flexShrink: 0,
    maxWidth: {
      default: "min(240px,25cqw)",
      [short]: "max(28px, calc(100cqw - 258px))",
      [minimal]: "min(82px,25cqw)",
      [tiny]: "28px",
    },
    transform: "none",
  },
  repoIcon: { display: { default: "none", [tiny]: "block" } },
  repoName: { display: { default: "block", [tiny]: "none" } },
  branch: {
    color: tokens.muted,
    fontWeight: 450,
    display: { default: "inline-flex", "@container (max-width: 152px)": "none" },
    minWidth: 28,
    transform: "none",
  },
  branchName: { display: { default: "block", [short]: "none" } },
  partIcon: { flexShrink: 0 },
  menu: {
    position: "fixed",
    zIndex: 70,
    minWidth: 210,
    maxHeight: "calc(100dvh - var(--med-top-row) - 16px)",
    overflowY: "auto",
    maxWidth: "min(320px, calc(100vw - 16px))",
    padding: menuInset,
    borderRadius: radius.md,
    backgroundColor: tokens.menu,
    boxShadow: tokens.shadowPop,
    display: "flex",
    flexDirection: "column",
    gap: 1,
    fontFamily: font.ui,
    outline: "none",
  },
  menuAt: (x: number, y: number) => ({
    left: Math.max(8, x),
    top: `max(${Math.max(8, y)}px, calc(var(--med-titlebar-height) + 4px))`,
  }),
  menuHeader: {
    paddingBlock: 5,
    paddingInline: 8,
    fontSize: 11,
    color: tokens.faint,
    borderBottomWidth: 1,
    borderBottomStyle: "solid",
    borderBottomColor: tokens.line,
    marginBottom: 3,
  },
  menuItem: {
    width: "100%",
    height: 28,
    paddingBlock: 0,
    paddingInline: 8,
    borderRadius: `calc(${radius.md} - ${menuInset})`,
    justifyContent: "flex-start",
    gap: 8,
    fontSize: 12.5,
    color: tokens.text,
  },
  menuIcon: { color: tokens.muted, flexShrink: 0 },
  // The bar's end. The ring is 8px from the buttons before it and 12px from
  // the one after it, as in classic Med.
  secondary: { display: { default: "inline-flex", [narrow]: "none" } },
  // At the smallest widths the palette carries the individual panel
  // commands. Keep the panel switch itself so there is always a way back.
  rightToggle: { display: { default: "inline-flex", [narrow]: "none", [minimal]: "inline-flex" } },
  tools: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
    marginLeft: "auto",
    paddingLeft: { default: 32, [short]: 18, [tiny]: 4 },
  },
  // The notice stays muted when it is hovered; it takes the button's hover fill.
  notice: {
    position: { default: "relative", [crowded]: "fixed" },
    top: { default: "auto", [crowded]: "calc(max(32px, var(--med-top-row)) + 8px)" },
    right: { default: "auto", [crowded]: 8 },
    zIndex: 10,
    backgroundColor: { default: "transparent", [crowded]: tokens.menu },
    maxWidth: { default: "min(260px, 24vw)", [crowded]: "90vw" },
    paddingBlock: 0,
    paddingInline: 8,
    marginRight: 6,
    fontSize: 12.5,
    fontWeight: 450,
    color: tokens.muted,
  },
  panels: {
    display: { default: "flex", [minimal]: "none" },
    gap: 2,
    padding: panelInset,
    marginLeft: 6,
    marginRight: { default: 10, [narrow]: 0 },
    borderRadius: radius.panels,
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  panelToggle: {
    transform: "none",
    width: 30,
    height: 28,
    borderRadius: `calc(${radius.panels} - ${panelInset})`,
  },
});
