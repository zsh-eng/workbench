import { z } from "zod/mini";
const settings = z.object({
  keymap: z.optional(
    z.record(
      z.string().check(z.regex(/^[a-z][a-zA-Z0-9.-]{0,80}$/)),
      z.string().check(z.maxLength(90)),
    ),
  ),
  theme: z.optional(z.enum(["system", "light", "dark"])),
  tabSize: z.optional(z.literal([2, 4])),
  vim: z.optional(z.boolean()),
  fontSize: z.optional(z.int().check(z.gte(12), z.lte(26))),
  measure: z.optional(z.int().check(z.gte(42), z.lte(116))),
  lineHeight: z.optional(z.number().check(z.gte(1.25), z.lte(2.2))),
  font: z.optional(z.enum(["sans", "mono", "serif"])),
  spellcheck: z.optional(z.boolean()),
  lineNumbers: z.optional(z.boolean()),
  reading: z.optional(z.boolean()),
  wrap: z.optional(z.boolean()),
  live: z.optional(z.boolean()),
});
export type Settings = z.infer<typeof settings>;
export const defaults: Required<Settings> = {
  theme: "system",
  vim: false,
  tabSize: 2,
  fontSize: 15,
  measure: 61,
  lineHeight: 1.5,
  font: "sans",
  spellcheck: false,
  lineNumbers: false,
  wrap: true,
  reading: false,
  live: true,
  keymap: {},
};
export function validateSettings(input: unknown): Settings {
  const value = settings.parse(input);
  if (Object.keys(input as object).some((k) => !Object.hasOwn(defaults, k)))
    throw Error("Unknown workspace preference.");
  return value;
}

/** Early previews persisted the full default profile on every navigation.
 * Recognize just that typography tuple once. Keep partial preferences and
 * custom sizes intact, including any later choice of the original profile. */
export function restoreSettings(input: unknown, legacy: boolean) {
  const saved = validateSettings(input);
  if (
    legacy &&
    saved.font === "serif" &&
    saved.fontSize === 18 &&
    saved.lineHeight === 1.54 &&
    saved.measure === 75
  ) {
    delete saved.font;
    delete saved.fontSize;
    delete saved.lineHeight;
    delete saved.measure;
  }
  return { ...defaults, ...saved };
}
