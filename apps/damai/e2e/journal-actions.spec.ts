import { expect } from "@playwright/test";
import { test, button, key } from "./steps";
import { journal, rows, send, browse, input } from "./journal-steps";

test("entry actions stay local and release keyboard focus back to the message", async ({ app }) => {
  await journal(app);
  await send(app, "First light");
  await input(app).fill("Tea on the pier");
  const row = rows(app).first();
  const bubble = row.locator("[data-bubble]");
  const menu = app.getByRole("group", { name: "Message actions" });
  await bubble.click();
  await expect(menu).toHaveCount(0);
  await bubble.click({ button: "right" });
  await expect(menu).toBeVisible();
  await expect(app.locator("dialog[open]")).toHaveCount(0);
  await expect(button(app, "Reply")).toBeFocused();
  await key(app, "End");
  await expect(menu.getByRole("button", { name: "History" })).toBeFocused();
  await key(app, "Escape");
  const actions = row.getByRole("button", { name: "Entry actions" });
  await actions.press("Enter");
  await key(app, "Escape");
  await expect(actions).toBeFocused();
  await actions.click();
  await button(app, "History").click();
  const inspector = app.getByRole("region", { name: "Entry history" });
  await expect(inspector).toBeVisible();
  await actions.click();
  await expect(menu).toBeVisible();
  await key(app, "Escape");
  await expect(menu).toHaveCount(0);
  await expect(inspector).toBeVisible();
  await key(app, "Escape");
  await expect(inspector).toHaveCount(0);
  await actions.click();
  await button(app, "Reply").click();
  await expect(input(app)).toBeFocused();
  await expect(input(app)).toHaveValue("Tea on the pier");
  await key(app, "Escape");
  await expect(button(app, "Cancel reply")).toHaveCount(0);
  await expect(input(app)).toHaveValue("Tea on the pier");
  await key(app, "Mod+f");
  const search = app.getByRole("search");
  await search.getByRole("textbox").fill("First light");
  const hit = search.getByRole("button").filter({ hasText: "First light" });
  await hit.click();
  await button(app, "Back to search").click();
  await expect(search.getByRole("textbox")).toHaveValue("First light");
  await expect(hit).toBeFocused();
});

test("hub setup survives outside taps and drops a key on leaving without contacting the destination", async ({
  app,
}) => {
  await journal(app);
  let requests = 0;
  await app.route("https://review.invalid/**", (route) => {
    requests++;
    return route.abort();
  });
  await browse(app, "Sync & backup");
  const connect = app.getByRole("button", { name: /Connect to a hub/ });
  await connect.click();
  const address = app.getByLabel("Journal hub");
  const keyField = app.getByLabel("Pairing key");
  await address.fill("https://review.invalid");
  await keyField.fill("a".repeat(32));
  await app.mouse.click(555, 270);
  await expect(address).toHaveValue("https://review.invalid");
  await button(app, "Review connection").click();
  await expect(button(app, "Connect and sync")).toBeVisible();
  await key(app, "Escape");
  await expect(address).toHaveValue("https://review.invalid");
  await key(app, "Escape");
  await connect.click();
  await expect(address).toHaveValue("https://review.invalid");
  await expect(keyField).toHaveValue("");
  await address.fill("https://review.invalid/?key=secret");
  await key(app, "Escape");
  await connect.click();
  await expect(address).toHaveValue("");
  expect(requests).toBe(0);
});

test.describe("touch message commands", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("a pan cancels a hold and the lifted message sits above its commands", async ({ app }) => {
    await journal(app);
    await input(app).fill("All the windows turn gold");
    await button(app, "Send message").tap();
    const bubble = rows(app).first().locator("[data-bubble]");
    await expect(bubble).toBeVisible();
    const menu = app.getByRole("group", { name: "Message actions" });
    await bubble.tap();
    await expect(menu).toHaveCount(0);
    const box = (await bubble.boundingBox())!;
    const point = {
      pointerType: "touch",
      isPrimary: true,
      button: 0,
      clientX: box.x + 20,
      clientY: box.y + 12,
    };
    await bubble.dispatchEvent("pointerdown", point);
    await bubble.dispatchEvent("pointermove", { ...point, clientY: point.clientY - 27 });
    await app.waitForTimeout(460);
    await expect(menu).toHaveCount(0);
    await bubble.dispatchEvent("pointerdown", point);
    await expect(menu).toBeVisible();
    await bubble.dispatchEvent("pointerup", point);
    await expect
      .poll(async () => {
        const b = (await bubble.boundingBox())!;
        return Math.round((await menu.boundingBox())!.y - b.y - b.height);
      })
      .toBe(5);
    await button(app, "History").tap();
    await expect(app.getByRole("region", { name: "Entry history" })).toContainText(
      "All the windows",
    );
    await button(app, "Back").tap();
    await expect(input(app)).toBeEditable();
    await button(app, "Entry details").tap();
    await expect(menu).toBeVisible();
  });
});

// On WebKit the native selection menu takes the next pointer event outside
// the web view, so this gesture owns a fresh browser context.
test("right-click preserves the native copy command on a selection", async ({ app }) => {
  await journal(app);
  await send(app, "First light");
  const bubble = rows(app).first().locator("[data-bubble]");
  const menu = app.getByRole("group", { name: "Message actions" });
  await bubble.evaluate((el) =>
    el.addEventListener(
      "contextmenu",
      (e) =>
        setTimeout(() => {
          el.setAttribute("data-context", e.defaultPrevented ? "app" : "native");
        }),
      { once: true },
    ),
  );
  await bubble.evaluate((el) => {
    const range = document.createRange();
    range.selectNodeContents(el);
    const selection = window.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  });
  await bubble.click({ button: "right" });
  await expect(menu).toHaveCount(0);

  await expect(bubble).toHaveAttribute("data-context", "native");
  expect(await app.evaluate(() => getSelection()?.toString())).toContain("First light");
});
