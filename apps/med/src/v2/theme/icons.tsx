/**
 * Med v2 icon adapter.
 *
 * Reuses Med's existing crisp Pierre icon set (`apps/med/src/web/components/Icon.tsx`)
 * so every v2 primitive matches Med's optical weight and balance immediately.
 *
 * TODO (deferred — pinned for a dedicated icon craft pass):
 * Design a bespoke high-resolution icon set (authored at 24x24 / 32x32 and
 * optically scaled down to 14–16px) once all v2 behaviors and surfaces are locked.
 */

import * as stylex from "@stylexjs/stylex";
import type { StyleXStyles } from "@stylexjs/stylex";
import { Icon, type IconName } from "@/web/components/Icon";

export type V2IconName =
  | "sidebar-left"
  | "sidebar-right"
  | "pin"
  | "grip"
  | "thread"
  | "inspector"
  | "changes"
  | "review"
  | "pr"
  | "files"
  | "comments"
  | "dashboard"
  | "note"
  | "branch"
  | "commit"
  | "search"
  | "command"
  | "send"
  | "stop"
  | "check"
  | "x"
  | "alert"
  | "plus"
  | "sparkle"
  | "github"
  | "sun"
  | "moon"
  | "split"
  | "arrow-down"
  | "arrow-up"
  | "refresh"
  | "folder"
  | "external"
  | "reply"
  | "check-circle"
  | "ci-failed"
  | "clock"
  | "merged"
  | "more"
  | "chevron"
  | "terminal"
  | "copy"
  | "bell"
  | "arrow-left"
  | "arrow-right"
  | "history"
  | "settings"
  | "repo"
  | "fork";

const MAP: Record<V2IconName, IconName> = {
  "sidebar-left": "panelLeft",
  "sidebar-right": "panelRight",
  pin: "pin",
  grip: "more",
  thread: "sessions",
  inspector: "sessionRail",
  changes: "diff",
  review: "guide",
  pr: "pullRequest",
  files: "file",
  comments: "note",
  dashboard: "dashboard",
  note: "vault",
  branch: "branch",
  commit: "commit",
  search: "search",
  command: "command",
  send: "arrowUp",
  stop: "stop",
  check: "check",
  x: "close",
  alert: "alert",
  plus: "plus",
  sparkle: "claude",
  github: "github",
  sun: "sun",
  moon: "moon",
  split: "split",
  "arrow-down": "arrowDown",
  "arrow-up": "arrowUp",
  refresh: "refresh",
  folder: "folder",
  external: "external",
  reply: "reply",
  "check-circle": "checkCircle",
  "ci-failed": "ciFailed",
  clock: "clock",
  merged: "merged",
  more: "more",
  chevron: "chevron",
  terminal: "terminal",
  copy: "copy",
  bell: "bell",
  "arrow-left": "arrowLeft",
  "arrow-right": "arrowRight",
  history: "history",
  settings: "settings",
  repo: "repository",
  fork: "fork",
};

export const V2_ICON_NAMES: readonly V2IconName[] = [
  "sidebar-left",
  "sidebar-right",
  "pin",
  "thread",
  "changes",
  "review",
  "pr",
  "files",
  "comments",
  "dashboard",
  "note",
  "branch",
  "commit",
  "search",
  "command",
  "send",
  "stop",
  "check",
  "x",
  "alert",
  "plus",
  "sparkle",
  "github",
  "sun",
  "moon",
  "split",
  "arrow-down",
  "arrow-up",
  "refresh",
  "folder",
  "external",
];

interface V2IconProps {
  name: V2IconName;
  size?: number;
  /** An icon takes the text colour; `xstyle` sets another colour or a margin. */
  xstyle?: StyleXStyles;
}

export function V2Icon({ name, size = 15, xstyle }: V2IconProps) {
  return <Icon name={MAP[name]} size={size} {...stylex.props(xstyle)} />;
}
