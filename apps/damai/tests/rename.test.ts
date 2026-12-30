import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { VaultIndex } from "../src/search";
import { Files } from "../src/shell/files";
import type { Workspace } from "../src/shell/workspace";
import { changeText, newAsset, newNote, sha } from "../src/vault/records";
import { move } from "../src/vault/rename";
import { Vault } from "../src/vault/store";
import type { Entry } from "../src/vault/types";

const opened: Vault[] = [];
afterEach(() => {
  for (const vault of opened.splice(0)) vault.close();
  vi.unstubAllGlobals();
});

async function open(key: string = crypto.randomUUID()) {
  const vault = await Vault.open(key);
  opened.push(vault);
  return vault;
}
const note = (path: string, text = "") => newNote(path, text, "a", 1);
function index(vault: Vault) {
  const graph = new VaultIndex();
  graph.replace(vault.live());
  return graph;
}
function targets(graph: VaultIndex, source: Entry) {
  return graph.outgoing(source.id).map((link) => link.targetId);
}

it("updates only the literal destinations, preserving captions, fragments, title strings, code and references", async () => {
  const vault = await open(),
    target = note("area/Old.md");
  const source = note(
    "area/Shelf.md",
    [
      "🪷 [[./Old#Heading|Title]] and [[Old.md]]",
      '[x](<./Old.md#Anchor%20ok> "Caption")',
      "![a [nested] caption](./Old.md)",
      "Inline " + "😃" + " \u0060[[Old]]\u0060 and \\[[Old]]",
      "",
      "[ref][key]",
      "",
      "[key]: ./Old.md",
    ].join("\n"),
  );
  await vault.commit([target, source]);
  const hits = index(vault).backlinks(target.id);
  expect(hits).toHaveLength(5);
  expect(await move(vault, target, "area/June #2 (v1).md", hits)).toEqual({ count: 4, skipped: 1 });
  const text = vault.entries.get(source.id)!.text;
  expect(text).toContain("[[./June %232 (v1)#Heading|Title]] and [[area/June %232 (v1).md]]");
  expect(text).toContain('[x](<./June%20%232%20%28v1%29.md#Anchor%20ok> "Caption")');
  expect(text).toContain("![a [nested] caption](./June%20%232%20%28v1%29.md)");
  expect(text).toContain("Inline 😃 \u0060[[Old]]\u0060 and \\[[Old]]");
  expect(text).toContain("[ref][key]\n\n[key]: ./Old.md");
  expect(targets(index(vault), source)).toEqual([...Array<string>(4).fill(target.id), null]);
  expect((await vault.history(source.id))[0].text).toBe(source.text);
});

it("keeps inbound, outbound, self, relative and alias destinations stable when moving folders", async () => {
  const vault = await open();
  const moved = note(
    "Work/Index.md",
    [
      "[[./Peer#Top|here]] ![[../Art/red.png|300]] [[Root]] [[#Local]] [[Leaf]]",
      "[Peer](./Peer.md#part) [Map](Index.md#x) [Root](../Root.md) [external](https://example.invalid)",
    ].join("\n"),
  );
  const peer = note("Work/Peer.md", "---\naliases: [Leaf]\n---\n"),
    root = note("Root.md", "[[Work/Index]]");
  const file = new Blob(["red"]),
    digest = await sha(await file.arrayBuffer());
  const image = newAsset("Art/red.png", { digest, size: file.size, type: "image/png" }, "a", 1);
  await vault.commit([moved, peer, root, image, note("Place/Nested/Peer.md")], {
    files: new Map([[digest, file]]),
  });
  const before = index(vault);
  expect(targets(before, moved)).toEqual([
    peer.id,
    image.id,
    root.id,
    moved.id,
    peer.id,
    peer.id,
    moved.id,
    root.id,
  ]);
  const links = [...before.backlinks(moved.id), ...before.outgoing(moved.id)];
  const report = await move(vault, moved, "Place/Nested/Map.md", links);
  expect(report).toEqual({ count: 6, skipped: 0 });
  const updated = vault.entries.get(moved.id)!;
  expect(updated.text).toContain(
    "[[../../Work/Peer#Top|here]] ![[../../Art/red.png|300]] [[Root]] [[#Local]] [[Leaf]]",
  );
  expect(updated.text).toContain(
    "[Peer](../../Work/Peer.md#part) [Map](Map.md#x) [Root](../../Root.md)",
  );
  expect(updated.text).toContain("[external](https://example.invalid)");
  const after = index(vault);
  expect(targets(after, moved)).toEqual(targets(before, moved));
  expect(targets(after, root)).toEqual([moved.id]);
});

it("escapes wiki delimiters and keeps the extension when an exact asset name would shadow the new note", async () => {
  const vault = await open(),
    target = note("Old.md"),
    source = note("links.md", "[[Old|read]]");
  const file = new Blob(["asset"]),
    digest = await sha(await file.arrayBuffer());
  const shadow = newAsset(
    "Art/100% [#|]",
    { digest, type: "application/octet-stream", size: file.size },
    "a",
    1,
  );
  await vault.commit([source, target, shadow], { files: new Map([[digest, file]]) });
  await move(vault, target, shadow.path + ".md", index(vault).backlinks(target.id));
  expect(vault.entries.get(source.id)?.text).toBe("[[Art/100%25 %5B%23%7C%5D.md|read]]");
  expect(targets(index(vault), source)).toEqual([target.id]);
});

