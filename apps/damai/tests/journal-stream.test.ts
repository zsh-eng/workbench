import "fake-indexeddb/auto";
import { openDB } from "idb";
import { recoverAttachment } from "../src/journal/recovery";
import { afterEach, expect, it, vi } from "vite-plus/test";
import {
  DraftWriter,
  journalSource,
  entryKey,
  documentKey,
  resumeDraft,
  replaceDraft,
} from "../src/journal/drafts";
import { Journal, pack } from "../src/journal/store";
import {
  latest,
  around,
  extend,
  capacity,
  results,
  dayLabel,
  matchRange,
  recentMatches,
} from "../src/journal/stream";

const handles: Journal[] = [];
async function open() {
  const j = await Journal.open(crypto.randomUUID());
  handles.push(j);
  return j;
}
afterEach(() => {
  for (const j of handles.splice(0)) j.close();
});
it("revisits an anchored window without duplicates even when other devices backfill or edit", async () => {
  const db = await open();
  const send = (n: number) =>
    db.send({ kind: "text", text: String(n) }, { when: { at: n * 10, offset: 0 } });
  // Staggered delivery.
  for (let i = 0; i < 281; i++) await send((i * 37) % 281);
  const top = await latest(db);
  expect(top.rows.at(-1)?.event.body.text).toBe("280");
  let slice = top;
  for (let i = 0; i < 10; i++) {
    slice = await extend(db, slice, false);
    expect(slice.rows.length).toBeLessThanOrEqual(capacity);
  }
  expect(slice.rows[0].event.body.text).toBe("0");
  const anchor = slice.rows[63];
  await db.send({ kind: "text", text: "new" }, { parents: [anchor.event] });
  await send(63.5);
  await send(612);
  slice = await around(db, anchor);
  expect(slice.rows[40].event.body.text).toBe("new");
  expect(slice.rows[41].event.body.text).toBe("63.5");
  while (slice.later) {
    slice = await extend(db, slice, true);
    expect(new Set(slice.rows.map((h) => h.event.message)).size).toBe(slice.rows.length);
    expect(slice.rows.length).toBeLessThanOrEqual(capacity);
  }
  expect(slice.rows.at(-1)?.event.body.text).toBe("612");
});
it("finds current document bodies independently of their excerpts and ignores superseded text", async () => {
  const db = await open(),
    abort = new AbortController();
  const doc = await pack(new Blob(["Quiet. ".repeat(500) + "Winter walk."]), "text/markdown");
  const old = await db.send({ kind: "text", text: "winter" });
  await db.send({ kind: "text", text: "fall" }, { parents: [old] });
  await db.send(
    { kind: "document", title: "More", file: doc.ref, text: "Quiet." },
    { files: [doc] },
  );
  const hits = [];
  for await (const group of results(db, "WINTER", abort.signal)) hits.push(...group);
  expect(hits).toHaveLength(1);
  expect(hits[0].excerpt).toContain("Winter walk");
  abort.abort();
  expect((await results(db, "WINTER", abort.signal).next()).done).toBe(true);
  expect(dayLabel("2026-12-31", "2027-01-01")).toBe("Yesterday");
});

it("does not erase a newer draft when an offline window sends its copy", async () => {
  const db = await open();
  const a = new DraftWriter(db, "test"),
    b = new DraftWriter(db, "test");
  const writes = Array.from({ length: 40 }, (_, i) => a.write("entry " + i));
  await Promise.all(writes);
  await expect(b.write("other")).rejects.toThrow(/another window/);
  await db.send({ kind: "text", text: "other" }, { draft: (await b.sending()).draft });
  expect((await db.draft("test"))?.text).toBe("entry 39");
  await a.write("next");
  await a.discard();
  expect(await db.draft("test")).toBeUndefined();
});

