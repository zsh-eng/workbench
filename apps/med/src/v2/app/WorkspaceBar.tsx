import * as stylex from "@stylexjs/stylex";
import type { Dispatch, SetStateAction } from "react";
import type { Thread } from "@/shared/threads";
import type { MainMode, RightPanel } from "@/v2/app/types";
import { Button, IconButton } from "@/v2/primitives/controls";
import { SidebarToggle } from "@/v2/primitives/SidebarToggle";
import { V2Icon, type V2IconName } from "@/v2/theme/icons";
import { text } from "@/v2/theme/shared";
import type { MedThemeMode } from "@/v2/theme/tokens";
import { tokens } from "@/v2/theme/tokens.stylex";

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
  onBackToThread: () => void;
  activeThread: Thread | undefined;
  statusNotice: string | null;
  onDismissNotice: () => void;
  onOpenPalette: () => void;
  theme: MedThemeMode;
  onToggleTheme: () => void;
  rightSidebarOpen: boolean;
  onRightSidebarOpenChange: Dispatch<SetStateAction<boolean>>;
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
  onBackToThread,
  activeThread,
  statusNotice,
  onDismissNotice,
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
  const panelName = RIGHT_PANELS.find((panel) => panel.id === rightPanel)?.label.toLowerCase();
  return (
    <header {...stylex.props(styles.bar, !leftSidebarOpen && styles.barAfterToggle)}>
      {!leftSidebarOpen && <SidebarToggle open={false} onToggle={onShowLeftSidebar} />}

      {mainMode.kind === "page" ? (
        // The page says its own name under the bar.
        <div {...stylex.props(styles.crumbs)}>
          {activeThread && (
            <Button variant="ghost" pill xstyle={styles.backButton} onClick={onBackToThread}>
              <V2Icon name="arrow-left" size={14} />
              Back to thread
            </Button>
          )}
        </div>
      ) : mainMode.kind === "note" ? (
        <div {...stylex.props(styles.crumbs)}>
          <Button variant="ghost" pill xstyle={styles.backButton} onClick={onBackToThread}>
            <V2Icon name="arrow-left" size={14} />
            Back to thread
          </Button>
          <span {...stylex.props(styles.part, styles.name)}>
            <span {...stylex.props(text.truncate)}>
              {mainMode.vaultName} / {mainMode.path}
            </span>
          </span>
        </div>
      ) : (
        // Text, not buttons: v2 has no action for the repository or the branch.
        <div {...stylex.props(styles.crumbs)}>
          <span {...stylex.props(styles.part, styles.name)}>
            <span {...stylex.props(text.truncate)}>{activeThread?.repository?.name ?? "Med"}</span>
          </span>
          {activeThread?.branch && (
            <span {...stylex.props(styles.part, styles.branch)}>
              <V2Icon name="branch" size={14} xstyle={styles.partIcon} />
              <span {...stylex.props(text.truncate)}>{activeThread.branch}</span>
            </span>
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
            <span>{statusNotice}</span>
            <V2Icon name="x" size={11} />
          </Button>
        )}
        <IconButton
          shape="pill"
          aria-label="Open command palette"
          title="Command palette"
          keys="⌘K"
          onClick={onOpenPalette}
        >
          <V2Icon name="command" size={15} />
        </IconButton>
        <IconButton
          shape="pill"
          aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
          onClick={onToggleTheme}
        >
          <V2Icon name={theme === "dark" ? "sun" : "moon"} size={15} />
        </IconButton>
        {/* The panels, side by side in one ring; the open one is filled. A page has none. */}
        {mainMode.kind !== "page" && (
          <div role="group" aria-label="Panels" {...stylex.props(styles.panels)}>
            {RIGHT_PANELS.map((panel) => {
              const active = rightSidebarOpen && rightPanel === panel.id;
              return (
                <IconButton
                  key={panel.id}
                  aria-label={panel.label}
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
            keys="⌘E"
            onClick={onToggleRightExpanded}
          >
            <V2Icon name={rightExpanded ? "restore" : "expand"} size={15} />
          </IconButton>
        )}
        {mainMode.kind !== "page" && (
          <IconButton
            shape="pill"
            aria-label={rightSidebarOpen ? "Hide right panel" : "Show right panel"}
            onClick={() => onRightSidebarOpenChange((o) => !o)}
          >
            <V2Icon name="sidebar-right" size={15} />
          </IconButton>
        )}
      </div>
    </header>
  );
}

const styles = stylex.create({
  // Level with the sidebar's top row. The hairline at its foot is a shadow.
  bar: {
    height: 36,
    flexShrink: 0,
    minWidth: 0,
    display: "flex",
    alignItems: "center",
    gap: 4,
    paddingBlock: 0,
    paddingLeft: 6,
    paddingRight: 8,
    boxShadow: `inset 0 -1px 0 0 ${tokens.line}`,
    backgroundColor: tokens.canvas,
    color: tokens.muted,
    fontSize: 12.5,
  },
  // Show sidebar starts where Hide sidebar is in the sidebar's top row.
  barAfterToggle: { paddingLeft: 8 },
  crumbs: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 1,
    minWidth: 0,
    overflow: "hidden",
  },
  // The bar's type and the parts' height; the button's own hover colours.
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
  name: { color: tokens.text, fontWeight: 500 },
  branch: { color: tokens.muted, fontWeight: 450 },
  partIcon: { flexShrink: 0 },
  // The bar's end. The ring is 8px from the buttons before it and 12px from
  // the one after it, as in classic Med.
  tools: {
    display: "flex",
    alignItems: "center",
    gap: 2,
    flexShrink: 0,
    marginLeft: "auto",
    paddingLeft: 8,
  },
  // The notice stays muted when it is hovered; it takes the button's hover fill.
  notice: {
    paddingBlock: 0,
    paddingInline: 8,
    marginRight: 6,
    fontSize: 12.5,
    fontWeight: 450,
    color: tokens.muted,
  },
  // Classic Med's 9px and 7px corners at Codex's 1.4 rounding.
  panels: {
    display: "flex",
    gap: 2,
    padding: 2,
    marginLeft: 6,
    marginRight: 10,
    borderRadius: "12.6px",
    boxShadow: `inset 0 0 0 1px ${tokens.line}`,
  },
  panelToggle: { width: 30, height: 28, borderRadius: "9.8px" },
});
