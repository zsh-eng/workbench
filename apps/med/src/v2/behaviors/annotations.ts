/** Codex Desktop wraps the selected passages and the author's comments in
 * a prompt. Only unwrap a complete envelope. A damaged one stays readable. */
export interface ResponseAnnotation {
  readonly id?: string;
  readonly text: string;
  readonly annotation?: string | null;
}

export function annotatedPrompt(text: string) {
  if (!text.startsWith("## Response annotations:")) return;
  const start = "<response-annotations>";
  const end = "</response-annotations>";
  const open = text.indexOf(start);
  if (open < 0) return;
  const close = text.indexOf(end, open + start.length);
  if (close < 0) return;
  try {
    const entries: unknown = JSON.parse(text.slice(open + start.length, close));
    if (
      !Array.isArray(entries) ||
      !entries.length ||
      !entries.every(
        (item) =>
          item &&
          typeof item.text === "string" &&
          item.text.trim() &&
          (item.annotation == null || typeof item.annotation === "string") &&
          (item.id === undefined || typeof item.id === "string"),
      )
    )
      return;
    return {
      annotations: entries as ResponseAnnotation[],
      request: text
        .slice(close + end.length)
        .trim()
        .replace(/^## My request:\s*/, ""),
    };
  } catch {
    return;
  }
}
