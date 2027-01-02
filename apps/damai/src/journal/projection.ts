import { mediaExtension } from "./extensions";
import { compareMessages, localDay, type JournalEvent, type ObjectRef } from "./model";

// Titles are labels, never path components supplied by the writer. Leave room
// for the stable message ID even on filesystems with a 255-byte name limit.
const encoder = new TextEncoder();
export function documentPath({ body, message }: JournalEvent) {
  if (body.kind !== "document") throw Error("This entry is not a document.");
  const name = body.title
    .normalize("NFKC")
    .replace(/[\p{Cc}\p{Cf}\s/\\?%*:|"<>#~[\]]+/gu, " ")
    .replace(/^[. ]+/, "");
  const { read } = encoder.encodeInto(name, new Uint8Array(190));
  const title = name.slice(0, read).trimEnd() || "Untitled";
  // Imported IDs may differ only in case. Preserve that distinction when
  // the path index folds case, without changing ordinary lowercase IDs.
  const upper = /[A-F]/.test(message)
    ? "~" + parseInt(message.replace(/[^A-F]/g, "0").replace(/[A-F]/g, "1"), 2).toString(36)
    : "";
  return "Documents/" + title + upper + " - " + message + ".md";
}

export function dailyPath(day: string) {
  // The maximum journal instant plus a positive offset can reach year 10000.
  if (!/^(?:\d{4}|\+010000)-\d\d-\d\d$/.test(day)) throw Error("Invalid Journal day.");
  return "Daily/" + day + ".md";
}

// Use original, content-addressed objects. A supplied filename may describe
// a completely different file type or contain a path outside the vault.
export function attachments({ body }: JournalEvent): Array<{ path: string; ref: ObjectRef }> {
  const files =
    body.kind === "photos"
      ? body.photos.map((p) => p.file)
      : body.kind === "voice"
        ? [body.file]
        : [];
  return files.map((ref) => ({
    path: "Attachments/" + ref.digest + "." + mediaExtension(ref.type.toLowerCase()),
    ref,
  }));
}

// Journal messages are plain text. Keep pasted HTML, Markdown links and
// unclosed fences from changing the links generated for later messages.
const plain = (value: string) => value.replace(/[\\[\]<>\x60~]/g, "\\$&");
function link(label: string, path: string) {
  const target = path
    .split("/")
    .map((part) => encodeURIComponent(part).replaceAll("(", "%28").replaceAll(")", "%29"))
    .join("/");
  return "[" + plain(label.replace(/\s+/g, " ")) + "](../" + target + ")";
}

function entry(event: JournalEvent) {
  const { body, createdAt, offset } = event;
  const time = new Date(createdAt + offset * 60000).toISOString().split("T")[1]!.slice(0, 5);
  const lines = ["## " + time];
  if (body.kind === "document") {
    lines.push(link(body.title, documentPath(event)));
  } else {
    if (body.text) lines.push(plain(body.text));
    if (body.kind === "place") {
      lines.push(
        [plain(body.label ?? ""), body.latitude + ", " + body.longitude]
          .filter(Boolean)
          .join(" · "),
      );
    }
    for (const [i, file] of attachments(event).entries()) {
      const label =
        body.kind === "photos" ? body.photos[i]!.name.trim() || "Photo" : "Voice recording";
      lines.push(link(label, file.path));
    }
    if (body.kind === "voice" && body.transcript) lines.push(plain(body.transcript));
  }
  return lines.join("\n\n");
}

export function dailyMarkdown(day: string, events: readonly JournalEvent[]) {
  const entries = events.filter((e) => localDay(e) === day).sort(compareMessages);
  return ["# " + day, ...entries.map(entry)].join("\n\n") + "\n";
}
