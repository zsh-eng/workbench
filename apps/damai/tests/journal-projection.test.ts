import { expect, it } from "vite-plus/test";
import { createEvent, localDay, type JournalBody } from "../src/journal/model";
import { attachments, dailyMarkdown, dailyPath, documentPath } from "../src/journal/projection";
import { parseNote } from "../src/search/links";
import { pathKey, validPath } from "../src/vault/records";

const actor = crypto.randomUUID();
const day = "2026-11-01";
const morning = { at: Date.parse(day + "T05:50:00Z"), offset: -240 };
const file = { digest: "f".repeat(64), type: "text/markdown", size: 10 };
function document(title: string): JournalBody {
  return { kind: "document", title, text: "preview", file };
}
const text = (value: string): JournalBody => ({ kind: "text", text: value });

it("derives portable paths from hostile and duplicate titles without losing message identity", () => {
  const first = createEvent(
    document("Résumé"),
    actor,
    [],
    morning,
    "abcd1234-4444-4444-8444-444444444444",
  );
  const next = createEvent(document("Résumé"), actor, [first]);
  expect(documentPath(next)).toBe(documentPath(first));
  const same = createEvent(document("re\u0301sume\u0301"), actor);
  const upper = createEvent(document("résumé"), actor, [], morning, first.message.toUpperCase());
  const lower = createEvent(
    document("résumé"),
    actor,
    [],
    morning,
    "Abcd1234-4444-4444-8444-444444444444",
  );
  expect(new Set([first, same, upper, lower].map((e) => pathKey(documentPath(e)))).size).toBe(4);
  const renamed = createEvent(document("../../.abc\\d?#%00*<>|:/\n\u0000"), actor, [first]);
  expect(documentPath(renamed)).toBe("Documents/abc d 00 - " + first.message + ".md");

  for (const title of [
    "...",
    " ／.／ ",
    "🚀".repeat(128),
    "я".repeat(256),
    "a" + "筆".repeat(255),
  ]) {
    const event = createEvent(document(title), actor);
    const path = documentPath(event);
    expect(validPath(path)).toBe(path);
    expect(path.split("/")).toHaveLength(2);
    expect(path.endsWith(event.message + ".md")).toBe(true);
    expect(path.isWellFormed()).toBe(true);
    expect(new TextEncoder().encode(path.split("/")[1]).length).toBeLessThanOrEqual(255);
  }
  expect(() => documentPath(createEvent(text("draft"), actor))).toThrow();
});

it("uses the original civil date across midnight, clock rollback and out-of-order edits", () => {
  const first = createEvent(text("before rollback"), actor, [], morning);
  const edit = createEvent(text("edited first"), actor, [first], {
    at: morning.at + 86400000,
    offset: 480,
  });
  const second = createEvent(text("after rollback"), actor, [], {
    at: Date.parse(day + "T06:10:00Z"),
    offset: -300,
  });
  const previous = createEvent(text("yesterday"), actor, [], { at: morning.at, offset: -420 });
  const next = createEvent(text("tomorrow"), actor, [], {
    at: Date.parse(day + "T23:00Z"),
    offset: 120,
  });
  const shuffled = Object.freeze([next, second, edit, previous]);
  expect(dailyMarkdown(day, shuffled)).toBe(
    "# 2026-11-01\n\n## 01:50\n\nedited first\n\n## 01:10\n\nafter rollback\n",
  );
  expect(dailyPath(day)).toBe("Daily/2026-11-01.md");
  expect(() => dailyPath("../Documents")).toThrow();
  const end = createEvent(text("latest"), actor, [], { at: 253402300799999, offset: 840 });
  expect(dailyPath(localDay(end))).toBe("Daily/+010000-01-01.md");
  expect(dailyMarkdown(localDay(end), [end])).toContain("13:59");
});

it("orders same-time captures identically regardless of arrival order", () => {
  const entries = ["one", "two", "three"].map((t) => createEvent(text(t), actor, [], morning));
  expect(dailyMarkdown(day, entries)).toEqual(dailyMarkdown(day, [...entries].reverse()));
});

it("projects original objects and resolves generated Markdown links through the shared parser", () => {
  const doc = createEvent(document("Plan ](../outside) [[decoy]] (🌳)#\n次"), actor, [], morning);
  const photo = {
    file: { ...file, type: "image/jpeg" },
    preview: { ...file, digest: "b".repeat(64), type: "image/png" },
    name: "../../x](../../secret) [<a>].jpg",
    width: 8,
    height: 9,
  };
  const photos = createEvent(
    { kind: "photos", photos: [photo], text: "photo caption" },
    actor,
    [],
    morning,
  );
  const audio = { ...file, digest: "a".repeat(64), type: "audio/mp4" };
  const voice = createEvent(
    {
      kind: "voice",
      file: audio,
      peaks: [20],
      duration: 100,
      transcript: "Recording transcript",
      text: "audio caption",
    },
    actor,
    [],
    morning,
  );
  const place = createEvent(
    { kind: "place", label: "River", text: "place caption", latitude: 1.1, longitude: -3.2 },
    actor,
    [],
    morning,
  );
  const note = createEvent(text("[injected](../other.md) <img src=x>\n~~~"), actor, [], {
    ...morning,
    at: morning.at - 1,
  });
  const jpg = "Attachments/" + photo.file.digest + ".jpg";
  const m4a = "Attachments/" + audio.digest + ".m4a";
  expect(attachments(photos)).toEqual([{ path: jpg, ref: photo.file }]);
  expect(attachments(voice)).toEqual([{ path: m4a, ref: audio }]);
  expect(attachments(doc)).toEqual([]);
  const page = dailyMarkdown(day, [doc, voice, photos, place, note]);
  const links = parseNote(dailyPath(day), page)
    .links.map((l) => l.destination)
    .sort();
  expect(links).toEqual([jpg, m4a, documentPath(doc)].map((p) => "../" + p).sort());
  for (const value of [
    "photo caption",
    "audio caption",
    "Recording transcript",
    "place caption",
    "River",
    "1.1, -3.2",
  ])
    expect(page).toContain(value);
  expect(page).toContain("\\<img src=x\\>");
  for (const value of ["preview", photo.preview.digest]) expect(page).not.toContain(value);

  const unknown = createEvent(
    { kind: "photos", photos: [{ ...photo, file: { ...file, type: "text/html" } }], text: "" },
    actor,
  );
  expect(attachments(unknown)[0]!.path).toBe("Attachments/" + file.digest + ".bin");
});