it("retains the original Markdown bytes when opening, exporting and undoing a change", () => {
  const s = "\uFEFFcafe\u0301\n\n🌊\n";
  for (const join of ["\r", "\r\n", "\n"]) {
    const original = s.replaceAll("\n", join);
    const source = journalSource(original);
    expect(source(s)).toBe(original);
    expect(source(s + "after\n")).toBe(original + "after" + join);
    expect(source(s)).toBe(original);
  }
  const mixed = "\uFEFFcafe\u0301\r\n\r🌊\n";
  expect(journalSource(mixed)(s)).toBe(mixed);
});

it("keeps an unsent edit attached to the text that prompted it", async () => {
  const db = await open();
  const a = await db.send({ kind: "text", text: "Apple" });
  const draft = await resumeDraft(db, entryKey(a), a);
  await draft.write("A local edit");
  const b = await db.send({ kind: "text", text: "Pear" }, { parents: [a] });
  const resumed = await resumeDraft(db, entryKey(b), b);
  expect(resumed.current?.text).toBe("A local edit");
  expect(resumed.base?.id).toBe(a.id);
  const edit = await db.send(
    { kind: "text", text: resumed.current!.text },
    { parents: [resumed.base!], draft: (await resumed.sending()).draft },
  );
  expect((await db.head(a.id))?.tips.sort()).toEqual([edit.id, b.id].sort());
});
it("preserves the observed parents when a draft resolution is reopened via a different branch", async () => {
  const db = await open(),
    file = await pack(new Blob(["A"]), "text/markdown");
  const body = { kind: "document" as const, title: "Title", text: "A", file: file.ref };
  const a = await db.send(body, { files: [file] });
  const b = await db.send({ ...body, title: "B" }, { parents: [a] });
  const c = await db.send({ ...body, title: "C" }, { parents: [a] });
  const draft = await resumeDraft(db, documentKey(b), b, [b, c]);
  await draft.write("A", "Resolving");
  const d = await db.send({ ...body, title: "D" }, { parents: [a] });
  const resumed = await resumeDraft(db, documentKey(c), c, [b, c, d]);
  expect(resumed.matches(b, [c, b])).toBe(true);
  expect(resumed.matches(c, [b, c])).toBe(false);
  expect(resumed.matches(b, [b, c, d])).toBe(false);
  expect(resumed.current?.title).toBe("Resolving");
  expect(resumed.base?.id).toBe(b.id);
  expect(resumed.parents?.map((e) => e.id)).toEqual([b.id, c.id]);
  await resumed.write("A", "Ready");
  const r = await db.send(
    { ...body, title: "Ready" },
    { parents: resumed.parents, draft: (await resumed.sending()).draft },
  );
  expect((await db.head(a.id))?.tips.sort()).toEqual([d.id, r.id].sort());
  expect(await db.draft(documentKey(b))).toBeUndefined();
});

it("keeps the only readable draft when an original is missing or another tab changes it during review", async () => {
  const db = await open();
  const blob = await pack(new Blob(["First body"]), "text/markdown");
  const original = await db.send(
    { kind: "document", title: "First", text: "First body", file: blob.ref },
    { files: [blob] },
  );
  const newer = await db.send(
    { ...original.body, kind: "document", title: "Second", file: blob.ref },
    { parents: [original] },
  );
  const key = documentKey(original);
  const editor = await resumeDraft(db, key, original);
  await editor.write("Pending", "From first");
  const selected = await resumeDraft(db, key, newer);
  const read = vi.spyOn(db, "markdown").mockRejectedValueOnce(Error("Unavailable original"));
  await expect(replaceDraft(selected, newer)).rejects.toThrow("Unavailable original");
  expect((await db.draft(key))?.text).toBe("Pending");
  read.mockRestore();
  await editor.write("Unseen change", "From first");
  await expect(replaceDraft(selected, newer)).rejects.toThrow(/another window/);
  expect((await db.draft(key))?.text).toBe("Unseen change");
  const fresh = await resumeDraft(db, key, newer);
  const starting = await replaceDraft(fresh, newer);
  expect(starting.base?.id).toBe(newer.id);
  expect(await db.draft(key)).toBeUndefined();
  expect((await db.versions(original.message)).map((e) => e.id)).toEqual([newer.id, original.id]);
});

