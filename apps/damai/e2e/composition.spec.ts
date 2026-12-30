import { devices, expect, type Page } from "@playwright/test";
import { editor, key, test } from "./steps";

// Wait for the writer and journal transaction, independently of the DOM.
function checkpoint(page: Page) {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("damai.v1." + localStorage.getItem("damai.v1.current"));
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    try {
      const tx = db.transaction(["entries", "drafts"]);
      const entries = tx.objectStore("entries").getAll();
      const drafts = tx.objectStore("drafts").count();
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
      return (
        !drafts.result && entries.result.find((r) => r.entry.path === "Composition.md")?.entry.text
      );
    } finally {
      db.close();
    }
  });
}

for (const android of [false, true]) {
  test.describe(android ? "Android EditContext" : "DOM composition", () => {
    if (android) test.use({ userAgent: devices["Pixel 7"].userAgent });
    test("a second window cannot interrupt the candidate after a checkpoint", async ({
      app,
      context,
      browserName,
    }) => {
      test.skip(browserName !== "chromium", "Uses Chromium's IME driver.");
      const mod = android ? "Control+" : "Mod+";
      await key(app, mod + "n");
      const field = app.getByRole("textbox", { name: "New note" });
      await expect(field).toBeVisible();
      await field.fill("Composition");
      await key(app, "Enter");
      await expect(editor(app)).toBeFocused();
      await app.keyboard.insertText("Sea 🌊.");
      await key(app, mod + "s");
      await expect.poll(() => checkpoint(app)).toBe("Sea 🌊.");
      const other = await context.newPage();
      await other.goto("/");
      await expect(editor(other)).toBeVisible();
      await other.getByRole("treeitem", { name: "Composition" }).click();
      await expect(editor(other)).toHaveText("Sea 🌊.");
      await editor(other).focus();
      await key(other, "Home");

      // Mount the active editor in reading mode, then re-enable its input.
      await app.bringToFront();
      await key(app, mod + "Shift+r");
      await expect(editor(app)).toHaveAttribute("aria-readonly", "true");
      await app.reload();
      await expect(editor(app)).toHaveAttribute("aria-readonly", "true");
      await key(app, mod + "Shift+r");
      const active = editor(app);
      await expect(active).toHaveAttribute("aria-readonly", "false");
      await active.focus();
      await key(app, "End");
      expect(
        await active.evaluate(
          (el) => !!(el as HTMLElement & { editContext?: EventTarget }).editContext,
        ),
      ).toBe(android);
      const ime = await context.newCDPSession(app);
      await ime.send("Input.imeSetComposition", { text: "あ", selectionStart: 1, selectionEnd: 1 });
      await expect(active).toHaveText("Sea 🌊.あ");
      await expect(editor(other)).toHaveText("Sea 🌊.あ");
      // Paste without taking focus from the candidate in the foreground.
      await editor(other).evaluate((el) => {
        const clipboardData = new DataTransfer();
        clipboardData.setData("text/plain", "Far ");
        el.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, clipboardData }));
      });
      await expect.poll(() => checkpoint(app)).toBe("Far Sea 🌊.あ");
      await expect(active).toHaveText("Sea 🌊.あ");
      await ime.send("Input.insertText", { text: "雨" });
      await ime.detach();
      await expect(active).toHaveText("Far Sea 🌊.雨");
      await expect(editor(other)).toHaveText("Far Sea 🌊.雨");
      await key(app, mod + "z");
      await expect(active).toHaveText("Far Sea 🌊.");
      await expect.poll(() => checkpoint(app)).toBe("Far Sea 🌊.");
    });
  });
}
