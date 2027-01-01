import type { ContentBlock } from "./agent-session";
import { promptImageSchema } from "./agent-inbox";

// A transcript is data, never permission to open a path or request a URL.
export function attachment(name: string): ContentBlock {
  return {
    type: "resource_link",
    name: name.split(/[\\/]/).pop()?.slice(0, 256) || "Attachment",
    uri: "",
  };
}

type Part = {
  type?: unknown;
  text?: unknown;
  image_url?: unknown;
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
    if (isImage(part)) {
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
      media.push(attachment(typeof part.path === "string" ? part.path : "Image unavailable"));
    } else if (part.type === "localAudio" || part.type === "audio" || part.type === "mention") {
      media.push(
        attachment(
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
