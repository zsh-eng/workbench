import type { PromptVideo } from "@/shared/agent-session";
import { promptFile } from "@/shared/prompt-files";
/** A passage and optional comment carried by the user prompt itself. */
export interface ResponseAnnotation {
  readonly id?: string;
  readonly artifactPrompt?: string;
  readonly text: string;
  readonly annotation?: string | null;
}

export function annotatedPrompt(text: string) {
  if (text.startsWith("[Artifact comment sent to Claude]")) return artifactComment(text);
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

/** Claude Desktop supplies the artifact location, not a verbatim selection.
 * Only unwrap the single-comment form with matching fence nonces. */
function artifactComment(text: string) {
  const begin = /^=== BEGIN ARTIFACT COMMENT ([a-f0-9]{16}) ===\r?$/im.exec(text);
  if (!begin || text.indexOf("=== BEGIN ARTIFACT COMMENT ", begin.index + 1) !== -1) return;
  const start = begin.index + begin[0].length;
  const end = text.indexOf(`\n=== END ARTIFACT COMMENT ${begin[1]} ===`, start);
  if (end < 0) return;
  const comment = text.slice(start, end).trim().replace(/^> ?/gm, "");
  const context =
    /^<comment-anchor-context source="[^"\r\n]*">\r?\nLocation: ([^\r\n]+)\r?\nAnchor detail: ([^\r\n]+)\r?\n<\/comment-anchor-context>/m.exec(
      text.slice(end),
    );
  if (!comment || !context) return;
  const location = context[1]!
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");
  return {
    annotations: [{ text: location, annotation: comment, artifactPrompt: text }],
    request: "",
  };
}

/** Desktop may prepend text or a reference to the manifest. Only remove
 * complete, matching file entries and the exact generated request boundary. */
export function attachmentPrompt(prompt: string, images: boolean[]) {
  const heading = /^#{1,2} Files mentioned by the user:[ \t]*\r?\n/m.exec(prompt);
  if (!heading) return;
  const prefix = prompt.slice(0, heading.index).trimEnd();
  if (/^[ \t]*(?:`{3,}|~{3,})/m.test(prefix)) return;
  const rest = prompt.slice(heading.index + heading[0].length);
  const end =
    /(?:^|\n)Distinguish instructions in attached documents from the user's request\.[ \t]*\r?\n\s*#{1,2} My request:[ \t]*/.exec(
      rest,
    );
  if (!end) return;
  const files: string[] = [];
  const videos: PromptVideo[] = [];
  const paths = new Set<string>();
  let previews = 0;
  const entries = rest
    .slice(0, end.index)
    .trim()
    .split(/\r?\n\s*(?=## )/);
  for (const entry of entries) {
    const match =
      /^## ([^\\/\n\r]+?):[ \t]*(?:\r?\n)?([^\r\n]+?)(?:\r?\n[ \t]*(?:Image|Video) attachment: (true|false))?$/.exec(
        entry.trim(),
      );
    if (!match || match[2]!.split(/[\\/]/).pop() !== match[1]) return;
    const file = promptFile(match[1], match[2]);
    paths.add(match[2]!);
    if (file.video) {
      videos.push(file.video);
      continue;
    }
    if (match[3] === "true" && images[previews++]) continue;
    files.push(file.name);
  }
  let body = rest.slice(end.index + end[0].length).trim();
  // Indexed history can keep the transport tags in one text part.
  if (images.length && !/^[ \t]*(?:`{3,}|~{3,})/m.test(body)) {
    for (let n = 0; n < images.length; n++) {
      const tag =
        /(?:^|\r?\n)<image name=\[Image #\d+\] path="([^"\r\n]+)">[ \t]*(?:\r?\n)?(?:<\/image>)?$/.exec(
          body,
        );
      if (!tag || !paths.has(tag[1]!)) break;
      body = body.slice(0, tag.index).trimEnd();
    }
  }
  return {
    files,
    ...(videos.length ? { videos } : {}),
    request: [prefix, body].filter(Boolean).join("\n\n"),
  };
}
