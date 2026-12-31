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

export { FileIcon } from "@/web/components/FileIcon";

export type V2IconName =
  | "sidebar-left"
  | "sidebar-right"
  | "thread"
  | "inspector"
  | "changes"
  | "review"
  | "pr"
  | "files"
  | "image"
  | "comments"
  | "dashboard"
  | "note"
  | "branch"
  | "commit"
  | "search"
  | "command"
  | "stop"
  | "check"
  | "x"
  | "trash"
  | "expand"
  | "restore"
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
  | "external"
  | "reply"
  | "clock"
  | "merged"
  | "more"
  | "chevron"
  | "terminal"
  | "link"
  | "copy"
  | "bell"
  | "arrow-left"
  | "arrow-right"
  | "history"
  | "settings"
  | "usage"
  | "repo"
  | "fork"
  | "pr-draft"
  | "pr-approved"
  | "pr-in-review"
  | "conflict"
  | "checks-pass"
  | "checks-fail"
  | "checks-running"
  | "codex";

const MAP: Record<V2IconName, IconName> = {
  "sidebar-left": "panelLeft",
  "sidebar-right": "panelRight",
  thread: "sessions",
  inspector: "sessionRail",
  changes: "diff",
  review: "guide",
  pr: "pullRequest",
  files: "file",
  image: "image",
  comments: "note",
  dashboard: "dashboard",
  note: "vault",
  branch: "branch",
  commit: "commit",
  search: "search",
  command: "command",
  stop: "stop",
  check: "check",
  x: "close",
  trash: "trash",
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
  external: "external",
  reply: "reply",
  clock: "clock",
  merged: "merged",
  more: "more",
  chevron: "chevron",
  terminal: "terminal",
  link: "link",
  copy: "copy",
  bell: "bell",
  "arrow-left": "arrowLeft",
  "arrow-right": "arrowRight",
  history: "history",
  settings: "settings",
  expand: "maximize",
  restore: "restore",
  usage: "usage",
  repo: "repository",
  fork: "fork",
  "pr-draft": "draft",
  "pr-approved": "approved",
  "pr-in-review": "inReview",
  conflict: "conflict",
  "checks-pass": "checkCircle",
  "checks-fail": "ciFailed",
  "checks-running": "inProgress",
  codex: "codex",
};

interface V2IconProps {
  name: V2IconName;
  size?: number;
  /** An icon takes the text colour; `xstyle` sets another colour or a margin. */
  xstyle?: StyleXStyles;
}

export function V2Icon({ name, size = 15, xstyle }: V2IconProps) {
  return <Icon name={MAP[name]} size={size} {...stylex.props(xstyle)} />;
}
