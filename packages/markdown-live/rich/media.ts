import type { LiveApi } from "../live";
import { localTarget, type Reference } from "./links";
import { element, icon, noteExcerpt } from "./render";

const types: Record<string, string> = {
  svg: "image/svg+xml",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
  jpeg: "image/jpeg",
  jpg: "image/jpeg",
  gif: "image/gif",
  bmp: "image/bmp",
  heic: "image/heic",
  tiff: "image/tiff",
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  ogg: "audio/ogg",
  flac: "audio/flac",
  wav: "audio/wav",
};

// A native preview may rasterize only the exact local image that this
// renderer mounted. A matching URL scheme or CSS class is not provenance.
const blockImages = new WeakMap<HTMLImageElement, string>();
export function localBlockImage(image: HTMLImageElement) {
  const url = blockImages.get(image);
  return !!url && image.src === url && image.currentSrc === url;
}

export function mountEmbed(
  host: HTMLElement,
  api: LiveApi,
  ref: Reference,
  block: boolean,
  signal: AbortSignal,
  measure: () => void,
) {
  const canOpen = localTarget(ref.target);
  const label = ref.label || ref.target;
  const heading = (name: string, kind: "note" | "file") => {
    const el = element("span", "dm-attachment");
    el.append(icon(kind), element("span", "", name));
    return el;
  };
  host.replaceChildren(heading(label, "file"));
  if (!canOpen) {
    host.title = "External resource hidden";
    host.classList.add("dm-unavailable");
    return;
  }

  // Reserve known dimensions synchronously on first paint. A later path
  // lookup can return a different image, or acquire or lose a size hint.
  function showImage(image?: HTMLImageElement) {
    const frame = api.imageFrame?.(ref.target, ref.syntax);
    if (frame) {
      const w = ref.width || frame.width,
        h = ref.height ?? (w * frame.height) / frame.width;
      const ratio = w + " / " + h;
      const space =
        host.querySelector<HTMLElement>(".dm-image-frame") ?? element("span", "dm-image-frame");
      if (space.firstChild === image && space.style.aspectRatio === ratio) return;
      space.style.aspectRatio = ratio;
      space.style.width = w + "px";
      if (ref.width) space.dataset.fixed = "";
      if (image && space.firstChild !== image) space.replaceChildren(image);
      if (space.parentNode !== host) host.replaceChildren(space);
    } else if (image && host.firstChild !== image) host.replaceChildren(image);
    else return;
    if (image) measure();
  }
  showImage();
  let currentURL: string | undefined;
  let generation = 0,
    previous: { digest: string; type: string } | string | undefined;
  let timer: number | undefined;
  const revoke = () => {
    if (currentURL) {
      host.querySelector<HTMLMediaElement>("audio,video")?.pause();
      URL.revokeObjectURL(currentURL);
    }
    currentURL = undefined;
  };
  const missing = () => {
    revoke();
    previous = undefined;
    host.replaceChildren(heading(label, "file"));
    host.title = "Local file unavailable";
    host.classList.add("dm-unavailable");
    measure();
  };
  async function refresh() {
    const ticket = generation;
    const expired = () => signal.aborted || ticket !== generation;
    try {
      const result = await api.embed(ref.target, ref.syntax);
      if (expired()) return;
      if (!result) {
        missing();
        return;
      }
      let body: HTMLElement, objectURL: string | undefined;
      if ("text" in result) {
        if (previous === result.text && host.title === result.name) return;
        body = heading(result.name, "note");
        if (block) {
          const note = element("div", "dm-note-embed");
          note.append(body, await noteExcerpt(result.text, api));
          if (expired()) return;
          body = note;
        }
        previous = result.text;
      } else {
        const suffix = result.name.split(".").pop()?.toLowerCase() ?? "";
        const type = Object.hasOwn(types, suffix)
          ? types[suffix]
          : Object.values(types).includes(result.type)
            ? result.type
            : "";
        // A checkpoint elsewhere can change link resolution. Compare the
        // immutable asset before reading its bytes or replacing a playing node.
        if (
          typeof previous === "object" &&
          previous.digest === result.digest &&
          previous.type === type &&
          (currentURL || host.title === result.name)
        ) {
          if (host.title !== result.name) host.title = result.name;
          const image = host.querySelector("img");
          if (image) showImage(image);
          return;
        }
        if (!type || (!block && !type.startsWith("image/"))) body = heading(result.name, "file");
        else {
          const content = await result.load();
          if (expired()) return;
          // Local SVGs are image documents, never executable inline markup.
          const media = type.startsWith("image/")
            ? element("img")
            : type.startsWith("video/")
              ? element("video")
              : element("audio");
          const loaded = content.type === type ? content : content.slice(0, content.size, type);
          objectURL = URL.createObjectURL(loaded);
          if (media instanceof HTMLImageElement) {
            if (block) blockImages.set(media, objectURL);
            media.alt = label;
            media.decoding = "async";
            if (ref.width) media.width = ref.width;
            if (ref.height) media.height = ref.height;
            media.onload = measure;
            if (api.preview) {
              media.setAttribute("role", "button");
              media.setAttribute("aria-label", "View " + label);
              media.setAttribute("aria-haspopup", "dialog");
              media.draggable = false;
              media.tabIndex = 0;
              media.onmousedown = (e) => {
                if (e.button === 0) e.preventDefault();
              };
              media.onclick = (e) => {
                if (
                  e.altKey ||
                  e.ctrlKey ||
                  e.metaKey ||
                  window.getSelection()?.isCollapsed === false
                )
                  return;
                e.stopPropagation();
                e.preventDefault();
                if (!signal.aborted) api.preview?.(media, loaded, host.title);
              };
              media.onkeydown = (e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  e.stopPropagation();
                  if (!signal.aborted) api.preview?.(media, loaded, host.title);
                }
              };
            }
          } else {
            media.controls = true;
            media.preload = "metadata";
            media.onloadedmetadata = measure;
          }
          media.onerror = () => {
            if (!signal.aborted && currentURL === objectURL) missing();
          };
          media.src = objectURL;
          body = media;
        }
        previous = { digest: result.digest, type };
      }
      revoke();
      currentURL = objectURL;
      host.classList.remove("dm-unavailable");
      host.title = result.name;
      if (body instanceof HTMLImageElement) showImage(body);
      else {
        host.replaceChildren(body);
        measure();
      }
    } catch {
      if (!expired()) missing();
    }
  }
  const unsubscribe = api.invalidate?.(() => {
    // Discard in-flight results before the debounce so old bytes cannot
    // land in a frame resolved against the new path.
    generation++;
    window.clearTimeout(timer);
    timer = window.setTimeout(() => {
      void refresh();
    }, 160);
  });
  signal.addEventListener(
    "abort",
    () => {
      unsubscribe?.();
      window.clearTimeout(timer);
      revoke();
    },
    { once: true },
  );
  void refresh();
}
