import { test, expect } from "@playwright/test";
import { addNote, button, editor, key } from "./steps";
import { browse, journal, send, rows } from "./journal-steps";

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
  const activations = (plugin: string) =>
    page.evaluate(
      (name) => performance.getEntriesByName("damai.plugin." + name, "measure").length,
      plugin,
    );
  await page.goto("/");
  await expect(editor(page)).toBeVisible();
  expect(await activations("managed")).toBe(1);
  expect(await activations("loro")).toBe(1);
  expect(await activations("folder")).toBe(0);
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
  await expect(button(page, "Workbench")).toBeVisible();
  expect(await activations("hosted")).toBe(0);
  await button(page, "Workbench").click();
  await page.getByLabel("Workbench address").fill("https://outbound.invalid");
  await button(page, "Generate key for a new vault").click();
  await expect(page.getByLabel("Vault key")).toHaveValue(/^[A-Za-z0-9+/]{43}=$/);
  expect(await activations("hosted")).toBe(1);
  await button(page, "Local hub").click();
  await button(page, "Workbench").click();
  await expect(page.getByLabel("Vault key")).toHaveValue("");
  await expect(button(page, "Check connection")).toBeEnabled();
  expect(await activations("hosted")).toBe(1);
  await key(page, "Escape");
  expect(await activations("journal")).toBe(0);
  await journal(page);
  expect(await activations("journal")).toBe(1);
  await send(page, "Check https://outbound.invalid/journal later");
  await expect(rows(page).first()).toContainText("outbound.invalid");
  await browse(page, "Files");
  await button(page, "Daily").click();
  await page
    .getByRole("region", { name: "Journal files" })
    .getByRole("button", { name: /^Open \d{4}-/ })
    .first()
    .click();
  await expect(page.getByRole("region", { name: "Daily Markdown" })).toContainText(
    "outbound.invalid",
  );
  expect(await activations("journal")).toBe(1);
  await page.reload();
  await page.waitForLoadState("networkidle");
  await context.setOffline(true);
  await context.setOffline(false);
  await page.waitForLoadState("networkidle");
  // Longer than a normal hub poll interval, including any background startup.
  await page.waitForTimeout(3100);
  expect(unexpected).toEqual([]);
});

test("a missing managed engine offers reload before accepting edits", async ({ page }) => {
  const module = /\/assets\/web-engine-[\w-]+\.js$/;
  await page.route(module, (route) => route.abort());
  await page.goto("/");
  await expect(page.getByText(/Couldn’t load the editing engine/)).toBeVisible();
  await expect(page.locator(".cm-content")).toHaveCount(0);
  await page.unroute(module);
  await button(page, "Try again").click();
  await expect(editor(page)).toBeVisible();
  await addNote(page, "Recovered", "First edit after retry");
  await key(page, "Mod+s");
  await page.reload();
  await expect(editor(page)).toContainText("First edit after retry");
});

test("background installation caches optional code without starting it", async ({ page }) => {
  await page.goto("/");
  await expect(editor(page)).toBeVisible();
  const idle = await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
    const paths = (
      await Promise.all(
        (await caches.keys()).map(async (key) =>
          (await (await caches.open(key)).keys()).map((request) => new URL(request.url).pathname),
        ),
      )
    ).flat();
    return {
      formatter: paths.some((p) => /\/oxfmt-.*\.wasm$/.test(p)),
      pdf: paths.some((p) => /\/Pdf-.*\.js$/.test(p)),
      started: performance
        .getEntriesByType("measure")
        .filter((e) => /^damai\.plugin\.(formatter|pdf|hosted|journal|zip)$/.test(e.name))
        .map((e) => e.name),
    };
  });
  expect(idle).toEqual({ formatter: true, pdf: true, started: [] });
  expect(page.workers().filter((w) => /format\.worker|pdf\.worker/.test(w.url()))).toHaveLength(0);
});
