import { expect, type Page } from "@playwright/test";
import { addNote, editor, key, open, test } from "./steps";

async function status(app: Page) {
  return app.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("damai.v1." + localStorage.getItem("damai.v1.current"));
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    function read<T>(request: IDBRequest<T>) {
      return new Promise<T>((resolve, reject) => {
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }
    try {
      const tx = db.transaction(["drafts", "entries"]);
      const [drafts, entries] = await Promise.all([
        read(tx.objectStore("drafts").count()),
        read(tx.objectStore("entries").getAll()),
      ]);
      const notes = entries
        .map((r) => r.entry)
        .filter((e) => e.path === "Soundings.md" || e.path.startsWith("Recovered/Soundings "))
        .map((e) => e.text as string)
        .sort();
      const handoffs = Object.keys(localStorage).filter((k) =>
        k.startsWith("damai.departure."),
      ).length;
      return { drafts, handoffs, notes };
    } finally {
      db.close();
    }
  });
}

async function saved(page: Page, ...text: string[]) {
  await expect.poll(() => status(page)).toEqual({ drafts: 0, handoffs: 0, notes: text.sort() });
}

// Only the last journal transaction is interrupted. The application still
// receives real keyboard input, pagehide, Web Locks and IndexedDB recovery.
// A read in place of the final put simulates the browser losing that write.
// In both cases the transaction completion never reaches the departing page.
async function interrupt(app: Page, write: boolean) {
  await app.evaluate((keep) => {
    const db = IDBDatabase.prototype,
      store = IDBObjectStore.prototype;
    const oldTransaction = db.transaction,
      oldPut = store.put;
    const stalled = new WeakSet<IDBTransaction>();
    db.transaction = function (...args) {
      const tx = oldTransaction.apply(this, args);
      if (
        tx.mode === "readwrite" &&
        tx.objectStoreNames.length === 1 &&
        tx.objectStoreNames[0] === "drafts"
      ) {
        stalled.add(tx);
        tx.addEventListener("complete", (e) => e.stopImmediatePropagation(), true);
      }
      return tx;
    };
    store.put = function (...args) {
      if (!keep && stalled.has(this.transaction))
        return this.get(args[1]!) as IDBRequest<IDBValidKey>;
      return oldPut.apply(this, args);
    };
  }, write);
}

for (const written of [false, true]) {
  test(
    "reload after a " +
      (written ? "durable but unacknowledged" : "lost") +
      " final journal write restores once",
    async ({ app }) => {
      await addNote(app, "Soundings", "Cove");
      await saved(app, "Cove");
      await interrupt(app, written);
      await app.keyboard.insertText(" 🎧");
      await app.keyboard.insertText(" at noon");
      await key(app, "Mod+s");
      await expect(editor(app)).toHaveText("Cove 🎧 at noon");
      await expect.poll(async () => (await status(app)).drafts).toBe(written ? 1 : 0);
      await app.reload();
      await expect(editor(app)).toHaveText("Cove 🎧 at noon");
      await saved(app, "Cove 🎧 at noon");
      await app.reload();
      await saved(app, "Cove 🎧 at noon");
    },
  );
}

test("a newer edit in another window is kept alongside the interrupted draft", async ({
  app,
  context,
}) => {
  await addNote(app, "Soundings", "Cove");
  await saved(app, "Cove");
  const other = await context.newPage();
  try {
    await other.goto(app.url());
    await expect(editor(other)).toBeVisible();
    await open(other, "Soundings");
    await expect(editor(other)).toBeFocused();
    await interrupt(app, false);
    await app.bringToFront();
    await editor(app).focus();
    await key(app, "Mod+a");
    await app.keyboard.insertText("Wind from shore");
    await key(app, "Mod+s");
    await expect(editor(app)).toHaveText("Wind from shore");
    await other.bringToFront();
    await editor(other).focus();
    await key(other, "Mod+a");
    await other.keyboard.insertText("Wind from sea");
    await key(other, "Mod+s");
    await expect.poll(async () => (await status(other)).notes).toEqual(["Wind from sea"]);
    await app.reload();
    await expect(editor(app)).toHaveText("Wind from sea");
    await saved(app, "Wind from sea", "Wind from shore");
    await other.reload();
    await saved(other, "Wind from sea", "Wind from shore");
  } finally {
    await other.close();
  }
});

test("a blocked cleanup followed by undo cannot revive an old draft", async ({ app }) => {
  await addNote(app, "Soundings", "Cove");
  await saved(app, "Cove");
  await app.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key.startsWith("damai.departure.")) throw new DOMException("Blocked", "SecurityError");
      remove.call(this, key);
    };
    // Simulate leaving while the draft is pending. Delivery runs within
    // the input task before IndexedDB acknowledges its transaction.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      const request = put.apply(this, args);
      if (this.name === "drafts" && args[0]?.text === "Cove X")
        window.dispatchEvent(new Event("pagehide"));
      return request;
    };
  });
  await app.keyboard.insertText(" X");
  await expect.poll(async () => (await status(app)).handoffs).toBe(1);
  await key(app, "Mod+a");
  await app.keyboard.insertText("Cove");
  await key(app, "Mod+s");
  await expect.poll(() => status(app)).toEqual({ notes: ["Cove"], drafts: 0, handoffs: 1 });
  await app.reload();
  await saved(app, "Cove");
  await expect(editor(app)).toHaveText("Cove");
});

for (const invalid of ["offsets", "unicode"]) {
  test(
    "an interrupted write with invalid " + invalid + " cannot replace the last saved note",
    async ({ app }) => {
      await addNote(app, "Soundings", "Cove");
      await saved(app, "Cove");
      await interrupt(app, false);
      await app.keyboard.insertText(" at noon");
      await app.evaluate((kind) => {
        window.dispatchEvent(new Event("pagehide"));
        const key = Object.keys(localStorage).find((k) => k.startsWith("damai.departure."))!;
        const backup = JSON.parse(localStorage.getItem(key)!);
        if (kind === "offsets") backup.edits = [];
        else backup.text += "\ud83d";
        localStorage.setItem(key, JSON.stringify(backup));
      }, invalid);
      await app.reload();
      await expect(editor(app)).toHaveText("Cove");
      if (invalid === "offsets") await saved(app, "Cove", "Cove at noon");
      else {
        await expect(app.getByText(/incomplete character/).first()).toBeVisible();
        expect(await status(app)).toEqual({ notes: ["Cove"], drafts: 0, handoffs: 1 });
      }
    },
  );
}
