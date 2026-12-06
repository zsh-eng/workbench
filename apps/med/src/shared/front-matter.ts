const FIELD = /^([A-Za-z][\w-]*):(?:[ \t]+(.*))?$/;
/** The most lines that the fields at the start of a file take. */
const MOST_FIELD_LINES = 64;

/**
 * The fields at the start of a file, between two lines of `---`: one
 * `name: value` a line, as a review file names its repository and its
 * commits. `lines` is how many lines they take, with the two of `---`. A file
 * that starts with a rule and then has prose has none: a blank line, a
 * heading and an address (`http://…`) are not fields.
 */
export function frontMatter(
  markdown: string,
): { fields: Record<string, string>; lines: number } | undefined {
  if (!/^---[ \t]*\r?\n/.test(markdown)) return undefined;
  const lines = markdown.split(/\r?\n/, MOST_FIELD_LINES + 2);
  const fields: Record<string, string> = {};
  for (let at = 1; at < lines.length; at++) {
    const line = lines[at]!;
    if (/^(?:---|\.\.\.)[ \t]*$/.test(line))
      return Object.keys(fields).length > 0 ? { fields, lines: at + 1 } : undefined;
    const field = FIELD.exec(line);
    if (field) fields[field[1]!] = (field[2] ?? "").trim().replace(/^(["'])(.*)\1$/, "$2");
    // A list and a value on more lines are of a field; other words are prose.
    else if (!/^(?:[ \t]+\S|- )/.test(line)) return undefined;
  }
  return undefined;
}
