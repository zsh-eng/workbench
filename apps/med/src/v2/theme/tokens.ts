/**
 * Crafted two-theme token contract (Med Light & Med Dark), derived from
 * Codex Light and Codex Dark with dedicated semantic tokens for Agent Comments,
 * GitHub PR Comments, Diffs, and elevation surfaces.
 */

export type MedThemeMode = "light" | "dark";

export interface TokenSpecimen {
  readonly cssVar: string;
  readonly name: string;
  readonly group: "surface" | "ink" | "line" | "semantic" | "comments";
  readonly light: string;
  readonly dark: string;
  readonly note: string;
}

export const DESIGN_TOKENS: readonly TokenSpecimen[] = [
  // Surfaces
  {
    cssVar: "--v2-canvas",
    name: "Canvas",
    group: "surface",
    light: "#ffffff",
    dark: "#181818",
    note: "Primary reading and code surface",
  },
  {
    cssVar: "--v2-panel",
    name: "Panel",
    group: "surface",
    light: "#f6f6f6",
    dark: "#141414",
    note: "Left and right sidebars, quiet chrome",
  },
  {
    cssVar: "--v2-raised",
    name: "Raised",
    group: "surface",
    light: "#ffffff",
    dark: "#222222",
    note: "Cards, popovers, dialogs, composer",
  },
  {
    cssVar: "--v2-hover",
    name: "Hover",
    group: "surface",
    light: "#f0f1f2",
    dark: "#262626",
    note: "Interactive row hover state",
  },
  {
    cssVar: "--v2-selected",
    name: "Selected",
    group: "surface",
    light: "#e9eaec",
    dark: "#2c2c2e",
    note: "Active thread or selected list row",
  },
  // Ink
  {
    cssVar: "--v2-text",
    name: "Text",
    group: "ink",
    light: "#1a1c1f",
    dark: "#e6e6e6",
    note: "Primary reading ink",
  },
  {
    cssVar: "--v2-muted",
    name: "Muted",
    group: "ink",
    light: "#5c5f63",
    dark: "#a8a8ad",
    note: "Secondary labels and metadata",
  },
  {
    cssVar: "--v2-faint",
    name: "Faint",
    group: "ink",
    light: "#8c8f94",
    dark: "#75757b",
    note: "Timestamps, hints, disabled text",
  },
  // Lines
  {
    cssVar: "--v2-line",
    name: "Line",
    group: "line",
    light: "#e8e9eb",
    dark: "#29292c",
    note: "Structural hairlines and dividers",
  },
  {
    cssVar: "--v2-line-strong",
    name: "Line strong",
    group: "line",
    light: "#d5d7dc",
    dark: "#3a3a3f",
    note: "Inputs, active cards, focusable edges",
  },
  // Semantic
  {
    cssVar: "--v2-accent",
    name: "Accent",
    group: "semantic",
    light: "#0169cc",
    dark: "#339cff",
    note: "Primary focus, links, active indicator",
  },
  {
    cssVar: "--v2-green",
    name: "Added",
    group: "semantic",
    light: "#00983c",
    dark: "#40c977",
    note: "Additions, passing checks, approved PR",
  },
  {
    cssVar: "--v2-red",
    name: "Removed",
    group: "semantic",
    light: "#c92a2a",
    dark: "#fa5252",
    note: "Deletions, failing checks, stop action",
  },
  {
    cssVar: "--v2-warning",
    name: "Warning",
    group: "semantic",
    light: "#d95d00",
    dark: "#ff9248",
    note: "Draft comments, changes requested",
  },
  // Distinct Comment Systems
  {
    cssVar: "--v2-agent-bg",
    name: "Agent comment bg",
    group: "comments",
    light: "#fbf8f2",
    dark: "#211d17",
    note: "Warm local surface for agent review notes",
  },
  {
    cssVar: "--v2-agent-border",
    name: "Agent comment edge",
    group: "comments",
    light: "#e5cba0",
    dark: "#5c4727",
    note: "Warm accent edge — unmistakably local",
  },
  {
    cssVar: "--v2-gh-bg",
    name: "GitHub comment bg",
    group: "comments",
    light: "#f6f8fa",
    dark: "#161b22",
    note: "Cool GitHub-framed surface for remote PR comments",
  },
  {
    cssVar: "--v2-gh-border",
    name: "GitHub comment edge",
    group: "comments",
    light: "#d0d7de",
    dark: "#30363d",
    note: "Crisp GitHub frame — clearly remote",
  },
];
