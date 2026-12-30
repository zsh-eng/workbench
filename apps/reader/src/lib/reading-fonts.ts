/**
 * The reading fonts offered in Appearance → Type.
 *
 * Each font has one CSS font-family list. The pagination worker measures text
 * in exactly that list and the page renders the same list, so line breaks
 * agree. A list follows Pretext's rules for accurate measurement:
 *
 * - Name each family and end with a generic family.
 * - A bundled family (`@fontsource`) is imported in `main.tsx` for the page
 *   and in `pagination-v2/worker/fonts.ts` for the worker, with the same
 *   subsets and weights.
 */

export const READING_FONT_IDS = [
  "lora",
  "iowan",
  "garamond",
  "monospace",
  "system",
  "seravek",
  "source-sans",
  "atkinson",
] as const;

export type FontFamily = (typeof READING_FONT_IDS)[number];

export interface ReadingFont {
  id: FontFamily;
  /** The name in Appearance → Type. */
  label: string;
  /** What the face is, in a few words. */
  description: string;
  /** The font-family list the worker measures and the page renders. */
  stack: string;
}

const SOURCE_SANS = '"Source Sans 3"';

const READING_FONTS: readonly ReadingFont[] = [
  {
    id: "lora",
    label: "Lora",
    description: "A contemporary serif with calligraphic roots",
    stack: '"Lora", Georgia, serif',
  },
  {
    id: "iowan",
    label: "Iowan",
    description: "Apple Books’ old-style serif",
    stack: '"Iowan Old Style", "Palatino Linotype", serif',
  },
  {
    id: "garamond",
    label: "Garamond",
    description: "A Renaissance book face",
    stack: '"EB Garamond", Garamond, serif',
  },
  {
    id: "monospace",
    label: "Mono",
    description: "A typewriter face",
    stack: '"Courier New", Menlo, Monaco, monospace',
  },
  {
    id: "system",
    label: "System",
    description: "Your device’s interface font",
    stack: "system-ui, sans-serif",
  },
  {
    id: "seravek",
    label: "Seravek",
    description: "Apple Books’ humanist sans",
    stack: `Seravek, ${SOURCE_SANS}, sans-serif`,
  },
  {
    id: "source-sans",
    label: "Source Sans",
    description: "Adobe’s open humanist sans, bundled",
    stack: `${SOURCE_SANS}, sans-serif`,
  },
  {
    id: "atkinson",
    label: "Atkinson",
    description: "Atkinson Hyperlegible Next, for the clearest letters",
    stack: '"Atkinson Hyperlegible Next", sans-serif',
  },
];

const READING_FONTS_BY_ID = new Map(READING_FONTS.map((font) => [font.id, font]));

export function isReadingFontId(value: unknown): value is FontFamily {
  return READING_FONTS_BY_ID.has(value as FontFamily);
}

// A browser can hide an installed face. FontFaceSet.check also succeeds
// when there is no such family. Compare against one known fallback locally,
// only when listing the choices or opening a book set in Seravek.
let seravekAvailable: boolean | undefined;
function hasSeravek(): boolean {
  if (seravekAvailable !== undefined) return seravekAvailable;
  if (typeof document === "undefined") return false;
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) return false;
  const sample = "Wimble iii WWW";
  ctx.font = "24px monospace";
  const fallback = ctx.measureText(sample).width;
  ctx.font = "24px Seravek, monospace";
  seravekAvailable = ctx.measureText(sample).width !== fallback;
  return seravekAvailable;
}

export function getReadingFonts(): readonly ReadingFont[] {
  return hasSeravek() ? READING_FONTS : READING_FONTS.filter((font) => font.id !== "seravek");
}

export function getReadingFont(id: FontFamily): ReadingFont {
  // Keep a saved Seravek ID intact if the device can no longer draw it.
  return READING_FONTS_BY_ID.get(id === "seravek" && !hasSeravek() ? "source-sans" : id)!;
}

/**
 * A saved font, or the nearest current one. Earlier builds offered Inter and
 * the generic families, which these replace.
 */
export function toReadingFontId(value: unknown, fallback: FontFamily): FontFamily {
  if (isReadingFontId(value)) return value;
  if (value === "inter" || value === "sans-serif") return "system";
  if (value === "serif") return "garamond";
  return fallback;
}
