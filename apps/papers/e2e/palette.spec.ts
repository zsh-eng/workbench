import { expect, type Page } from "@playwright/test";
import { test } from "./library-test";
import { article } from "./sample";

async function library(page: Page) {
  await page.goto("/");
  await page.locator("#file-input").setInputFiles([
    { name: "Estuary.md", mimeType: "text/markdown", buffer: Buffer.from(article) },
    {
      name: "Soundings.md",
      mimeType: "text/markdown",
      buffer: Buffer.from(
        "# Soundings\n\n" + "A very long paper title to stress the result grid. ".repeat(6),
      ),
    },
  ]);
  await expect(page.locator(".paper-link")).toHaveCount(2);
  await page.evaluate(() => document.fonts.ready);
}
const commands = "ControlOrMeta+Shift+p";
const input = (page: Page) => page.getByRole("dialog").getByRole("combobox");
const current = (page: Page) => page.getByRole("option", { selected: true });
const geometry = (page: Page) =>
  page.getByRole("dialog").evaluate((dialog) => {
    return [dialog, dialog.querySelector("input")!, dialog.querySelector("footer")!].map((node) => {
      const { x, y, width, height } = node.getBoundingClientRect();
      return { x, y, width, height };
    });
  });

test("mouse-opened commands appear immediately and keep a stationary field and footer", async ({
  page,
}) => {
  await library(page);
  await page.locator(".paper-link").first().click();
  await page.getByRole("button", { name: "Paper menu" }).click();
  await page.getByText("Commands", { exact: true }).click();
  await expect(input(page)).toBeFocused();
  const dialog = page.getByRole("dialog", { name: "Commands" });
  const motion = await dialog.evaluate((el) => {
    const css = getComputedStyle(el);
    return [css.transitionDuration, css.transform, css.opacity];
  });
  expect(motion).toEqual(["0s", "none", "1"]);
  const boxes = await geometry(page);
  const list = dialog.getByRole("listbox");
  const metrics = await list.evaluate((el) => [
    el.clientHeight,
    el.querySelector("[role=option]")!.getBoundingClientRect().height,
  ]);
  expect(metrics[0] / metrics[1]).toBeGreaterThanOrEqual(10);
  await input(page).press("ArrowUp");
  await expect.poll(() => list.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
  for (const word of ["side", "secondary", "missing-command", "folder", ""]) {
    await input(page).fill(word);
    expect(await geometry(page)).toEqual(boxes);
    expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
    if (word === "missing-command") {
      await expect(input(page)).not.toHaveAttribute("aria-activedescendant");
      await expect(dialog.getByRole("button", { name: "Run" })).toBeDisabled();
      await expect(dialog.getByRole("status")).toBeVisible();
    } else {
      await expect(current(page)).toHaveCount(1);
      expect(await input(page).getAttribute("aria-activedescendant")).toBe(
        await current(page).getAttribute("id"),
      );
    }
  }
  await input(page).press("Escape");
  await expect(dialog).toBeHidden();
});

test("travelling to Run leaves the keyboard choice intact and holding Return does not activate another dialog", async ({
  page,
}) => {
  await library(page);
  const sort = page.getByRole("button", { name: "Sort papers" });
  await sort.focus();
  await page.keyboard.press(commands);
  await expect(input(page)).toBeFocused();
  await expect(current(page)).toContainText("Open a paper");
  const run = page.getByRole("dialog").getByRole("button", { name: "Run" });
  const start = (await input(page).boundingBox())!;
  const target = (await run.boundingBox())!;
  await page.mouse.move(start.x + 32, start.y + 12);
  await page.mouse.move(target.x + 15, target.y + 10, { steps: 28 });
  await expect(current(page)).toContainText("Open a paper");
  await page.mouse.click(target.x + 15, target.y + 10);
  await expect(input(page)).toHaveAccessibleName("Switch to paper");
  await input(page).press("Escape");
  await expect(sort).toBeFocused();
  await page.keyboard.press(commands);
  const prompt = page.getByRole("combobox", { name: "Find a command or folder" });
  await expect(prompt).toBeFocused();
  await prompt.dispatchEvent("keydown", { key: "Enter", code: "Enter", isComposing: true });
  await prompt.press("Shift+Enter");
  await expect(prompt).toBeFocused();
  await page.keyboard.down("Enter");
  await expect(input(page)).toHaveAccessibleName("Switch to paper");
  await page.keyboard.down("Enter");
  await page.keyboard.up("Enter");
  await expect(input(page)).toBeFocused();
  await input(page).press("Enter");
  await expect(page.locator(".prose p").first()).toBeVisible();
});

test("a wheel gesture cannot activate the clipped first command without revealing it", async ({
  page,
}) => {
  await library(page);
  await page.keyboard.press(commands);
  const list = page.getByRole("dialog").getByRole("listbox");
  await expect(current(page)).toContainText("Open a paper");
  await list.evaluate((el) => {
    const item = el.querySelector<HTMLElement>("[aria-selected=true]")!;
    el.scrollTop = item.offsetTop + item.offsetHeight - 1;
  });
  await page.keyboard.press("Enter");
  await expect(input(page)).toHaveAccessibleName("Find a command or folder");
  expect(await list.evaluate((el) => el.scrollTop)).toBe(0);
  await page.keyboard.press("PageDown");
  await expect(current(page)).not.toContainText("Open a paper");
  await page.keyboard.press("PageUp");
  await expect(current(page)).toContainText("Open a paper");
  await page.keyboard.press("Enter");
  await expect(input(page)).toHaveAccessibleName("Switch to paper");
});

test("a short phone viewport keeps touch targets and the field out of the scrollable list", async ({
  page,
}) => {
  await page.setViewportSize({ width: 360, height: 320 });
  await library(page);
  await page.keyboard.press(commands);
  const dialog = page.getByRole("dialog");
  await expect(input(page)).toBeFocused();
  const top = (await input(page).boundingBox())!.y;
  await expect(input(page)).toHaveCSS("font-size", "16px");
  expect((await current(page).boundingBox())!.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("ArrowUp");
  await expect(current(page)).toBeInViewport({ ratio: 0.95 });
  await expect(dialog.locator("footer")).toBeHidden();
  expect((await input(page).boundingBox())!.y).toBe(top);
  expect(await dialog.evaluate((el) => el.scrollWidth === el.clientWidth)).toBe(true);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(dialog).toBeHidden();
});