it("uses the same target for indexed, opened, copied and embedded escaped links", async () => {
  const vault = await open();
  const source = note("Source.md", "[[A%23B#Intro]] [[A%2523B]] [markdown](A%23B.md)");
  const hash = note("A#B.md", "# Intro\n\nright");
  const percent = note("A%23B.md", "literal");
  const special = note("Plans/Tea [1] #50%|Coast.md", "tea");
  const shadowed = note("Shadow.md", "file");
  const image = new Blob(["image"]);
  const digest = await sha(await image.arrayBuffer());
  const asset = newAsset("Shadow", { digest, size: image.size, type: image.type }, "a");
  await vault.commit([source, hash, percent, special, shadowed, asset, note("A.md", "wrong")], {
    files: new Map([[digest, image]]),
  });
  const graph = index(vault);
  expect(targets(graph, source)).toEqual([hash.id, percent.id, hash.id]);

  const writeText = vi.fn();
  vi.stubGlobal("window", new EventTarget());
  vi.stubGlobal("navigator", { clipboard: { writeText } });
  const files = new Files({
    vault,
    index: graph,
    notify: vi.fn(),
    documents: { flush: async () => {} },
  } as unknown as Workspace);
  const openFile = vi.fn();
  files.open = openFile;
  await files.follow(source, "A%23B#Intro", "wiki", false);
  await files.follow(source, "A%2523B", "wiki", false);
  await files.follow(source, "A%23B.md", "markdown", false);
  expect(openFile.mock.calls.map(([id]) => id)).toEqual([hash.id, percent.id, hash.id]);
  expect(openFile.mock.calls[0][1].seek).toMatchObject({ from: 0 });
  const live = files.live(source);
  expect(await live.embed("A%23B", "wiki")).toMatchObject({ text: hash.text });
  expect(await live.embed("A%2523B.md", "markdown")).toMatchObject({ text: percent.text });
  await files.copy(special, true);
  await files.copy(shadowed, true);
  expect(writeText.mock.calls).toEqual([
    ["[[Plans/Tea %5B1%5D %2350%25%7CCoast]]"],
    ["[[Shadow.md]]"],
  ]);
  expect((await live.search("Shadow")).map((r) => r.path)).toContain("Shadow.md");
  await expect(files.create("Shadow.md/Field.md")).rejects.toThrow(/file or folder/);
});

it("rejects stale index spans that now refer to a different link of the same length", async () => {
  const vault = await open(),
    target = note("One.md"),
    other = note("Two.md"),
    source = note("links.md", "[[One]]");
  await vault.commit([target, source, other]);
  const hits = index(vault).backlinks(target.id);
  await vault.commit([await changeText(source, "[[Two]]", "b")]);
  await expect(move(vault, target, "Next.md", hits)).rejects.toThrow(/changed/i);
  expect(vault.entries.get(source.id)?.text).toBe("[[Two]]");
  expect(vault.entries.get(target.id)?.path).toBe("One.md");
});

it("refuses a stale rewrite even before the other tab's invalidation arrives, then succeeds on refreshed input", async () => {
  vi.stubGlobal("BroadcastChannel", undefined);
  const a = await open(),
    target = note("Old.md"),
    source = note("links.md", "[[Old]]"),
    other = note("also.md", "[see](Old.md)");
  await a.commit([target, source, other]);
  const hits = index(a).backlinks(target.id),
    b = await open(a.key);
  await b.commit([await changeText(source, "still [[Old]]!", "b")]);
  await expect(move(a, target, "New.md", hits)).rejects.toThrow(/changed/i);
  await a.refresh();
  expect(a.entries.get(target.id)?.path).toBe("Old.md");
  expect(a.entries.get(source.id)?.text).toBe("still [[Old]]!");
  expect(a.entries.get(other.id)?.text).toBe(other.text);
  await move(a, a.entries.get(target.id)!, "New.md", index(a).backlinks(target.id));
  await b.refresh();
  expect(b.entries.get(source.id)?.text).toBe("still [[New]]!");
  expect(b.entries.get(other.id)?.text).toBe("[see](New.md)");
});

it("rejects file/folder collisions and honors the choice to leave links alone", async () => {
  const vault = await open(),
    target = note("Old.md"),
    source = note("Folder.md/links.md", "[[Old]]");
  await vault.commit([target, source]);
  await expect(move(vault, target, "folder.md", [])).rejects.toThrow();
  await expect(move(vault, target, "Folder.md/links.md/inside.md", [])).rejects.toThrow();
  expect(await move(vault, target, "New.md", [])).toEqual({ count: 0, skipped: 0 });
  expect(vault.entries.get(source.id)?.text).toBe(source.text);
});
