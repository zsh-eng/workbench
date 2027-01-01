import type { ContentBlock, PromptVideo } from "./agent-session";
import { mediaType } from "./media";

export function fileLabel(value: unknown, fallback = "Attachment") {
  if (typeof value === "string" && /^(?:[a-z][\w+.-]*:|\/\/)/i.test(value)) {
    if (!/^(https?:\/\/|file:\/\/)/i.test(value)) return fallback;
    try {
      value = new URL(value).pathname;
    } catch {
      return fallback;
    }
  }
  return (
    (typeof value === "string" &&
      value
        .split(/[\\/]/)
        .pop()
        ?.split(/[?#]/, 1)[0]
        ?.replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, 256)) ||
    fallback
  );
}

// A stored URL is never a browser source. Paths are re-authorized by the
// session video route. Keep single embedded events under the 4 MiB SSE cap.
export function promptFile(
  label: unknown,
  path?: unknown,
  value?: unknown,
  type?: unknown,
): Extract<ContentBlock, { type: "resource_link" }> {
  const name = fileLabel(label, fileLabel(path));
  let video: PromptVideo | undefined;
  if (typeof value === "string" && value.length <= 3 * 1024 * 1024) {
    const prefix = /^data:(video\/[\w.+-]+);base64,/.exec(value);
    const data = prefix ? value.slice(prefix[0].length) : value;
    const mime = prefix?.[1] ?? type;
    if (
      typeof mime === "string" &&
      /^video\/(mp4|webm|quicktime|ogg|x-matroska)$/.test(mime) &&
      data.length % 4 === 0 &&
      /^[A-Za-z0-9+/]+=*$/.test(data) &&
      !data.includes("===")
    )
      video = { name, data, mime };
  }
  if (
    !video &&
    typeof path === "string" &&
    path.length <= 4096 &&
    !/^(?:[a-z][\w+.-]*:|\/\/)|[\\\0\r\n]/i.test(path) &&
    path.includes(".") &&
    mediaType(path)?.kind === "video"
  )
    video = { name, path };
  return { type: "resource_link", name, uri: "", ...(video && { video }) };
}
