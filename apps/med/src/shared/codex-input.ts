import { promptFile } from "./prompt-files";
import type { ContentBlock } from "./agent-session";
import { promptImageSchema } from "./agent-inbox";

type Part = {
  type?: unknown;
  text?: unknown;
  image_url?: unknown;
  filename?: unknown;
  file_data?: unknown;
  video_url?: unknown;
  data?: unknown;
  mime_type?: unknown;
  url?: unknown;
  path?: unknown;
  name?: unknown;
};
const isImage = (part: Part | undefined) =>
  part?.type === "input_image" || part?.type === "image" || part?.type === "localImage";
const wrapper = /^<image name=\[Image #\d+\] path="([^"\r\n]+)">$/;

/** Both rollout records and indexed userMessage items. Keep text fragments
 * together, but remove Desktop's paired transport tags around an actual image. */
export function codexInput(parts: Part[], indexed = false): ContentBlock[] {
  const media: ContentBlock[] = [];
  const fragments: string[] = [];
  let budget = 16 * 1024 * 1024;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) continue;
    if (
      typeof part.type === "string" &&
      /^(?:input_file|input_video|video|localVideo|file|localFile|document|attachment)$/.test(
        part.type,
      )
    ) {
      const clip = promptFile(
        part.filename ?? part.name,
        part.path,
        part.file_data ?? part.video_url ?? part.url ?? part.data,
        part.mime_type,
      );
      media.push(clip);
    } else if (isImage(part)) {
      const value = part.image_url ?? part.url;
      const prefix = typeof value === "string" && /^data:(image\/[\w+-]+);base64,/.exec(value);
      if (prefix && typeof value === "string" && value.length <= budget) {
        const data = value.slice(prefix[0].length);
        const image = data && promptImageSchema.safeParse({ mimeType: prefix[1], data });
        if (image && image.success) {
          budget -= value.length;
          media.push({ type: "image", ...image.data });
          continue;
        }
      }
      media.push(promptFile(typeof part.path === "string" ? part.path : "Image unavailable"));
    } else if (part.type === "localAudio" || part.type === "audio" || part.type === "mention") {
      media.push(
        promptFile(
          typeof part.name === "string"
            ? part.name
            : typeof part.path === "string"
              ? part.path
              : part.type === "mention"
                ? "Mention"
                : "Audio",
        ),
      );
    } else if (typeof part.text === "string") {
      if (wrapper.test(part.text) && isImage(parts[i + 1]) && parts[i + 2]?.text === "</image>")
        continue;
      const before = parts[i - 2]?.text;
      if (
        part.text === "</image>" &&
        isImage(parts[i - 1]) &&
        typeof before === "string" &&
        wrapper.test(before)
      )
        continue;
      fragments.push(part.text);
    }
  }
  const body = fragments.join(indexed ? "\n" : "");
  if (body.trim()) media.unshift({ type: "text", text: indexed ? body.slice(0, 65536) : body });
  return media;
}
