/** A passage and optional comment carried by the user prompt itself. */
export interface ResponseAnnotation {
  readonly id?: string;
  readonly text: string;
  readonly annotation?: string | null;
}

export function annotatedPrompt(text: string) {
  if (text.startsWith(quotePrefix)) return t3Quotes(text);
  if (!/^#{1,2} Response annotations:/.test(text)) return;
  const start = "<response-annotations>";
  const end = "</response-annotations>";
  const open = text.indexOf(start);
  // A fenced example is part of the user's question, including its preamble.
  if (open < 0 || /^[ \t]*(?:`{3,}|~{3,})/m.test(text.slice(0, open))) return;
  // A selected passage can itself mention the tag. Prefer a separate
  // delimiter line, but also accept compact, single-line envelopes.
  const body = open + start.length;
  const line = text.indexOf("\n" + end, body);
  const close = line < 0 ? text.indexOf(end, body) : line + 1;
  if (close < 0) return;
  try {
    const entries: unknown = JSON.parse(text.slice(body, close));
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
        .replace(/^#{1,2} My request:\s*/, ""),
    };
  } catch {
    return;
  }
}

// T3 Code v1 can preserve assistant quotes as links at the head of a
// prompt. Decode the data locally. Never navigate to a source or guess
// where a quote ends in a flattened transcript.
const quotePrefix = "[Assistant quote](t3-citation://v1/";
function t3Quotes(prompt: string) {
  const annotations: ResponseAnnotation[] = [];
  let request = prompt;
  while (request.startsWith(quotePrefix)) {
    const link = /^\[Assistant quote\]\((t3-citation:\/\/v1\/[^\s)]+)\)/.exec(request);
    if (!link || link[1]!.length > 160000) return;
    const url = new URL(link[1]!);
    const params = url.searchParams;
    const text = params.get("text");
    const comment = params.get("comment");
    const start = params.get("start") ?? "";
    const end = params.get("end") ?? "";
    if (
      !/^\/[^/]+\/[^/]+\/[^/]+$/.test(url.pathname) ||
      url.hash ||
      !text?.trim() ||
      !params.has("prefix") ||
      !params.has("suffix") ||
      params.size !== (comment == null ? 5 : 6) ||
      !/^\d+$/.test(start) ||
      !/^\d+$/.test(end) ||
      !Number.isSafeInteger(Number(end)) ||
      Number(end) <= Number(start)
    )
      return;
    annotations.push({ text, annotation: comment });
    request = request.slice(link[0].length).trimStart();
  }
  return { annotations, request };
}
