import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents } from "../src/editor/documents";
import { direct, type Writer } from "../src/editor/writer";
import { changeText, EngineUnavailable, newNote } from "../src/vault/records";
import { Vault } from "../src/vault/store";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

async function setup() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  vi.stubGlobal("navigator", {});
  const vault = await Vault.open(crypto.randomUUID());
  const note = newNote("Tide.md", "noon", "initial");
  await vault.commit([note]);
  const writer = vi.fn<Writer>(direct);
  writer.mockRejectedValueOnce(new EngineUnavailable(Error("Unavailable")));
  const report = vi.fn();
  const docs = new Documents(vault, report, writer);
  const saved = Promise.withResolvers<void>();
  vault.subscribe((_, local) => {
    if (local) saved.resolve();
  });
  return { vault, note, writer, report, docs, saved: saved.promise };
}

it("retries the same draft against its original base after a fetch fails without an online event", async () => {
  const { vault, note, writer, docs, saved } = await setup();
  try {
    const buffer = docs.get(note);
    buffer.replace("before noon");
    await expect(docs.flush()).rejects.toThrow(EngineUnavailable);
    const [draft] = await vault.drafts();
    expect(draft.text).toBe("before noon");
    await vault.commit([await changeText(note, "noon today", "agent")], { origin: "pull" });
    await vi.advanceTimersByTimeAsync(999);
    expect(writer).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(writer).toHaveBeenCalledTimes(2);
    expect(writer.mock.calls[1][0].token).toBe(draft.token);
    await saved;
    expect(await vault.drafts()).toEqual([]);
    expect(vault.entries.get(note.id)?.text).toBe("before noon today");
    expect(buffer.doc.toString()).toBe("before noon today");
  } finally {
    await docs.close();
    vault.close();
  }
});

it("retries an interrupted crash recovery and clears its journal only after committing", async () => {
  const { vault, note, writer, report, docs, saved } = await setup();
  try {
    await vault.saveDraft({
      id: note.id,
      actor: "previous tab",
      at: 1,
      token: crypto.randomUUID(),
      base: note,
      text: "afternoon",
    });
    expect(await docs.recover()).toBe(0);
    expect(report).toHaveBeenCalledTimes(1);
    expect(await vault.drafts()).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1000);
    await saved;
    expect(writer).toHaveBeenCalledTimes(2);
    expect(await vault.drafts()).toEqual([]);
    expect(vault.entries.get(note.id)?.text).toBe("afternoon");
    expect(await docs.recover()).toBe(0);
  } finally {
    await docs.close();
    vault.close();
  }
});
