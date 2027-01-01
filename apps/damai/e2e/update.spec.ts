import { expect, test } from "@playwright/test";
import { addNote, editor, key, open } from "./steps";
import { releases } from "./releases";

test("an update waits for both windows, including a live composition, then opens the saved note", async ({
  baseURL,
  page,
  context,
}) => {
  const site = await releases(baseURL!);
  const second = await context.newPage();
  try {
    await page.goto(site.url);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await expect(editor(page)).toBeVisible();
    await second.goto(site.url);
    await expect(editor(second)).toBeVisible();
    await addNote(second, "Seashells", "Tide");
    await editor(second).dispatchEvent("compositionstart");
    site.publish();
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    await expect
      .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting))
      .toBe(true);
    await expect(page.getByText(/Update ready/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Update", exact: true })).toHaveCount(0);
    await page.close();
    await expect(editor(second)).toBeFocused();
    expect(await second.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting)).toBe(
      true,
    );
    expect(site.activated).toEqual(["/activated/1"]);
    await editor(second).dispatchEvent("compositionend");
    await second.keyboard.insertText(" pools");
    await key(second, "Mod+s");
    await expect(editor(second)).toHaveText("Tide pools");
    await second.close();
    await expect.poll(() => site.activated).toEqual(["/activated/1", "/activated/2"]);
    const fresh = await context.newPage();
    expect((await fresh.goto(site.url))?.fromServiceWorker()).toBe(true);
    await expect(editor(fresh)).toBeVisible();
    await open(fresh, "Seashells");
    await expect(editor(fresh)).toHaveText("Tide pools");
  } finally {
    site.close();
  }
});