it("restores a caption and files together, excluding unsent originals from the outbox", async () => {
  const db = await open();
  const name = entryKey(),
    writer = await resumeDraft(db, name);
  const file = await pack(new Blob(["wave"]), "audio/mp4");
  const body = {
    kind: "voice" as const,
    text: "",
    duration: 400,
    peaks: [1, 2, 8],
    file: file.ref,
  };
  const pending = writer.attach({ body, files: [file] });
  const captions = Array.from({ length: 50 }, (_, i) => writer.write("Voice " + i));
  await Promise.all([pending, ...captions]);
  expect(await db.object(file.ref)).toBeUndefined();
  expect(await db.pending()).toEqual([]);
  const resumed = await resumeDraft(db, name);
  expect(resumed.current?.text).toBe("Voice 49");
  expect(await resumed.staged?.files[0].blob.text()).toBe("wave");
  await writer.write("New caption");
  await expect(resumed.attach()).rejects.toThrow(/another window/);
  await resumed.discard();
  expect((await db.resume(name)).draft?.text).toBe("New caption");
  const ready = await resumeDraft(db, name);
  const sent = await db.send(
    { ...ready.staged!.body, text: ready.current!.text },
    { draft: (await ready.sending()).draft, files: ready.staged!.files },
  );
  expect((await db.pending()).map((e) => e.id)).toEqual([sent.id]);
  expect((await db.resume(name)).draft).toBeUndefined();
  expect(await (await db.object(file.ref))?.text()).toBe("wave");
});
it("replaces an album atomically, with no duplicated file or stray draft on discard", async () => {
  const db = await open();
  const file = await pack(new Blob(["test"]), "image/jpeg");
  const preview = await pack(new Blob(["p"]), "image/jpeg");
  const photo = { name: "light.jpg", file: file.ref, preview: preview.ref, width: 1, height: 2 };
  const album = { kind: "photos" as const, text: "", photos: [photo, photo] };
  const writer = await resumeDraft(db, entryKey());
  await writer.attach({ body: album, files: [file, preview, file, preview] });
  const draft = writer.current!;
  expect((await db.resume(entryKey())).staged?.files.map((f) => f.ref.digest)).toEqual(
    [file, preview, file, preview].map((f) => f.ref.digest),
  );
  const next = await pack(new Blob(["after"]), "image/jpeg");
  await expect(
    writer.attach({ body: { ...album, photos: [{ ...photo, file: next.ref }] }, files: [] }),
  ).rejects.toThrow(/Missing/);
  expect(await db.draft(entryKey())).toEqual(draft);
  await writer.attach({
    body: { ...album, photos: [{ ...photo, file: next.ref }] },
    files: [next, preview],
  });
  const resumed = await resumeDraft(db, entryKey());
  expect(await resumed.staged?.files[0].blob.text()).toBe("after");
  await resumed.attach({
    body: { kind: "place", latitude: 8, longitude: 10, text: "" },
    files: [],
  });
  expect((await db.resume(entryKey())).draft?.attachment?.kind).toBe("place");
  await resumed.discard();
  expect(await db.resume(entryKey())).toEqual({ draft: undefined });
  expect(await db.pending()).toEqual([]);
});

it("keeps the document title out of excerpts and emphasizes the original spelling", async () => {
  const db = await open();
  const file = await pack(new Blob(["At the jetty."]), "text/markdown");
  await db.send(
    { kind: "document", title: "Soundings", file: file.ref, text: "At the jetty." },
    { files: [file] },
  );
  expect((await recentMatches(db))[0].excerpt).toBe("At the jetty.");
  for (const needle of ["soundings", "Jetty"]) {
    const group = await results(db, needle, new AbortController().signal).next();
    expect(group.value).toMatchObject([{ excerpt: "At the jetty." }]);
  }
  for (const [source, query, selected] of [
    ["One ﬁeld", "field", "ﬁeld"],
    ["e\u0301 sea", "É", "e\u0301"],
    ["低潮 🌊", "🌊", "🌊"],
    ["oﬃce", "fi", "ﬃ"],
  ]) {
    const span = matchRange(source, query)!;
    expect(source.slice(...span)).toBe(selected);
  }
});

