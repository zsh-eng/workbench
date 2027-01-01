import * as stylex from "@stylexjs/stylex";

// Med v2's two themes, Med Dark and Med Light. Their palettes are Codex Dark
// and Codex Light in `@/web/themes`, value for value, and their type and
// corners are that file's `aesthetics.codex`: the system sans and generous
// corners. A theme is a whole value for every token: hairlines and shadows
// are written out for each, because a custom property that mixes the text
// colour is computed where it is declared, not where it is used.

const DARK_TEXT = "#dfdfdf";
const DARK_ACCENT = "#339cff";
const DARK_LINE = `color-mix(in srgb, ${DARK_TEXT} 8%, transparent)`;
const DARK_LINE_STRONG = `color-mix(in srgb, ${DARK_TEXT} 14%, transparent)`;

const LIGHT_TEXT = "#1a1c1f";
const LIGHT_ACCENT = "#0169cc";
const LIGHT_LINE = `color-mix(in srgb, ${LIGHT_TEXT} 8%, transparent)`;
const LIGHT_LINE_STRONG = `color-mix(in srgb, ${LIGHT_TEXT} 14%, transparent)`;

const dark = {
  colorScheme: "dark",
  bentoBg: "#101012",
  bentoCard: "#18181a",
  canvas: "#181818",
  panel: "#141414",
  raised: "#2d2d2d",
  menu: "#2d2d2d",
  hover: "#2a2a2a",
  selected: "#2a2a2a",
  text: DARK_TEXT,
  muted: "#bcbcbc",
  faint: "#8b8b8b",
  accent: DARK_ACCENT,
  accentSoft: "rgb(51 156 255 / 0.15)",
  green: "#40c977",
  greenSoft: "rgb(64 201 119 / 0.14)",
  red: "#fa423e",
  redSoft: "rgb(250 66 62 / 0.14)",
  warning: "#ff8549",
  warningSoft: "rgb(255 133 73 / 0.14)",

  // Translucent layers from the text colour: one hairline or hover reads the
  // same on the canvas, a panel, and a menu.
  line: DARK_LINE,
  lineStrong: DARK_LINE_STRONG,
  fill: `color-mix(in srgb, ${DARK_TEXT} 5%, transparent)`,
  fillStrong: `color-mix(in srgb, ${DARK_TEXT} 9%, transparent)`,
  accentLine: `color-mix(in srgb, ${DARK_ACCENT} 45%, transparent)`,
  // Find in a page: every match, and the one that the reader is on.
  findMatch: `color-mix(in srgb, ${DARK_ACCENT} 22%, transparent)`,
  findCurrent: `color-mix(in srgb, ${DARK_ACCENT} 50%, transparent)`,

  // The words that a comment is about, and those of the open thread.
  mark: "rgb(255 200 40 / 0.17)",
  markOn: "rgb(255 200 40 / 0.36)",

  // Comment surfaces: the agent's and GitHub's.
  agentBg: "#151517",
  ghBg: "#14171c",
  ghHead: "#1a1f26",
  ghBorder: `color-mix(in srgb, ${DARK_TEXT} 11%, transparent)`,

  // Diffs and code.
  diffAddBg: "rgb(64 201 119 / 0.12)",
  diffDelBg: "rgb(250 66 62 / 0.13)",
  codeBg: "#141415",
  synKw: "#b06dff",
  synStr: "#85df7b",
  synCmt: "#7e7e84",
  synNum: "#fa994c",
  synFn: "#6dcbf4",

  // Layered shadows; a dark surface also takes a 1px highlight at its top.
  shadowCard: `0 1px 0 0 rgb(255 255 255 / 0.03) inset, 0 0 0 1px ${DARK_LINE}`,
  shadowComposer: `0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 0 0 1px ${DARK_LINE}, 0 1px 2px rgb(0 0 0 / 0.2), 0 12px 28px -16px rgb(0 0 0 / 0.55)`,
  shadowComposerFocus: `0 1px 0 0 rgb(255 255 255 / 0.05) inset, 0 0 0 1px ${DARK_LINE_STRONG}, 0 1px 2px rgb(0 0 0 / 0.25), 0 14px 32px -16px rgb(0 0 0 / 0.65)`,
  shadowPop: `0 1px 0 0 rgb(255 255 255 / 0.04) inset, 0 2px 6px -1px rgb(0 0 0 / 0.4), 0 16px 40px -12px rgb(0 0 0 / 0.7), 0 0 0 1px ${DARK_LINE_STRONG}`,
  shadowFloat: `0 1px 0 0 rgb(255 255 255 / 0.05) inset, 0 8px 24px -8px rgb(0 0 0 / 0.65), inset 0 0 0 1px ${DARK_LINE_STRONG}`,

  // The command palette: its one rule, its selected row, and a ring with a
  // deep soft shadow.
  paletteRule: `color-mix(in srgb, ${DARK_TEXT} 7%, transparent)`,
  palettePick: `color-mix(in srgb, ${DARK_TEXT} 7.5%, transparent)`,
  shadowPalette: `0 0 0 1px color-mix(in srgb, ${DARK_TEXT} 9%, transparent), inset 0 1px 0 color-mix(in srgb, ${DARK_TEXT} 4%, transparent), 0 4px 12px -4px #0000008c, 0 32px 80px -20px #000000cc`,
};

