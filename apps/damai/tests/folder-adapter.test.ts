import "fake-indexeddb/auto";
import { expect, it } from "vite-plus/test";
import { FolderVault } from "../src/vault/folder";
import { newNote } from "../src/vault/records";
import type { Entry } from "../src/vault/types";
import type { Draft } from "../src/vault/store";

type Row = Entry & { revision: string };
const mount = () => {
  const identity = { id: crypto.randomUUID(), epoch: crypto.randomUUID(), label: "sample" };
  const original = { ...newNote("Note.md", "base", "disk"), revision: "original" };
  const rows = new Map<string, Row>([[original.id, original]]);
  let fail = false;
  const request = async (path: string, init: RequestInit) => {
    if (path === "/api/folder") return Response.json(identity);
    expect(new Headers(init.headers).get("X-Damai-Epoch")).toBe(identity.epoch);
    if (path.startsWith("/api/folder/changes"))
      return Response.json({
        items: [...rows.values()],
        cursor: rows.size,
        reset: true,
        skipped: 0,
      });
    expect(path).toBe("/api/folder/commit");
    const { entry, revision } = JSON.parse(String(init.body));
    const prev = rows.get(entry.id);
    if (
      (prev?.revision ?? null) !== revision ||
      (!prev && [...rows.values()].some((r) => r.path === entry.path))
    )
      return new Response(null, { status: 409 });
    const next = { ...entry, revision: crypto.randomUUID() };
    rows.set(entry.id, next);
    if (fail) {
      fail = false;
      throw Error("restart");
    }
    return Response.json(next);
  };
  return {
    original,
    rows,
    drop: () => {
      fail = true;
    },
    open: () => FolderVault.open(request),
  };
};
function edit(base: Entry, actor: string, text: string, order = 1): Draft {
  return { actor, id: base.id, base, text, token: crypto.randomUUID(), at: 42, order };
}

it("recovers after losing the conflict-copy response without overwriting either writer", async () => {
  for (const replace of [false, true]) {
    const disk = mount(),
      first = await disk.open();
    const base = first.entries.get(disk.original.id)!;
    const draft = edit(base, first.actor, "mine");
    await first.saveDraft(draft);
    disk.rows.set(base.id, { ...base, text: "theirs", revision: "agent-edit" });
    await first.refresh();
    disk.drop();
    await expect(
      first.commit([await first.writeDraft(draft)], { draft, derivedFrom: base }),
    ).rejects.toThrow("restart");
    first.close();
    const copy = [...disk.rows.values()].find((r) => r.id !== base.id)!;
    expect(copy.text).toBe("mine");
    const second = await disk.open();
    if (replace) disk.rows.set(copy.id, { ...copy, text: "new writer", revision: "replacement" });
    const claimed = await second.claimDraft(draft.actor, draft.id);
    expect(claimed).toMatchObject({ separate: true, text: "mine" });
    await second.commit([newNote(copy.path, "mine", second.actor)], { recovering: true, draft });
    expect(await second.candidates()).toEqual([]);
    expect(disk.rows.get(base.id)?.text).toBe("theirs");
    expect([...disk.rows.values()].map((r) => r.text).sort()).toEqual(
      replace ? ["mine", "new writer", "theirs"] : ["mine", "theirs"],
    );
    second.close();
  }
});
it("keeps typing journaled across delayed save receipts, with no Loro snapshots", async () => {
  const disk = mount(),
    vault = await disk.open();
  const base = vault.entries.get(disk.original.id)!;
  const first = edit(base, vault.actor, "first"),
    second = edit(base, vault.actor, "second", 2);
  await vault.saveDraft(first);
  await vault.saveDraft(second);
  await vault.commit([await vault.writeDraft(first)], { derivedFrom: base, draft: first });
  expect(await vault.candidates()).toEqual([second]);
  await vault.commit([await vault.writeDraft(second)], {
    derivedFrom: first.base,
    draft: { ...second, base: { ...base, text: first.text } },
  });
  expect(await vault.candidates()).toEqual([]);
  const result = disk.rows.get(base.id)!;
  expect(result.text).toBe("second");
  expect(result.snapshot).toBeUndefined();
  vault.close();
});

it("keeps typing during conflict recovery off the external file", async () => {
  const { Buffer } = await import("../src/editor/documents");
  const disk = mount();
  disk.original.text = "old\nx\ny\n";
  const vault = await disk.open(),
    base = vault.entries.get(disk.original.id)!;
  const buffer = new Buffer(
    vault,
    base,
    vault.writeDraft,
    (e) => {
      throw e;
    },
    () => {},
  );
  buffer.replace("mine\nx\ny\n");
  disk.rows.set(base.id, { ...base, text: "disk\nx\ny\n", revision: "new" });
  await vault.refresh();
  const off = vault.subscribe((rows, local) => {
    if (local && rows[0]?.path.startsWith("Recovered/")) {
      off();
      buffer.replace("mine\nx\nz\n");
    }
  });
  await buffer.flush();
  expect(disk.rows.get(base.id)?.text).toBe("disk\nx\ny\n");
  expect([...disk.rows.values()].some((r) => r.text === "mine\nx\nz\n")).toBe(true);
  expect(await vault.candidates()).toEqual([]);
  buffer.release();
  vault.close();
});