it("shows a matching document line without borrowing markup from its neighbors", async () => {
  const db = await open();
  const lines = [
    "# Soundings",
    "",
    "First paragraph.",
    "",
    "## Recordings",
    "",
    "Three soft knocks. Then silence.",
    "- A different thought",
    "```sh",
    "# literal  comment",
    "```",
    "Caf\u0065\u0301 at the ﬁeld station 👩🏽‍🔬.",
    "[Notes](https://example.org/log)",
  ];
  const file = await pack(new Blob([lines.join("\r\n")]), "text/markdown");
  await db.send(
    { kind: "document", title: "Soundings", file: file.ref, text: "First paragraph." },
    { files: [file] },
  );
  for (const [query, expected, hit] of [
    ["three soft", lines[6], "Three soft"],
    ["literal  comment", lines[9], "literal  comment"],
    ["## recordings", lines[4], "## Recordings"],
    ["CAFÉ", lines[11], "Cafe\u0301"],
    ["field", lines[11], "ﬁeld"],
    ["👩🏽‍🔬", lines[11], "👩🏽‍🔬"],
    ["example.org", lines[12], "example.org"],
  ]) {
    const page = await results(db, query, new AbortController().signal).next();
    if (page.done) throw Error("Expected one hit");
    expect(page.value).toHaveLength(1);
    const { excerpt, highlight } = page.value[0];
    expect(excerpt).toBe(expected);
    expect(excerpt.slice(...highlight!)).toBe(hit);
    expect(excerpt.slice(...matchRange(excerpt, query)!)).toBe(hit);
  }
});

it("gives the match space before clipping long URLs and multiline literal queries", async () => {
  const db = await open();
  const url = "https://example.org/" + "x".repeat(100);
  const longer = "anchor_" + "👩🏽‍🔬".repeat(70);
  const literal = "between\u2028lines";
  const content = ["a".repeat(60) + url, "more " + longer, "look " + literal + " here"].join("\n");
  const file = await pack(new Blob([content]), "text/markdown");
  await db.send(
    { kind: "document", title: "Readings", file: file.ref, text: "First paragraph" },
    { files: [file] },
  );
  for (const needle of [url, longer, literal]) {
    const page = await results(db, needle, new AbortController().signal).next();
    if (page.done) throw Error("Missing result");
    const { excerpt, highlight } = page.value[0];
    const mark = excerpt.slice(...highlight!);
    if (needle === longer) {
      expect(mark).toMatch(/^anchor_(👩🏽‍🔬)+$/u);
      expect(excerpt.endsWith("…")).toBe(true);
      expect(excerpt.length).toBeLessThan(170);
    } else expect(mark).toBe(needle);
  }
});

for (const action of ["send", "discard"])
  for (const newer of [false, true])
    it(
      "retires only this tab’s durable clip on " +
        action +
        " after a failed removal, newer tab = " +
        newer,
      async () => {
        const db = await open(),
          writer = await resumeDraft(db, entryKey());
        const file = await pack(new Blob(["clip"]), "audio/mp4");
        await writer.attach({
          body: { kind: "voice", text: "", duration: 750, peaks: [0, 10], file: file.ref },
          files: [file],
        });
        await writer.write("First");
        vi.spyOn(db, "saveDraft").mockRejectedValueOnce(Error("Out of storage"));
        await expect(writer.attach()).rejects.toThrow(/storage/);
        if (newer) {
          const next = await resumeDraft(db, entryKey());
          await next.write("Other window");
        }
        if (action === "discard") await writer.discard();
        else {
          const sent = await writer.sending();
          await db.send({ kind: "text", text: "Final" }, { draft: sent.draft });
          sent.committed();
        }
        const reloaded = await resumeDraft(db, entryKey());
        expect(reloaded.current?.text).toBe(newer ? "Other window" : undefined);
        expect(reloaded.staged?.body.kind).toBe(newer ? "voice" : undefined);
        expect(writer.current).toBeUndefined();
        expect(await db.object(file.ref)).toBeUndefined();
        expect(await db.unsent()).toBe(action === "discard" ? 0 : 1);
      },
    );
