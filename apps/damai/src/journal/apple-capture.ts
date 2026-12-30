// Each capture owns its picker or microphone and a single staged file.
// Backpressure here keeps the full base64 payload out of both JS and Swift.
type Bridge = { postMessage(message: Record<string, unknown>): Promise<unknown> };
type Host = Window & { webkit?: { messageHandlers?: { damaiCapture?: Bridge } } };
type Photo = { file: File; preview?: Blob; takenAt?: number; width?: number; height?: number };
type Place = { latitude: number; longitude: number; accuracy?: number; label?: string };
type Metadata = {
  name: string;
  type: string;
  size: number;
  modified: number;
  takenAt?: number;
  preview?: number;
  width?: number;
  height?: number;
};

function handler() {
  if (typeof window === "undefined" || window.damaiNative?.platform !== "ios") return;
  return (window as Host).webkit?.messageHandlers?.damaiCapture;
}

export function appleCapture(): boolean {
  return typeof handler()?.postMessage === "function";
}

function capture() {
  const bridge = handler();
  if (!bridge) throw new Error("Journal capture is unavailable.");
  const post = bridge.postMessage.bind(bridge);
  const session = crypto.randomUUID();
  async function send<T>(op: string, fields?: Record<string, unknown>): Promise<T> {
    try {
      return (await post({ op, session, ...fields })) as T;
    } catch (error) {
      if (error instanceof Error) throw error;
      throw new Error(
        typeof error === "string" && error ? error : "Capture interrupted. Please try again.",
      );
    }
  }
  const release = () => send("cancel").catch(() => {});

  async function read(size: number, limit: number, preview = false) {
    if (!Number.isSafeInteger(size) || size <= 0 || size > limit) {
      throw new Error("The attachment is empty or exceeds the size limit.");
    }
    const chunks: BlobPart[] = [];
    for (let offset = 0; offset < size;) {
      const encoded = await send<string>("read", { offset, preview });
      if (typeof encoded !== "string" || encoded.length > 256 * 1024) throw incomplete();
      const data = decode(encoded);
      if (data.length !== Math.min(192 * 1024, size - offset)) throw incomplete();
      chunks.push(data);
      offset += data.length;
    }
    return chunks;
  }

  return { send, read, release };
}

function decode(encoded: string) {
  const bytes = Uint8Array as typeof Uint8Array & {
    fromBase64?(text: string): Uint8Array<ArrayBuffer>;
  };
  if (bytes.fromBase64) return bytes.fromBase64(encoded);
  const text = atob(encoded);
  const data = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) data[i] = text.charCodeAt(i);
  return data;
}

function incomplete() {
  return new Error("The attachment was incomplete. Please try again.");
}

export async function pickApplePhotos(camera: boolean): Promise<Photo[]> {
  const { send, read, release } = capture();
  try {
    const count = await send<number>(camera ? "camera" : "photos");
    if (!Number.isInteger(count) || count < 0 || count > (camera ? 1 : 12)) throw incomplete();
    const photos: Photo[] = [];
    for (let i = 0; i < count; i++) {
      const item = await send<Metadata>("next");
      if (!item.name || !item.type.startsWith("image/")) throw incomplete();
      const file = new File(await read(item.size, 32 * 1024 * 1024), item.name, {
        type: item.type,
        lastModified: item.modified,
      });
      const preview = item.preview
        ? new Blob(await read(item.preview, 2 * 1024 * 1024, true), { type: "image/jpeg" })
        : undefined;
      const { takenAt, width, height } = item;
      photos.push({ file, preview, takenAt, width, height });
    }
    return photos;
  } finally {
    await release();
  }
}

export async function recordAppleVoice(
  onLevel: (level: number) => void,
  onInterrupted?: () => void,
  pending?: AbortSignal,
) {
  pending?.throwIfAborted();
  const { send, read, release } = capture();
  let ended = false;
  let timer: ReturnType<typeof setTimeout>;
  window.addEventListener("pagehide", cancel);
  pending?.addEventListener("abort", cancel, { once: true });
  try {
    await send("record");
    if (ended) throw new DOMException("Recording cancelled.", "AbortError");
  } catch (error) {
    if (!ended) {
      finish();
      await release();
    }
    throw error;
  } finally {
    pending?.removeEventListener("abort", cancel);
  }
  let result: Promise<Blob> | undefined;

  function finish() {
    ended = true;
    clearTimeout(timer);
    window.removeEventListener("pagehide", cancel);
  }
  function cancel() {
    if (ended) return;
    finish();
    void release();
  }
  async function meter() {
    const level = await send<number | null>("level").catch(() => {
      // If the channel itself failed, do not leave the microphone running.
      if (!ended) void release();
      return null;
    });
    if (ended) return;
    if (level === null) {
      onInterrupted?.();
      return;
    }
    timer = setTimeout(meter, 80);
    onLevel(Math.max(0, Math.min(1, level)));
  }
  void meter();
  async function save() {
    if (ended) throw new DOMException("Recording ended.", "AbortError");
    finish();
    try {
      const size = await send<number>("stop");
      return new Blob(await read(size, 64 * 1024 * 1024), { type: "audio/mp4" });
    } finally {
      await release();
    }
  }
  return { stop: () => (result ??= save()), cancel };
}

export async function locateApple(): Promise<Place> {
  const { send, release } = capture();
  try {
    const place = await send<Place | null>("location");
    if (!place) throw new DOMException("Location cancelled.", "AbortError");
    if (
      !Number.isFinite(place.latitude) ||
      !Number.isFinite(place.longitude) ||
      Math.abs(place.latitude) > 90 ||
      Math.abs(place.longitude) > 180
    ) {
      throw new Error("Choose a valid location.");
    }
    return place;
  } finally {
    await release();
  }
}
