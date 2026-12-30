import { useState, useSyncExternalStore, type ClipboardEvent, type DragEvent } from "react";
import {
  MAX_PROMPT_IMAGE_BYTES,
  PROMPT_IMAGE_TYPES,
  promptImageSchema,
  type PromptImage,
} from "@/shared/agent-inbox";

// One write per image. Text, retry copies and sidebar rows only carry IDs.
// A reply belongs to this tab. New Thread drafts survive closing the app.
export type PictureScope = "task" | "reply";
type Picture =
  | { state: "reading" }
  | { state: "failed" | "missing" }
  | { state: "ready"; image: PromptImage; saved: boolean };
const prefix = "med:v2:picture:";
// Keep tab-private reply data separate even if two records contain the same ID.
const caches = { reply: new Map<string, Picture>(), task: new Map<string, Picture>() };
const listeners = new Set<() => void>();
let revision = 0;
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
function changed() {
  revision++;
  for (const notify of listeners) notify();
}

export function refreshTaskImage(key: string | null) {
  if (!key?.startsWith(prefix)) return;
  caches.task.delete(key.slice(prefix.length));
  changed();
}

const version = () => revision;
const area = (scope: PictureScope) => (scope === "reply" ? sessionStorage : localStorage);
const maxImages = 10;
export const imageAccept = PROMPT_IMAGE_TYPES.join(",");

function load(scope: PictureScope, id: string): Picture {
  const cache = caches[scope];
  const known = cache.get(id);
  if (known) return known;
  try {
    const saved = area(scope).getItem(prefix + id);
    if (saved) {
      const image = promptImageSchema.parse(JSON.parse(saved));
      const result = { state: "ready" as const, image, saved: true };
      cache.set(id, result);
      return result;
    }
  } catch {
    /* If a draft outlived its images, never send it silently. */
  }
  return { state: "missing" };
}

/** Removal or confirmed delivery wins even over an unfinished file read. */
export function forgetImages(scope: PictureScope, ids: readonly string[] | undefined) {
  for (const id of ids ?? []) {
    caches[scope].delete(id);
    try {
      area(scope).removeItem(prefix + id);
    } catch {
      /* The storage area can be disabled. */
    }
  }
}
export function promptImages(scope: PictureScope, ids: readonly string[] | undefined) {
  return (ids ?? []).map((id) => {
    const entry = load(scope, id);
    if (entry.state !== "ready") throw new Error("Reattach the missing image before sending.");
    return entry.image;
  });
}

/** An acknowledged queue entry only keeps a bounded in-memory copy.
 * If the user recalls it into a new draft, give it fresh attachment IDs. */
export function restorePictures(images: readonly PromptImage[]) {
  return images.map((image) => {
    const id = crypto.randomUUID();
    caches.reply.set(id, { state: "ready", image, saved: false });
    try {
      sessionStorage.setItem(prefix + id, JSON.stringify(image));
      caches.reply.set(id, { state: "ready", image, saved: true });
    } catch {
      /* The preview explains that it lasts until reload. */
    }
    return id;
  });
}

function read(scope: PictureScope, file: File, referenced?: (id: string) => boolean) {
  const cache = caches[scope];
  const id = crypto.randomUUID();
  const reader = new FileReader();
  cache.set(id, { state: "reading" });
  reader.onloadend = () => {
    if (!cache.has(id)) return;
    const data = typeof reader.result === "string" ? reader.result.split(",")[1] : undefined;
    if (!data) cache.set(id, { state: "failed" });
    else {
      const image = { mimeType: file.type as PromptImage["mimeType"], data };
      let saved = false;
      try {
        // A different window may have discarded this task before the
        // reader finishes. Never leave a screenshot without a draft.
        if (!referenced || referenced(id)) {
          area(scope).setItem(prefix + id, JSON.stringify(image));
          if (referenced && !referenced(id)) area(scope).removeItem(prefix + id);
          else saved = true;
        }
      } catch {
        /* The image remains usable even if it exceeds the storage quota. */
      }
      cache.set(id, { state: "ready", image, saved });
    }
    changed();
  };
  reader.readAsDataURL(file);
  return id;
}

export function usePromptImages(
  scope: PictureScope,
  ids: readonly string[] = [],
  edit?: (ids: string[]) => void,
  disabled = false,
  referenced?: (id: string) => boolean,
) {
  useSyncExternalStore(subscribe, version);
  const [issue, setIssue] = useState<{ ids: readonly string[]; message: string }>();
  const images = ids.map((id) => ({ id, ...load(scope, id) }));
  const blocked = images.some((image) => image.state !== "ready");
  const temporary = images.some((image) => image.state === "ready" && !image.saved);
  const add = (files: File[]) => {
    if (!edit || disabled) return;
    const supported = files.filter(
      (file) =>
        PROMPT_IMAGE_TYPES.some((type) => type === file.type) &&
        file.size > 0 &&
        file.size <= MAX_PROMPT_IMAGE_BYTES,
    );
    const added = supported
      .slice(0, maxImages - ids.length)
      .map((file) => read(scope, file, referenced));
    const next = added.length ? [...ids, ...added] : ids;
    if (added.length) edit([...next]);
    const message =
      supported.length < files.length
        ? "Use PNG, JPEG, GIF or WebP images up to 5 MB each."
        : added.length < supported.length
          ? "Attach up to 10 images per message."
          : "";
    setIssue(message ? { ids: next, message } : undefined);
  };
  function attach(files: FileList) {
    if (!files.length || !edit) return false;
    add([...files]);
    return true;
  }
  const problem = images.some((image) => image.state === "missing" || image.state === "failed")
    ? "Image unavailable. Remove it or attach it again."
    : issue && issue.ids.join() === ids.join()
      ? issue.message
      : temporary
        ? "This image is available until reload only."
        : undefined;
  return {
    images,
    blocked,
    temporary,
    problem,
    add,
    disabled,
    dismiss: () => setIssue(undefined),
    remove(id: string) {
      if (!edit || disabled) return;
      edit(ids.filter((value) => value !== id));
      setIssue(undefined);
      if (scope === "reply") forgetImages(scope, [id]);
    },
    field: {
      onPaste(event: ClipboardEvent) {
        if (attach(event.clipboardData.files)) event.preventDefault();
      },
      onDragOver(event: DragEvent) {
        if (event.dataTransfer.types.includes("Files")) event.preventDefault();
      },
      onDrop(event: DragEvent) {
        if (attach(event.dataTransfer.files)) event.preventDefault();
      },
    },
  };
}

export type DraftPictures = ReturnType<typeof usePromptImages>;
