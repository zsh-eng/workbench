// Keep scripts such as CJK and Arabic readable. Bound the title, never the
// identity. A renamed EPUB or two editions with one title still resolve.
function titleSlug(title: string) {
  const words = title
    .toLowerCase()
    .normalize("NFC")
    .replace(/['’]/gu, "")
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, "-");
  return (
    Array.from(words)
      .slice(0, 64)
      .join("")
      .replace(/^-+|-+$/g, "") || "book"
  );
}

// A Journal import can use a filename, account key or other private string
// as its ID. Give it a short disambiguator local to the displayed collection.
// This is for matching against loaded rows, never for opening an EPUB.
export function bookSlug(id: string, title: string) {
  let tag = 2166136261;
  for (let i = 0; i < id.length; i++) tag = Math.imul(tag ^ id.charCodeAt(i), 16777619);
  return titleSlug(title) + "~" + (tag >>> 0).toString(36);
}

// The EPUB importer generates "<milliseconds>-<random base36>". Compact
// that ID losslessly so opening a link works offline without a library scan
// or a second lookup. Other ID formats use a tagged URL-safe byte encoding.
function readerKey(id: string) {
  const parts = /^([1-9]\d{12})-([a-z0-9]{9})$/.exec(id);
  if (parts) {
    const time = Number(parts[1]).toString(36);
    if (time.length === 8) return time + parts[2];
  }
  const bytes = new TextEncoder().encode(id);
  return (
    "_" +
    btoa(String.fromCharCode(...bytes))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "")
  );
}

export function readerPath(id: string, title: string) {
  return "/reader/" + encodeURIComponent(titleSlug(title)) + "~" + readerKey(id);
}

/** Accept React Router's decoded segment, including legacy raw book IDs. */
export function readerBookId(segment: string) {
  const separator = segment.lastIndexOf("~");
  if (separator < 0) return segment;
  const key = segment.slice(separator + 1);
  if (/^[a-z0-9]{17}$/.test(key)) {
    return Number.parseInt(key.slice(0, 8), 36) + "-" + key.slice(8);
  }
  if (/^_[a-zA-Z0-9_-]+$/.test(key)) {
    try {
      const bytes = atob(key.slice(1).replaceAll("-", "+").replaceAll("_", "/"));
      const id = new TextDecoder("utf-8", { fatal: true }).decode(
        Uint8Array.from(bytes, (c) => c.charCodeAt(0)),
      );
      if (readerKey(id) === key) return id;
    } catch {
      // Invalid tokens follow the usual missing-book path.
    }
  }
  return segment;
}
