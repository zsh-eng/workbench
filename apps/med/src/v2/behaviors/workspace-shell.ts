/**
 * Pure finite-state machine for Med's spatial shell and workspace context.
 *
 * Invariants guaranteed by construction:
 * 1. Toggling or switching Right Sidebar panels NEVER mutates `repoId` or `branch`.
 * 2. Switching workspaces preserves each workspace's chosen repo, branch, and right-panel state.
 * 3. Opening a Guided Review inside a session attaches it to that workspace instead of spawning
 *    an orphan window.
 */

export type RightPanelKind =
  | "inspector"
  | "changes"
  | "review"
  | "pr"
  | "files"
  | "comments"
  | "dashboard";

export type MainView =
  | { kind: "thread"; threadId: string }
  | { kind: "pull-request"; host: string; owner: string; repo: string; number: number }
  | { kind: "note"; sourceId: string; path: string }
  | { kind: "diff"; mode: "guided" | "branch" | "commit"; targetId?: string };

export interface WorkspaceContext {
  readonly id: string;
  readonly repoId: string;
  readonly branch: string;
  readonly mainView: MainView;
  readonly rightSidebarOpen: boolean;
  readonly rightPanel: RightPanelKind;
  readonly activeReviewId?: string;
}

export interface ShellState {
  readonly leftSidebarOpen: boolean;
  readonly leftSidebarWidth: number;
  readonly rightSidebarWidth: number;
  readonly paletteOpen: boolean;
  readonly palettePluginId?: string;
  readonly activeWorkspaceId: string;
  readonly workspaces: Readonly<Record<string, WorkspaceContext>>;
}

export type ShellAction =
  | { type: "toggle-left-sidebar" }
  | { type: "set-left-sidebar-width"; width: number }
  | { type: "toggle-right-sidebar" }
  | { type: "select-right-panel"; panel: RightPanelKind }
  | { type: "open-right-panel"; panel: RightPanelKind }
  | { type: "set-right-sidebar-width"; width: number }
  | { type: "select-workspace"; workspaceId: string }
  | { type: "set-repo"; repoId: string; branch: string }
  | { type: "set-branch"; branch: string }
  | { type: "set-main-view"; view: MainView }
  | { type: "attach-review"; reviewId: string; openPanel?: boolean }
  | { type: "open-palette"; pluginId?: string }
  | { type: "close-palette" };

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(max, value));

export function createShellState(
  workspaces: readonly WorkspaceContext[],
  activeWorkspaceId?: string,
): ShellState {
  const map: Record<string, WorkspaceContext> = {};
  for (const ws of workspaces) map[ws.id] = ws;
  const active = activeWorkspaceId ?? workspaces[0]?.id ?? "";
  return {
    leftSidebarOpen: true,
    leftSidebarWidth: 264,
    rightSidebarWidth: 420,
    paletteOpen: false,
    activeWorkspaceId: active,
    workspaces: map,
  };
}

export function activeWorkspace(state: ShellState): WorkspaceContext | undefined {
  return state.workspaces[state.activeWorkspaceId];
}

function updateActive(
  state: ShellState,
  updater: (ws: WorkspaceContext) => WorkspaceContext,
): ShellState {
  const current = activeWorkspace(state);
  if (!current) return state;
  const next = updater(current);
  if (next === current) return state;
  return {
    ...state,
    workspaces: { ...state.workspaces, [current.id]: next },
  };
}

export function shellReducer(state: ShellState, action: ShellAction): ShellState {
  switch (action.type) {
    case "toggle-left-sidebar":
      return { ...state, leftSidebarOpen: !state.leftSidebarOpen };
    case "set-left-sidebar-width":
      return { ...state, leftSidebarWidth: clamp(action.width, 200, 420) };
    case "toggle-right-sidebar":
      return updateActive(state, (ws) => ({ ...ws, rightSidebarOpen: !ws.rightSidebarOpen }));
    case "select-right-panel":
      return updateActive(state, (ws) => {
        // Clicking the active panel while open collapses the right sidebar;
        // clicking another panel opens it and switches without touching repo/branch.
        if (ws.rightSidebarOpen && ws.rightPanel === action.panel) {
          return { ...ws, rightSidebarOpen: false };
        }
        return { ...ws, rightSidebarOpen: true, rightPanel: action.panel };
      });
    case "open-right-panel":
      return updateActive(state, (ws) => ({
        ...ws,
        rightSidebarOpen: true,
        rightPanel: action.panel,
      }));
    case "set-right-sidebar-width":
      return { ...state, rightSidebarWidth: clamp(action.width, 280, 760) };
    case "select-workspace":
      if (!state.workspaces[action.workspaceId]) return state;
      return { ...state, activeWorkspaceId: action.workspaceId };
    case "set-repo":
      return updateActive(state, (ws) => ({
        ...ws,
        repoId: action.repoId,
        branch: action.branch,
      }));
    case "set-branch":
      return updateActive(state, (ws) => ({ ...ws, branch: action.branch }));
    case "set-main-view":
      return updateActive(state, (ws) => ({ ...ws, mainView: action.view }));
    case "attach-review":
      return updateActive(state, (ws) => ({
        ...ws,
        activeReviewId: action.reviewId,
        ...(action.openPanel ? { rightSidebarOpen: true, rightPanel: "review" } : {}),
      }));
    case "open-palette":
      return { ...state, paletteOpen: true, palettePluginId: action.pluginId };
    case "close-palette":
      return { ...state, paletteOpen: false, palettePluginId: undefined };
  }
}