it("keeps all observed parents of a mixed-kind conflict when reopening a draft", async () => {
  const db = await open(),
    root = await db.send({ kind: "text", text: "Root" }),
    text = await db.send({ kind: "text", text: "Pier" }, { parents: [root] }),
    place = await db.send(
      { kind: "place", latitude: 8, longitude: 10, text: "Here" },
      { parents: [root] },
    );
  const writer = await resumeDraft(db, entryKey(text), text, [text, place]);
  await writer.write("On pier");
  const reopened = await resumeDraft(db, entryKey(text), text);
  expect(reopened.parents?.map((p) => p.id)).toEqual([text.id, place.id]);
  const peer = await db.send({ ...place.body, text: "The jetty" }, { parents: [text, place] });
  const local = await resumeDraft(db, entryKey(peer), peer);
  expect(local.matches(peer)).toBe(false);
  expect(local.current?.text).toBe("On pier");
  expect(local.base?.id).toBe(text.id);
  expect(local.parents?.map((p) => p.id)).toEqual([text.id, place.id]);
  const file = await pack(new Blob(["Journal"]), "text/markdown");
  const doc = await db.send(
    { kind: "document", file: file.ref, title: "Log", text: "Journal" },
    { files: [file], parents: [peer] },
  );
  await expect(resumeDraft(db, entryKey(doc), doc)).rejects.toThrow(/another entry/);
  expect((await db.draft(entryKey(peer)))?.text).toBe("On pier");
  const latest = await replaceDraft(local, peer);
  expect(latest.base?.id).toBe(peer.id);
  expect(latest.current).toBeUndefined();
});
it("saves text retyped while discarding the old copy", async () => {
  const db = await open(),
    writer = await resumeDraft(db, entryKey());
  await writer.write("A");
  const pending = writer.discard();
  const next = writer.write("A");
  await Promise.all([pending, next]);
  expect((await db.draft(entryKey()))?.text).toBe("A");
});

it("accepts a new caption even when checking a removed voice attachment is interrupted", async () => {
  const name = crypto.randomUUID(),
    db = await Journal.open(name),
    key = entryKey();
  handles.push(db);
  const writer = await resumeDraft(db, key);
  const audio = await pack(new Blob(["sound"]), "audio/mp4");
  await writer.attach({
    body: { kind: "voice", text: "", peaks: [], file: audio.ref, duration: 500 },
    files: [audio],
  });
  await writer.write("Before");
  const raw = await openDB(name);
  try {
    await raw.delete("files", "draft:" + key + ":" + audio.ref.digest);
  } finally {
    raw.close();
  }
  const broken = await resumeDraft(db, key);
  await expect(broken.sending()).rejects.toThrow(/restore or remove/i);
  await expect(broken.attach()).rejects.toThrow(/missing/);
  const inspect = vi.spyOn(db, "inspectDraft").mockRejectedValueOnce(Error("interrupted"));
  await expect(recoverAttachment(broken, "remove")).rejects.toThrow(/interrupted/);
  expect(broken.needsRecheck).toBe(true);
  await broken.write("After");
  expect((await db.draft(key))?.attachment).toBeUndefined();
  await expect(recoverAttachment(broken, "remove")).rejects.toThrow(/Reopen/);
  const checked = await recoverAttachment(broken, "retry");
  expect(checked?.unavailable).toBeUndefined();
  expect(checked?.current?.text).toBe("After");
  expect(await db.pending()).toEqual([]);
  expect(await db.needs()).toEqual([]);
  inspect.mockRestore();
});
