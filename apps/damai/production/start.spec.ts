import { test, expect, type Page } from "@playwright/test";
import { addNote, editor } from "../e2e/steps";
import { examples, sampleInterval, soundings } from "../src/vault/sample";
import { newNote, newAsset, sha } from "../src/vault/records";

async function count(page: Page, key: string) {
  return page.evaluate(async (key) => {
    const request = indexedDB.open("damai.v1." + key);
    return new Promise<number>((resolve, reject) => {
      request.onsuccess = () => {
        const db = request.result;
        const rows = db.transaction("entries").objectStore("entries").count();
        rows.onsuccess = () => resolve(rows.result);
        rows.onerror = () => reject(rows.error);
        db.close();
      };
      request.onerror = () => reject(request.error);
    });
  }, key);
}

test("a clean release has no entries even with a fixture URL, and persists the first real note", async ({
  page,
}) => {
  await page.goto("/?vault=sample");
  await expect(page.getByRole("heading", { name: "My vault" })).toBeVisible();
  await expect(page.getByText("Import folder", { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("damai.v1.current"))).toBe("default");
  expect(await count(page, "default")).toBe(0);
  await page.goto("/");
  await expect(page.getByRole("heading", { name: "My vault" })).toBeVisible();
  await addNote(page, "First", "Only my own writing");
  await page.reload();
  await expect(editor(page)).toHaveText("Only my own writing");
  expect(await count(page, "default")).toBe(1);
});

for (const scenario of ["pristine", "edited", "missing preferences"]) {
  const changed = scenario !== "pristine";
  test(
    scenario +
      " upgrade preserves " +
      (changed ? "edited notes in place" : "an untouched preview in a separate vault"),
    async ({ page }) => {
      const now = Date.now(),
        actor = crypto.randomUUID();
      const notes = examples.map(([path, text], i) =>
        newNote(path, text, actor, now - i * sampleInterval),
      );
      if (changed) notes[0].text = "Personal edit with the same timestamps";
      const svg = soundings();
      const data = new TextEncoder().encode(svg);
      const asset = newAsset(
        "Media/Soundings.svg",
        { type: "image/svg+xml", size: data.length, digest: await sha(data.buffer) },
        actor,
        now - 200_000,
      );
      await page.route("**/upgrade-test", (route) =>
        route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Upgrade</title>" }),
      );
      await page.goto("/upgrade-test");
      await page.evaluate(
        async ({ entries, svg, scenario }) => {
          if (scenario !== "missing preferences")
            localStorage.setItem("damai.v1.current", "sample");
          const open = indexedDB.open("damai.v1.sample", 2);
          await new Promise<void>((resolve, reject) => {
            open.onupgradeneeded = () => {
              for (const name of ["entries", "objects", "pending", "meta", "drafts", "history"])
                open.result.createObjectStore(name);
            };
            open.onerror = () => reject(open.error);
            open.onsuccess = () => {
              const db = open.result;
              const tx = db.transaction(["entries", "objects"], "readwrite");
              for (const entry of entries) {
                tx.objectStore("entries").put({ entry, revision: 1 }, entry.id);
                if (entry.asset)
                  tx.objectStore("objects").put(
                    new TextEncoder().encode(svg).buffer,
                    entry.asset.digest,
                  );
              }
              tx.oncomplete = () => resolve();
              tx.onabort = () => reject(tx.error);
              db.close();
            };
          });
        },
        { entries: [...notes, asset], svg, scenario },
      );
      await page.goto("/");
      if (changed) await expect(editor(page)).toHaveText(notes[0].text);
      else {
        await expect(page.getByRole("heading", { name: "My vault" })).toBeVisible();
        expect(await count(page, "default")).toBe(0);
        await page.goto("/?vault=sample");
        await expect(editor(page)).toContainText("The shape of silence");
      }
      expect(await count(page, "sample")).toBe(10);
    },
  );
}
