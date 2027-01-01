import { fileLabel, promptFile } from "../shared/prompt-files";
import { mediaType } from "../shared/media";
import { agentExchange } from "../shared/agent-session";
import { readSpan } from "./agent-transcripts";
import { constants } from "node:fs";
import { MAX_PROMPT_IMAGE_BYTES, PROMPT_IMAGE_TYPES } from "../shared/agent-inbox";
import type { ContentBlock } from "../shared/agent-session";
import { basename } from "node:path";
import { stat, realpath, open as openFile } from "node:fs/promises";
import { desktopAgyPrefix } from "../shared/found-sessions";
import { encodeInlineQuote } from "../shared/inline-quote";
import { join } from "node:path";
import type { SessionEvent, SessionUpdate, ToolKind } from "../shared/agent-session";
import { HEAD_BYTES, readEdge } from "./session-index";

// What Med reads of an Antigravity conversation without a process: its
// transcript, which `agy` writes under ~/.gemini/antigravity-cli. Med runs
// agy through its ACP server (`agy acp`, owned-sessions.ts); the transcript
// gives the title of a conversation that runs elsewhere, and the history of
// one that Med continues while agy's own process still has it open.
//
// Step shapes are agy 1.4.10's and 1.5.14's; Google publishes no schema.

/** The end of a transcript that a continued conversation shows. */
const MAX_HISTORY_BYTES = 4 * 1024 * 1024;

type Json = Record<string, any>;
const record = (value: unknown): Json | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : undefined;

const KINDS: Record<string, ToolKind> = {
  run_command: "execute",
  view_file: "read",
  list_dir: "read",
  grep_search: "search",
  find_by_name: "search",
  search_web: "fetch",
  read_url_content: "fetch",
  write_to_file: "edit",
  replace_file_content: "edit",
  multi_replace_file_content: "edit",
  sed_file: "edit",
};

function argument(value: unknown) {
  if (typeof value !== "string") return;
  if (value.startsWith('"')) {
    try {
      const parsed = JSON.parse(value);
      if (typeof parsed === "string") return parsed;
    } catch {
      /* Plain text */
    }
  }
  return value;
}

/** A tool call's title and input, from agy's `tool_info`. */
function toolOf(info: Json | undefined, name: string) {
  const parameters = record(info?.parameters) ?? {};
  const unquote = (value: unknown) =>
    typeof value === "string" ? value.replace(/^"([\s\S]*)"$/, "$1") : undefined;
  const command = unquote(parameters.CommandLine);
  const path =
    unquote(parameters.AbsolutePath) ??
    unquote(parameters.TargetFile) ??
    unquote(parameters.DirectoryPath) ??
    unquote(parameters.SearchPath);
  const summary = unquote(parameters.toolSummary);
  const title =
    command ??
    (name === "invoke_subagent"
      ? (unquote(parameters.Role) ?? "Subagent")
      : `${summary ?? name.replaceAll("_", " ")}${path ? ` ${path}` : ""}`);
  return {
    title: title.split("\n")[0]!.slice(0, 300),
    kind: KINDS[name] ?? ("other" as ToolKind),
    ...(command ? { rawInput: { command } } : {}),
  };
}

/** Antigravity writes one placeholder per selection and supplies its
 * contents separately. Never put the rest of the metadata into the prompt. */
function requestText(content: string, replies: string[] = []) {
  const match = /<USER_REQUEST>\r?\n?([\s\S]*?)\r?\n?<\/USER_REQUEST>/.exec(content);
  if (!match)
    return content
      .split("<ADDITIONAL_METADATA>", 1)[0]!
      .replace(/^<USER_REQUEST>\s*/, "")
      .trimEnd();
  const request = match[1]!;
  if (!request.includes("@[Quote]")) return request;
  const rest = content.slice(match.index + match[0].length);
  const metadata = /^\s*<ADDITIONAL_METADATA>\r?\n([\s\S]*?)\r?\n<\/ADDITIONAL_METADATA>/.exec(
    rest,
  )?.[1];
  if (!metadata) return request;
  const blocks = metadata.split(/^(@\[[^\r\n]*?\] is a [^\r\n]+:)\r?\n/m);
  const quotes: string[] = [];
  for (let i = 1; i < blocks.length; i += 2) {
    if (blocks[i] !== "@[Quote] is a [Text Block]:") continue;
    // Metadata can also contain environment context after the last block.
    // Accept a selection only if a displayed answer contains the whole block.
    const selection = blocks[i + 1]?.trim();
    if (!selection || !replies.some((reply) => reply.includes(selection))) return request;
    const encoded = encodeInlineQuote(selection);
    if (!encoded) return request;
    quotes.push(encoded);
  }
  if (quotes.length !== request.split("@[Quote]").length - 1) return request;
  let index = 0;
  return request.replaceAll("@[Quote]", () => quotes[index++]!);
}

