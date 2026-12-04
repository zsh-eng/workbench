/**
 * Cohesive custom SVG icon language for Med v2:
 * 16x16 optical grid, 1.5px consistent stroke, rounded caps/joins.
 */

import type { SVGProps } from "react";

export type V2IconName =
  | "sidebar-left"
  | "sidebar-right"
  | "pin"
  | "grip"
  | "thread"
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
  | "external";

export const V2_ICON_NAMES: readonly V2IconName[] = [
  "sidebar-left",
  "sidebar-right",
  "pin",
  "grip",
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

interface V2IconProps extends Omit<SVGProps<SVGSVGElement>, "name"> {
  name: V2IconName;
  size?: number;
  filled?: boolean;
}

export function V2Icon({ name, size = 15, filled = false, ...rest }: V2IconProps) {
  const strokeProps = {
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 1.5,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
  };
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      aria-hidden="true"
      style={{ flexShrink: 0, display: "inline-block" }}
      {...rest}
    >
      {name === "sidebar-left" && (
        <g {...strokeProps}>
          <rect x="2" y="2.5" width="12" height="11" rx="2" />
          <line x1="6" y1="2.5" x2="6" y2="13.5" />
        </g>
      )}
      {name === "sidebar-right" && (
        <g {...strokeProps}>
          <rect x="2" y="2.5" width="12" height="11" rx="2" />
          <line x1="10" y1="2.5" x2="10" y2="13.5" />
        </g>
      )}
      {name === "pin" && (
        <g {...strokeProps} fill={filled ? "currentColor" : "none"}>
          <path d="M5.5 2.5h5l-.8 3.6 2.1 2.1v1.3H4.2V8.2l2.1-2.1-.8-3.6Z" />
          <line x1="8" y1="9.5" x2="8" y2="14" />
        </g>
      )}
      {name === "grip" && (
        <g fill="currentColor">
          <circle cx="6" cy="4.5" r="1" />
          <circle cx="10" cy="4.5" r="1" />
          <circle cx="6" cy="8" r="1" />
          <circle cx="10" cy="8" r="1" />
          <circle cx="6" cy="11.5" r="1" />
          <circle cx="10" cy="11.5" r="1" />
        </g>
      )}
      {name === "thread" && (
        <g {...strokeProps}>
          <path d="M2.5 3.5h11a1 1 0 0 1 1 1v6.2a1 1 0 0 1-1 1H6.3l-2.8 2.3v-2.3h-1a1 1 0 0 1-1-1V4.5a1 1 0 0 1 1-1Z" />
        </g>
      )}
      {name === "changes" && (
        <g {...strokeProps}>
          <rect x="2.2" y="2.2" width="11.6" height="11.6" rx="2" />
          <line x1="5.2" y1="6" x2="10.8" y2="6" />
          <line x1="8" y1="3.8" x2="8" y2="8.2" />
          <line x1="5.2" y1="10.8" x2="10.8" y2="10.8" />
        </g>
      )}
      {name === "review" && (
        <g {...strokeProps}>
          <path d="M3 3h10v10H3z" />
          <path d="M5.5 6h5M5.5 8.5h3.5M5.5 11h2" />
          <circle cx="11.2" cy="10.5" r="1.4" fill="currentColor" stroke="none" />
        </g>
      )}
      {name === "pr" && (
        <g {...strokeProps}>
          <circle cx="4.5" cy="4" r="1.6" />
          <circle cx="4.5" cy="12" r="1.6" />
          <circle cx="11.5" cy="12" r="1.6" />
          <line x1="4.5" y1="5.6" x2="4.5" y2="10.4" />
          <path d="M9.5 4H11a1.5 1.5 0 0 1 1.5 1.5v4.9" />
          <path d="M8.8 2.6 7.4 4l1.4 1.4" />
        </g>
      )}
      {name === "files" && (
        <g {...strokeProps}>
          <path d="M3.5 2.2h5.8l3.2 3.2v8.4a.7.7 0 0 1-.7.7H3.5a.7.7 0 0 1-.7-.7V2.9a.7.7 0 0 1 .7-.7Z" />
          <path d="M9.2 2.2v3.3h3.3" />
        </g>
      )}
      {name === "comments" && (
        <g {...strokeProps}>
          <path d="M3 3.5h10a1 1 0 0 1 1 1v5a1 1 0 0 1-1 1H6.5L3.5 13v-2.5H3a1 1 0 0 1-1-1v-5a1 1 0 0 1 1-1Z" />
          <line x1="5.2" y1="6.4" x2="10.8" y2="6.4" />
          <line x1="5.2" y1="8.6" x2="8.8" y2="8.6" />
        </g>
      )}
      {name === "dashboard" && (
        <g {...strokeProps}>
          <rect x="2.2" y="2.5" width="5" height="5" rx="1.2" />
          <rect x="8.8" y="2.5" width="5" height="3.2" rx="1.2" />
          <rect x="8.8" y="7.5" width="5" height="6" rx="1.2" />
          <rect x="2.2" y="9.3" width="5" height="4.2" rx="1.2" />
        </g>
      )}
      {name === "note" && (
        <g {...strokeProps}>
          <path d="M3.2 2.5h9.6a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1Z" />
          <path d="M5.2 6h5.6M5.2 8.5h5.6M5.2 11h3.2" />
        </g>
      )}
      {name === "branch" && (
        <g {...strokeProps}>
          <circle cx="4.5" cy="3.8" r="1.5" />
          <circle cx="4.5" cy="12.2" r="1.5" />
          <circle cx="11.5" cy="5.8" r="1.5" />
          <line x1="4.5" y1="5.3" x2="4.5" y2="10.7" />
          <path d="M11.5 7.3c0 2.6-2 3.2-7 3.2" />
        </g>
      )}
      {name === "commit" && (
        <g {...strokeProps}>
          <circle cx="8" cy="8" r="2.6" />
          <line x1="1.8" y1="8" x2="5.4" y2="8" />
          <line x1="10.6" y1="8" x2="14.2" y2="8" />
        </g>
      )}
      {name === "search" && (
        <g {...strokeProps}>
          <circle cx="7.2" cy="7.2" r="4.4" />
          <line x1="10.6" y1="10.6" x2="13.8" y2="13.8" />
        </g>
      )}
      {name === "command" && (
        <g {...strokeProps}>
          <path d="M6 6V4.5a1.5 1.5 0 1 0-1.5 1.5H6Zm0 0h4m0 0V4.5a1.5 1.5 0 1 1 1.5 1.5H10Zm0 0v4m0 0h1.5a1.5 1.5 0 1 1-1.5 1.5V10Zm0 0H6m0 0v1.5A1.5 1.5 0 1 1 4.5 10H6Zm0 0V6" />
        </g>
      )}
      {name === "send" && (
        <g {...strokeProps}>
          <line x1="8" y1="13" x2="8" y2="3.2" />
          <path d="M4.2 6.8 8 3l3.8 3.8" />
        </g>
      )}
      {name === "stop" && <rect x="4" y="4" width="8" height="8" rx="1.6" fill="currentColor" />}
      {name === "check" && <path {...strokeProps} d="M3.2 8.4 6.5 11.7 13 4.8" />}
      {name === "x" && (
        <g {...strokeProps}>
          <line x1="4" y1="4" x2="12" y2="12" />
          <line x1="12" y1="4" x2="4" y2="12" />
        </g>
      )}
      {name === "alert" && (
        <g {...strokeProps}>
          <circle cx="8" cy="8" r="5.8" />
          <line x1="8" y1="5.2" x2="8" y2="8.6" />
          <circle cx="8" cy="11" r="0.7" fill="currentColor" stroke="none" />
        </g>
      )}
      {name === "plus" && (
        <g {...strokeProps}>
          <line x1="8" y1="3.5" x2="8" y2="12.5" />
          <line x1="3.5" y1="8" x2="12.5" y2="8" />
        </g>
      )}
      {name === "sparkle" && (
        <path {...strokeProps} d="M8 2.2 9.4 6.6 13.8 8 9.4 9.4 8 13.8 6.6 9.4 2.2 8 6.6 6.6Z" />
      )}
      {name === "github" && (
        <path
          fill="currentColor"
          d="M8 1.8a6.2 6.2 0 0 0-1.96 12.08c.31.06.42-.13.42-.3v-1.15c-1.72.37-2.08-.73-2.08-.73-.28-.72-.69-.9-.69-.9-.56-.39.04-.38.04-.38.62.04.95.64.95.64.55.95 1.45.67 1.8.52.06-.4.22-.67.39-.83-1.37-.15-2.82-.69-2.82-3.06 0-.68.24-1.23.64-1.66-.06-.16-.28-.79.06-1.64 0 0 .52-.17 1.71.63a5.9 5.9 0 0 1 3.1 0c1.19-.8 1.71-.63 1.71-.63.34.85.12 1.48.06 1.64.4.43.64.98.64 1.66 0 2.38-1.45 2.9-2.83 3.06.22.19.42.57.42 1.15v1.7c0 .17.11.36.43.3A6.2 6.2 0 0 0 8 1.8Z"
        />
      )}
      {name === "sun" && (
        <g {...strokeProps}>
          <circle cx="8" cy="8" r="2.7" />
          <path d="M8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.8 3.8l.9.9M11.3 11.3l.9.9M12.2 3.8l-.9.9M4.7 11.3l-.9.9" />
        </g>
      )}
      {name === "moon" && (
        <path {...strokeProps} d="M12.8 9.9A5.2 5.2 0 0 1 6.1 3.2a5.4 5.4 0 1 0 6.7 6.7Z" />
      )}
      {name === "split" && (
        <g {...strokeProps}>
          <rect x="2" y="2.5" width="12" height="11" rx="2" />
          <line x1="8" y1="2.5" x2="8" y2="13.5" />
        </g>
      )}
      {name === "arrow-down" && (
        <g {...strokeProps}>
          <line x1="8" y1="3.2" x2="8" y2="12.8" />
          <path d="M4.5 9.3 8 12.8l3.5-3.5" />
        </g>
      )}
      {name === "arrow-up" && (
        <g {...strokeProps}>
          <line x1="8" y1="12.8" x2="8" y2="3.2" />
          <path d="M4.5 6.7 8 3.2l3.5 3.5" />
        </g>
      )}
      {name === "refresh" && (
        <g {...strokeProps}>
          <path d="M12.8 8a4.8 4.8 0 1 1-1.3-3.3" />
          <path d="M12.8 2.8v2.7h-2.7" />
        </g>
      )}
      {name === "folder" && (
        <path
          {...strokeProps}
          d="M2.2 4.2a1 1 0 0 1 1-1h3.1l1.4 1.5h5.1a1 1 0 0 1 1 1v6.1a1 1 0 0 1-1 1H3.2a1 1 0 0 1-1-1V4.2Z"
        />
      )}
      {name === "external" && (
        <g {...strokeProps}>
          <path d="M9.5 2.8h3.7v3.7" />
          <line x1="7.5" y1="8.5" x2="13.2" y2="2.8" />
          <path d="M12.2 9.2v3a1 1 0 0 1-1 1H3.8a1 1 0 0 1-1-1V4.8a1 1 0 0 1 1-1h3" />
        </g>
      )}
    </svg>
  );
}