const light = {
  colorScheme: "light",
  bentoBg: "#f1f2f4",
  bentoCard: "#ffffff",
  canvas: "#ffffff",
  panel: "#f6f6f6",
  raised: "#ffffff",
  menu: "#ffffff",
  hover: "#f3f3f3",
  selected: "#ebebec",
  text: LIGHT_TEXT,
  muted: "#606163",
  faint: "#8e8f90",
  accent: LIGHT_ACCENT,
  accentSoft: "rgb(1 105 204 / 0.11)",
  green: "#00a240",
  greenSoft: "rgb(0 162 64 / 0.11)",
  red: "#ba2623",
  redSoft: "rgb(186 38 35 / 0.1)",
  warning: "#e25507",
  warningSoft: "rgb(226 85 7 / 0.1)",

  line: LIGHT_LINE,
  lineStrong: LIGHT_LINE_STRONG,
  fill: `color-mix(in srgb, ${LIGHT_TEXT} 5%, transparent)`,
  fillStrong: `color-mix(in srgb, ${LIGHT_TEXT} 9%, transparent)`,
  accentLine: `color-mix(in srgb, ${LIGHT_ACCENT} 45%, transparent)`,
  // Find in a page: every match, and the one that the reader is on.
  findMatch: `color-mix(in srgb, ${LIGHT_ACCENT} 16%, transparent)`,
  findCurrent: `color-mix(in srgb, ${LIGHT_ACCENT} 40%, transparent)`,

  mark: "rgb(255 196 0 / 0.24)",
  markOn: "rgb(255 186 0 / 0.5)",

  agentBg: "#f6f6f6",
  ghBg: "#ffffff",
  ghHead: "#f6f8fa",
  ghBorder: `color-mix(in srgb, ${LIGHT_TEXT} 13%, transparent)`,

  diffAddBg: "rgb(0 162 64 / 0.11)",
  diffDelBg: "rgb(186 38 35 / 0.1)",
  codeBg: "#f7f7f8",
  synKw: "#751ed9",
  synStr: "#008809",
  synCmt: "#7a7c80",
  synNum: "#bd5800",
  synFn: "#0071ea",

  shadowCard: `0 1px 2px rgb(27 31 42 / 0.05), 0 0 0 1px ${LIGHT_LINE}`,
  shadowComposer: `0 0 0 1px ${LIGHT_LINE}, 0 1px 2px rgb(0 0 0 / 0.06), 0 10px 26px -16px rgb(27 31 42 / 0.28)`,
  shadowComposerFocus: `0 0 0 1px ${LIGHT_LINE_STRONG}, 0 1px 2px rgb(0 0 0 / 0.06), 0 12px 28px -16px rgb(27 31 42 / 0.34)`,
  shadowPop: `0 1px 2px -1px rgb(27 31 42 / 0.12), 0 4px 12px -4px rgb(27 31 42 / 0.1), 0 18px 40px -16px rgb(27 31 42 / 0.2), 0 0 0 1px ${LIGHT_LINE_STRONG}`,
  shadowFloat: `0 1px 2px rgb(27 31 42 / 0.08), 0 10px 24px -10px rgb(27 31 42 / 0.2), inset 0 0 0 1px ${LIGHT_LINE_STRONG}`,

  paletteRule: `color-mix(in srgb, ${LIGHT_TEXT} 7%, transparent)`,
  palettePick: `color-mix(in srgb, ${LIGHT_TEXT} 7.5%, transparent)`,
  shadowPalette: `0 0 0 1px color-mix(in srgb, ${LIGHT_TEXT} 9%, transparent), 0 4px 12px -4px #1b1f2a26, 0 32px 80px -24px #1b1f2a4d`,
};

/** Every value that a theme decides. Outside a theme scope they are Med Dark's. */
export const tokens = stylex.defineVars(dark);

export const darkTheme = stylex.createTheme(tokens, dark);
export const lightTheme = stylex.createTheme(tokens, light);

/** Type families. Code keeps Paper Mono in every theme. */
export const font = stylex.defineConsts({
  ui: 'ui-sans-serif, -apple-system, BlinkMacSystemFont, system-ui, "Segoe UI", sans-serif',
  mono: '"Paper Mono", ui-monospace, SFMono-Regular, Menlo, monospace',
});

/** Scale the outer shape only. Derive an inset fill's radius by subtracting
 * its actual distance from the outer edge, including any layout border. */
export const radius = stylex.defineConsts({
  xs: "7px",
  sm: "8.4px",
  row: "8px",
  segment: "11.2px",
  menu: "12px",
  panels: "12.6px",
  md: "14px",
  lg: "16.8px",
  palette: "19.6px",
  xl: "22.4px",
  pill: "999px",
});

/** Curves: `out` for what enters, `press` for a press. */
export const ease = stylex.defineConsts({
  out: "cubic-bezier(0.23, 1, 0.32, 1)",
  press: "cubic-bezier(0.2, 0, 0, 1)",
});