it("exposes the same list and byte reads for local files without publishing changes", async () => {
  const disk = mount();
  const vault = await disk.open();
  try {
    const [file] = await vault.list();
    expect(file.id).toBe(disk.original.id);
    expect(await (await vault.read(file)).text()).toBe("base");
    expect(await vault.list("Other")).toEqual([]);
    expect(disk.rows.get(file.id)).toEqual(disk.original);
  } finally {
    vault.close();
  }
});

it("creates provisional notes in the chosen directory and never overwrites another writer", async () => {
  const { Buffer } = await import("../src/editor/documents");
  for (const collide of [false, true]) {
    const disk = mount();
    const vault = await disk.open();
    const note = newNote("Field/Untitled.md", "", vault.actor);
    const warnings: unknown[] = [];
    const buffer = new Buffer(
      vault,
      note,
      vault.writeDraft,
      (e) => warnings.push(e),
      () => {},
    );
    try {
      buffer.replace("   ");
      await buffer.flush();
      expect(disk.rows.has(note.id)).toBe(false);
      const peer = newNote(note.path, "theirs", "peer");
      if (collide) disk.rows.set(peer.id, { ...peer, revision: "peer" });
      buffer.replace("first draft");
      await buffer.flush();
      const path = collide ? "Field/Untitled " + note.id.slice(0, 8) + ".md" : note.path;
      expect(disk.rows.get(note.id)).toMatchObject({ path, text: "first draft" });
      expect(warnings).toHaveLength(collide ? 1 : 0);
      buffer.replace("second draft");
      await buffer.flush();
      expect(disk.rows.get(note.id)).toMatchObject({ path, text: "second draft" });
      if (collide) expect(disk.rows.get(peer.id)?.text).toBe("theirs");
      expect(await vault.candidates()).toEqual([]);
    } finally {
      buffer.release();
      vault.close();
    }
  }
});

it("recovers a missing empty file instead of treating it as an uncommitted new tab", async () => {
  const disk = mount();
  disk.original.text = "";
  const vault = await disk.open();
  try {
    const base = vault.entries.get(disk.original.id)!;
    const draft = edit(base, vault.actor, "local changes");
    await vault.saveDraft(draft);
    disk.rows.delete(base.id);
    await vault.refresh();
    const [saved] = await vault.commit([await vault.writeDraft(draft)], {
      derivedFrom: base,
      draft,
    });
    expect(saved.path).toMatch(/^Recovered\//);
    expect(saved.text).toBe("local changes");
    expect(disk.rows.has(base.id)).toBe(false);
  } finally {
    vault.close();
  }
});

it("recovers a first keystroke after restart without resurrecting deleted files or replacing a new owner", async () => {
  const { Documents } = await import("../src/editor/documents");
  for (const state of ["new", "deleted", "occupied", "race"]) {
    const disk = mount();
    disk.original.text = "";
    const first = await disk.open();
    const base =
      state === "deleted"
        ? first.entries.get(disk.original.id)!
        : newNote("Field/Untitled.md", "", first.actor);
    await first.saveDraft(edit(base, first.actor, "unsaved"));
    first.close();
    if (state === "deleted") disk.rows.delete(base.id);
    const peer = { ...newNote(base.path, "external", "other"), revision: "peer" };
    if (state === "occupied") disk.rows.set(peer.id, peer);
    const second = await disk.open();
    if (state === "race") disk.rows.set(peer.id, peer);
    const errors: unknown[] = [];
    const docs = new Documents(second, (error) => errors.push(error));
    try {
      expect(await docs.recover()).toBe(1);
      expect(errors).toEqual([]);
      const copies = Array.from(disk.rows.values()).filter((item) => item.text === "unsaved");
      expect(copies).toHaveLength(1);
      if (state === "new") expect(copies[0]).toMatchObject({ id: base.id, path: base.path });
      else {
        expect(copies[0].path).toMatch(/^Recovered\//);
        expect(disk.rows.has(base.id)).toBe(false);
      }
      if (state === "race" || state === "occupied") expect(disk.rows.get(peer.id)).toEqual(peer);
      expect(await second.candidates()).toEqual([]);
    } finally {
      await docs.close();
      second.close();
    }
  }
});
