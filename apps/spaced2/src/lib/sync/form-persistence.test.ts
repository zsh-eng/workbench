import { IDBObjectStore } from "fake-indexeddb";
import { expect, test, spyOn } from "bun:test";
import MemoryDB from "@/lib/db/memory";
import { db } from "@/lib/db/persistence";
import { createNewCard, createNewDeck, updateCardContentOperation } from "./operation";

// An outbox failure must roll back both the current records and outbox.
async function rejectPendingWrite(action: () => Promise<unknown>) {
  const original = IDBObjectStore.prototype.put;
  const write = spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (
    this: IDBObjectStore,
    value,
    key,
  ) {
    if (this.name === "_sync_outbox") throw new Error("Pending queue unavailable");
    return original.call(this, value, key);
  });
  try {
    await expect(action()).rejects.toThrow("Pending queue unavailable");
  } finally {
    write.mockRestore();
  }
}

test("card creation rolls back both stores and memory, then retries once", async () => {
  const cardsBefore = MemoryDB.getCards().length;
  const operationsBefore = await db.operations.count();
  const pendingBefore = await db._sync_outbox.count();
  await rejectPendingWrite(() =>
    createNewCard("Atomic question", "Atomic answer", ["target-deck"]),
  );
  expect(MemoryDB.getCards().length).toBe(cardsBefore);
  expect(await db.operations.count()).toBe(operationsBefore);
  expect(await db._sync_outbox.count()).toBe(pendingBefore);
  const id = await createNewCard("Atomic question", "Atomic answer", ["target-deck"]);
  expect(MemoryDB.getCards().length).toBe(cardsBefore + 1);
  expect(MemoryDB.getCardById(id)?.front).toBe("Atomic question");
  expect(MemoryDB.getCardsForDeck("target-deck").map((card) => card.id)).toContain(id);
  expect((await db.operations.count()) - operationsBefore).toBe(
    (await db._sync_outbox.count()) - pendingBefore,
  );
});

test("deck creation does not publish a deck after storage rejection", async () => {
  const decksBefore = MemoryDB.getDecks().length;
  const operationsBefore = await db.operations.count();
  const pendingBefore = await db._sync_outbox.count();
  await rejectPendingWrite(() => createNewDeck("Atomic deck", ""));
  expect(MemoryDB.getDecks().length).toBe(decksBefore);
  expect(await db.operations.count()).toBe(operationsBefore);
  expect(await db._sync_outbox.count()).toBe(pendingBefore);
  await createNewDeck("Atomic deck", "");
  expect(MemoryDB.getDecks().length).toBe(decksBefore + 1);
});

test("card edit keeps the saved content until both writes commit", async () => {
  const id = await createNewCard("Original", "Answer");
  const operationsBefore = await db.operations.count();
  const pendingBefore = await db._sync_outbox.count();
  await rejectPendingWrite(() => updateCardContentOperation(id, "Changed", "New answer"));
  expect(MemoryDB.getCardById(id)?.front).toBe("Original");
  expect(MemoryDB.getCardById(id)?.back).toBe("Answer");
  expect(await db.operations.count()).toBe(operationsBefore);
  expect(await db._sync_outbox.count()).toBe(pendingBefore);
  await updateCardContentOperation(id, "Changed", "New answer");
  expect(MemoryDB.getCardById(id)?.front).toBe("Changed");
  expect(await db.operations.count()).toBe(operationsBefore);
  expect(await db._sync_outbox.count()).toBe(pendingBefore);
});
