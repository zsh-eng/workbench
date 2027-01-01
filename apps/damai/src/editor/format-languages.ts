export const parsers = new Map([
  ["javascript", "js"],
  ["typescript", "ts"],
  ["md", "markdown"],
  ["yml", "yaml"],
]);
for (const language of [
  "js",
  "jsx",
  "mjs",
  "cjs",
  "ts",
  "tsx",
  "mts",
  "cts",
  "json",
  "jsonc",
  "json5",
  "css",
  "scss",
  "less",
  "html",
  "markdown",
  "yaml",
])
  parsers.set(language, language);