/** Where agy keeps a conversation's transcript. */
export const agyTranscript = (home: string, id: string) =>
  join(
    home,
    ".gemini",
    "antigravity-cli",
    "brain",
    id,
    ".system_generated",
    "logs",
    "transcript.jsonl",
  );

/**
 * Reads an agy transcript (`brain/<id>/.system_generated/logs/transcript.jsonl`)
 * of a conversation that Med did not start. It holds the requests, the
 * replies, and the tool calls; their results follow as their own steps.
 */
function createTranscriptReader(prefix: string) {
  const open: string[] = [];
  const replies: string[] = [];
  return (line: string, media: ContentBlock[] = [], fallback?: string): SessionUpdate[] => {
    let step: Json | undefined;
    try {
      step = record(JSON.parse(line));
    } catch {
      return [];
    }
    if (!step) return [];
    const id = `${prefix}-${step.step_index ?? fallback}`;
    const content = typeof step.content === "string" ? step.content : "";
    if (step.type === "USER_INPUT")
      return [
        {
          sessionUpdate: "user_message_chunk",
          content: { type: "text", text: requestText(content, replies) },
          ...((Number.isInteger(step.step_index) || media.length) && { messageId: id }),
        },
        ...media.map((block) => ({
          sessionUpdate: "user_message_chunk" as const,
          content: block,
          messageId: id,
        })),
      ];
    if (step.type === "PLANNER_RESPONSE") {
      if (content.trim()) replies.push(content);
      const updates: SessionUpdate[] = [];
      if (content.trim())
        updates.push({
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: content },
          messageId: id,
        });
      for (const [index, call] of (Array.isArray(step.tool_calls)
        ? step.tool_calls
        : []
      ).entries()) {
        const name = String(record(call)?.name ?? "tool");
        const callId = `${id}-${index}`;
        open.push(callId);
        updates.push({
          sessionUpdate: "tool_call",
          toolCallId: callId,
          status: "in_progress",
          ...toolOf({ parameters: record(call)?.args }, name),
          _meta: {
            med: {
              tool: name,
              ...(name === "send_message" && {
                exchange: agentExchange(
                  "to",
                  argument(record(call)?.args?.Recipient) ?? "agent",
                  argument(record(call)?.args?.Message),
                ),
              }),
            },
          },
        });
      }
      return updates;
    }
    // Any other step is the result of the oldest call that waits.
    const callId = open.shift();
    if (!callId) return [];
    return [
      {
        sessionUpdate: "tool_call_update",
        toolCallId: callId,
        status: step.status === "ERROR" ? "failed" : "completed",
        ...(content || step.error
          ? {
              content: [
                {
                  type: "content" as const,
                  content: {
                    type: "text" as const,
                    text: String(step.error ?? content).slice(0, 4000),
                  },
                },
              ],
            }
          : {}),
      },
    ];
  };
}

/** The first request of an agy conversation, as its title. */
export async function agyTitle(home: string, id: string) {
  const { lines } = await readEdge(agyTranscript(home, id), "head", HEAD_BYTES).catch(() => ({
    lines: [] as string[],
  }));
  for (const line of lines) {
    try {
      const step = record(JSON.parse(line));
      if (step?.type === "USER_INPUT" && typeof step.content === "string")
        return requestText(step.content).trim().split("\n")[0]!.slice(0, 200);
    } catch {
      /* Not a step. */
    }
  }
  return undefined;
}

/** A conversation's history from agy's transcript, for a session that Med
 * continues: it shows before Med's own turns. */
export async function agyHistory(home: string, id: string): Promise<SessionUpdate[]> {
  const path = agyTranscript(home, id);
  const { lines } = await readEdge(path, "tail", MAX_HISTORY_BYTES).catch(() => ({
    lines: [] as string[],
  }));
  const read = createTranscriptReader(id);
  return lines.flatMap((line) => read(line));
}

