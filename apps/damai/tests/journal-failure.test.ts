import "fake-indexeddb/auto";
import { afterEach, expect, it, vi } from "vite-plus/test";
import { Documents } from "../src/editor/documents";
import { direct } from "../src/editor/writer";
import { newNote } from "../src/vault/records";
import { Vault } from "../src/vault/store";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

it.each(["baseAB", "base"])(
  "does not replay an older journal after the draft put aborts but %s is checkpointed",
  async (finalText) => {
    vi.stubGlobal("navigator", {});
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    const key = crypto.randomUUID();
    const vault = await Vault.open(key);
    const report = vi.fn();
    const docs = new Documents(vault, report, direct);
    const note = newNote("field.md", "base", vault.actor, 1);
    try {
      await vault.commit([note]);
      const buffer = docs.get(note);
      buffer.replace("baseA");
      expect((await vault.drafts()).map((draft) => draft.text)).toEqual(["baseA"]);

      // Abort only the second draft transaction. The checkpoint can still
      // succeed at the same timestamp, including an undo back to the base.
      vi.spyOn(IDBTransaction.prototype, "commit").mockImplementationOnce(function (
        this: IDBTransaction,
      ) {
        this.abort();
      });
      buffer.replace(finalText);
      await docs.flush();
      expect(report).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ name: "AbortError" }),
      );
      expect(vault.entries.get(note.id)?.text).toBe(finalText);
    } finally {
      await docs.close();
      vault.close();
    }

    vi.setSystemTime(Date.now() + 120_001);
    const reopened = await Vault.open(key);
    const next = new Documents(reopened, report, direct);
    try {
      expect(reopened.entries.get(note.id)?.text).toBe(finalText);
      await next.recover();
      expect(reopened.live().map((entry) => entry.text)).toEqual([finalText]);
      expect(await reopened.drafts()).toEqual([]);
      expect(report).toHaveBeenCalledTimes(1);
    } finally {
      await next.close();
      reopened.close();
    }
  },
);

it("keeps an old unlocked draft separate when its suspended author later resumes", async () => {
  vi.stubGlobal("navigator", {});
  vi.stubGlobal("BroadcastChannel", undefined);
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
  const key = crypto.randomUUID(),
    a = await Vault.open(key);
  const note = newNote("field.md", "Cove", a.actor, 1);
  await a.commit([note]);
  const b = await Vault.open(key);
  const report = vi.fn(),
    writer = new Documents(a, report, direct),
    reader = new Documents(b, report, direct);
  try {
    const buffer = writer.get(note);
    buffer.replace("Cove 🌊");
    expect((await a.drafts())[0].text).toBe("Cove 🌊");
    expect(await reader.recover()).toBe(0);
    vi.setSystemTime(Date.now() + 120_001);
    expect(await reader.recover()).toBe(1);
    expect(b.entries.get(note.id)?.text).toBe("Cove");
    expect(b.live().find((x) => x.path.startsWith("Recovered/"))?.text).toBe("Cove 🌊");
    await writer.flush();
    await b.refresh();
    expect(b.entries.get(note.id)?.text).toBe("Cove 🌊");
    expect(await reader.recover()).toBe(0);
    expect(report).not.toHaveBeenCalled();
  } finally {
    await writer.close();
    await reader.close();
    a.close();
    b.close();
  }
});

it("rechecks the age of an unlocked candidate after a newer keystroke", async () => {
  const vault = await Vault.open(crypto.randomUUID());
  const base = newNote("field.md", "Cove", vault.actor, 1);
  const actor = crypto.randomUUID();
  try {
    await vault.commit([base]);
    await vault.saveDraft({
      actor,
      id: base.id,
      token: crypto.randomUUID(),
      base,
      at: 1,
      text: "Cove A",
    });
    const [candidate] = [...(await vault.candidates())];
    await vault.saveDraft({
      actor,
      id: base.id,
      token: crypto.randomUUID(),
      base,
      at: 200_000,
      text: "Cove AB",
    });
    expect(await vault.claimDraft(candidate.actor, candidate.id, 80_000)).toBe("busy");
    expect((await vault.drafts())[0].text).toBe("Cove AB");
  } finally {
    vault.close();
  }
});
