import { test, expect } from "@playwright/test";
import { addNote, button, editor, key } from "./steps";
import { journal, send, rows } from "./journal-steps";

// Register before navigation so startup, worker requests, indexing and lazy
// loading are covered. Never transmit even a test note to another origin.
test("unpaired Notes and Journal stay local through editing, settings and reload", async ({
  page,
  baseURL,
  context,
}) => {
  const unexpected: string[] = [];
  const inspect = (url: string) => {
    const target = new URL(url);
    if (["data:", "blob:", "about:"].includes(target.protocol)) return false;
    return target.origin !== new URL(baseURL!).origin || target.pathname.startsWith("/api/");
  };
  context.on("request", (r) => {
    if (inspect(r.url())) unexpected.push(r.method() + " " + r.url());
  });
  await context.route("**/*", (route) =>
    inspect(route.request().url()) ? route.abort() : route.continue(),
  );
  await context.routeWebSocket("**/*", (socket) => {
    unexpected.push(socket.url());
    void socket.close();
  });
  page.on("pageerror", (error) => unexpected.push(error.message));
  await page.goto("/");
  await expect(editor(page)).toBeVisible();
  await addNote(
    page,
    "Unpaired",
    [
      "---",
      "tags: [local, reading]",
      "---",
      "A [website](https://outbound.invalid/path)",
      "![external](https://outbound.invalid/pixel.png)",
      '<img src="https://outbound.invalid/html.png">',
      "End",
    ].join("\n"),
  );
  await expect(editor(page).locator('[data-properties="inline"]')).toBeVisible();
  await button(page, "Vault menu").click();
  await page.getByRole("menuitem", { name: "Sync and agents", exact: true }).click();
  await button(page, "Workbench").click();
  await page.getByLabel("Workbench address").fill("https://outbound.invalid");
  await expect(button(page, "Check connection")).toBeVisible();
  await key(page, "Escape");
  await journal(page);
  await send(page, "Check https://outbound.invalid/journal later");
  await expect(rows(page).first()).toContainText("outbound.invalid");
  await page.reload();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await context.setOffline(false);
  await page.waitForLoadState("networkidle");
  // Longer than a normal hub poll interval, including any background startup.
  await page.waitForTimeout(3100);
  expect(unexpected).toEqual([]);
});
