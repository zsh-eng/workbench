/**
 * Crafted two-theme token contract (Med Light & Med Dark), derived directly from
 * Codex Light and Codex Dark in `apps/med/src/web/themes.ts`.
 */

export type MedThemeMode = "light" | "dark";

export interface PaletteBand {
  readonly cssVar: string;
  readonly name: string;
  readonly light: string;
  readonly dark: string;
  readonly inkLight: string;
  readonly inkDark: string;
}

/** Ordered continuous tonal ramp for the Bento palette strip. */
export const PALETTE_RAMP: readonly PaletteBand[] = [
  {
    cssVar: "--v2-panel",
    name: "Panel",
    light: "#f6f6f6",
    dark: "#141414",
    inkLight: "#606163",
    inkDark: "#a6a6ab",
  },
  {
    cssVar: "--v2-selected",
    name: "Selected",
    light: "#ebebec",
    dark: "#2c2c2e",
    inkLight: "#1a1c1f",
    inkDark: "#dfdfdf",
  },
  {
    cssVar: "--v2-muted",
    name: "Muted",
    light: "#606163",
    dark: "#a6a6ab",
    inkLight: "#ffffff",
    inkDark: "#141414",
  },
  {
    cssVar: "--v2-text",
    name: "Ink",
    light: "#1a1c1f",
    dark: "#dfdfdf",
    inkLight: "#ffffff",
    inkDark: "#141414",
  },
  {
    cssVar: "--v2-accent",
    name: "Accent",
    light: "#0169cc",
    dark: "#339cff",
    inkLight: "#ffffff",
    inkDark: "#0b1929",
  },
  {
    cssVar: "--v2-green",
    name: "Added",
    light: "#00a240",
    dark: "#40c977",
    inkLight: "#ffffff",
    inkDark: "#0b2214",
  },
  {
    cssVar: "--v2-warning",
    name: "Pending",
    light: "#e25507",
    dark: "#ff8549",
    inkLight: "#ffffff",
    inkDark: "#291408",
  },
  {
    cssVar: "--v2-red",
    name: "Removed",
    light: "#ba2623",
    dark: "#fa423e",
    inkLight: "#ffffff",
    inkDark: "#2b0b0a",
  },
  {
    cssVar: "--v2-purple",
    name: "Notes",
    light: "#751ed9",
    dark: "#b06dff",
    inkLight: "#ffffff",
    inkDark: "#1d0c33",
  },
];

export interface MotionCurveSpec {
  readonly id: string;
  readonly token: string;
  readonly label: string;
  readonly p1x: number;
  readonly p1y: number;
  readonly p2x: number;
  readonly p2y: number;
  readonly durationMs: number;
}

export const MOTION_CURVES: readonly MotionCurveSpec[] = [
  {
    id: "out",
    token: "--ease-out",
    label: "Panels & menus",
    p1x: 0.23,
    p1y: 1,
    p2x: 0.32,
    p2y: 1,
    durationMs: 240,
  },
  {
    id: "in-out",
    token: "--ease-in-out",
    label: "Sidebar glide",
    p1x: 0.77,
    p1y: 0,
    p2x: 0.175,
    p2y: 1,
    durationMs: 280,
  },
  {
    id: "press",
    token: "--ease-press",
    label: "Tactile snap",
    p1x: 0.2,
    p1y: 0,
    p2x: 0,
    p2y: 1,
    durationMs: 140,
  },
];