// Only the generated uploads of this one Desktop conversation. Recheck
// the canonical path on each range request, including after registration changes.
export async function desktopVideoRoot(home: string, id: string, name: string) {
  const uuid = id.slice(desktopAgyPrefix.length);
  if (
    !id.startsWith(desktopAgyPrefix) ||
    !/^[a-f0-9-]{36}$/i.test(uuid) ||
    !/^media_[\da-f_]+\.[a-z0-9]+$/i.test(name) ||
    mediaType(name)?.kind !== "video"
  )
    return;
  const dir = join(await realpath(home), ".gemini", "antigravity", "brain", uuid, ".user_uploaded");
  const path = join(dir, name);
  if ((await realpath(path).catch(() => null)) !== path) return;
  return dir;
}

// Only the current Desktop conversation's own uploaded raster files.
// A transcript cannot turn other local paths or remote URLs into previews.
function desktopUploads(root: string, uuid: string) {
  let budget = 12 * 1024 * 1024;
  let remaining = 24;
  return async (item: Json): Promise<ContentBlock> => {
    if (typeof item?.uri === "string" && !PROMPT_IMAGE_TYPES.includes(item.mime_type)) {
      const name = basename(item.uri);
      const label = fileLabel(item.name ?? item.filename, fileLabel(item.uri));
      if (
        item.uri === join(root, uuid, ".user_uploaded", name) &&
        /^media_[\da-f_]+\.[a-z0-9]+$/i.test(name) &&
        mediaType(name)?.kind === "video"
      )
        return promptFile(label, name);
      return promptFile(label);
    }
    const unavailable: ContentBlock = {
      type: "resource_link",
      uri: "",
      name: fileLabel(item?.name ?? item?.filename ?? item?.uri, "Attachment unavailable"),
    };
    if (
      typeof item?.uri !== "string" ||
      !PROMPT_IMAGE_TYPES.includes(item.mime_type) ||
      remaining-- <= 0 ||
      budget <= 0
    )
      return unavailable;
    const name = basename(item.uri);
    const path = join(root, uuid, ".user_uploaded", name);
    if (item.uri !== path || !/^media_[\da-f_]+\.(?:jpe?g|png|webp|gif)$/i.test(name))
      return unavailable;
    try {
      if ((await realpath(path)) !== join(await realpath(root), uuid, ".user_uploaded", name))
        return unavailable;
      const handle = await openFile(
        path,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        const info = await handle.stat();
        if (
          !info.isFile() ||
          info.nlink !== 1 ||
          !info.size ||
          info.size > Math.min(MAX_PROMPT_IMAGE_BYTES, budget)
        )
          return unavailable;
        budget -= info.size;
        const bytes = Buffer.alloc(info.size);
        const { bytesRead } = await handle.read(bytes, 0, info.size, 0);
        if (bytesRead !== info.size) return unavailable;
        return { type: "image", mimeType: item.mime_type, data: bytes.toString("base64") };
      } finally {
        await handle.close();
      }
    } catch {
      return unavailable;
    }
  };
}

/** Desktop history is a read-only snapshot, separate from agy CLI sessions. */
export async function desktopPage(
  home: string,
  id: string,
  before = Number.MAX_SAFE_INTEGER,
  all = false,
): Promise<{ events: SessionEvent[]; start: number }> {
  const empty = { events: [], start: 0 };
  const uuid = id.slice(desktopAgyPrefix.length);
  if (!/^[a-f0-9-]{36}$/i.test(uuid)) return empty;
  const root = join(home, ".gemini", "antigravity", "brain");
  const path = join(root, uuid, ".system_generated", "logs", "transcript.jsonl");
  try {
    if (
      (await realpath(path)) !==
      join(await realpath(root), uuid, ".system_generated", "logs", "transcript.jsonl")
    )
      return empty;
    const info = await stat(path);
    if (!info.isFile()) return empty;
    const end = Math.min(info.size, before);
    const { lines, first: start } = await readSpan(path, all ? 0 : end - MAX_HISTORY_BYTES, end);
    const read = createTranscriptReader(id);
    const events: SessionEvent[] = [];
    const upload = desktopUploads(root, uuid);
    for (const [index, line] of lines.entries()) {
      let step: Json | undefined;
      try {
        step = record(JSON.parse(line));
      } catch {
        continue;
      }
      if (!step) continue;
      const media: ContentBlock[] = [];
      if (step.type === "USER_INPUT" && Array.isArray(step.media)) {
        for (const item of step.media.slice(0, 24)) media.push(await upload(item));
      }
      const at = Date.parse(step.created_at) || 0;
      for (const update of read(line, media, `page-${start}-${index}`)) events.push({ at, update });
    }
    return { events, start };
  } catch {
    return empty;
  }
}
