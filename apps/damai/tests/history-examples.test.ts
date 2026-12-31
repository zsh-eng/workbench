import "fake-indexeddb/auto";
import { IDBFactory } from "fake-indexeddb";
import { afterEach, beforeEach, expect, it, vi } from "vite-plus/test";
import { openHistory } from "../src/vault/history";
import { historyExamples } from "../src/vault/history-examples";
import { sampleDrafts } from "../src/vault/history-sample";
import { changeText, renameEntry, trashEntry } from "../src/vault/records";
import { seedSample } from "../src/vault/sample";
import { Vault } from "../src/vault/store";
import { decodeNote } from "../src/vault/transfer";

beforeEach(() => {
  vi.stubGlobal("indexedDB", new IDBFactory());
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("offers four distinct timelines on an existing Fieldwork install without writing anything", async () => {
  const original = await Vault.open("sample");
  try {
    await seedSample(original);
  } finally {
    original.close();
  }
  const vault = await Vault.open("sample");
  try {
    expect(historyExamples.map(({ path, edits }) => [path, edits])).toEqual([
      ["Coast/Weather log.md", 0],
      ["Coast/Notes from the jetty.md", 3],
      ["Coast/The shape of silence.md", 11],
      ["Coast/Field recordings.md", 63],
    ]);
    const before = structuredClone(vault.entries);
    const writes = vi.spyOn(vault, "commit");
    for (const { path, edits } of historyExamples) {
      const note = vault.byPath(path)!;
      const session = await openHistory(vault, note);
      try {
        const { rows, read } = session;
        expect(rows).toHaveLength(edits + 1);
        expect(rows.at(-1)?.source).toBe("current");
        expect(rows.slice(0, -1).every((r) => r.source === "sample" && r.at === undefined)).toBe(
          true,
        );
        const stamps = rows.map((row) => row.exampleAt ?? row.at!);
        expect(stamps.at(-1)).toBe(note.createdAt);
        for (let i = 1; i < stamps.length; i++) expect(stamps[i]).toBeGreaterThan(stamps[i - 1]!);
        expect(rows.every((r) => r.magnitude > 0)).toBe(true);
        const bodies = await Promise.all(rows.map((row) => read(row.key)));
        expect(new Set(bodies).size).toBe(rows.length);
        expect(bodies).toEqual([...sampleDrafts(vault, note), note.text]);
        expect(bodies.join("\n")).not.toContain("undefined");
        expect(await vault.historyTimes(note.id)).toEqual([]);
      } finally {
        session.close();
      }
    }
    expect(writes).not.toHaveBeenCalled();
    expect(vault.entries).toEqual(before);
  } finally {
    vault.close();
  }
});

it("keeps personal notes, actual changes and identical reimports free of sample drafts", async () => {
  const vault = await Vault.open("sample");
  const personal = await Vault.open(crypto.randomUUID());
  try {
    const [, recording] = await seedSample(vault);
    const [, copy] = await seedSample(personal);
    expect(sampleDrafts(personal, copy)).toEqual([]);
    const actor = vault.actor;
    const renamed = renameEntry(recording, "Archived.md", actor);
    const revised = await changeText(recording, "My notes", actor);
    for (const entry of [
      { ...recording, text: "My notes" },
      renameEntry(renamed, recording.path, actor, recording.updatedAt),
      trashEntry(trashEntry(recording, true, actor), false, actor),
      await changeText(revised, recording.text, actor),
    ]) {
      expect(sampleDrafts(vault, entry)).toEqual([]);
    }

    await vault.commit([renamed]);
    const bytes = new TextEncoder().encode(recording.text);
    const imported = decodeNote(recording.path, bytes.buffer, actor, recording.createdAt + 1);
    await vault.commit([imported]);
    expect(vault.byPath(recording.path)?.id).toBe(imported.id);
    expect(sampleDrafts(vault, imported)).toEqual([]);
    expect(sampleDrafts(vault, recording)).toEqual([]);
  } finally {
    vault.close();
    personal.close();
  }
});
