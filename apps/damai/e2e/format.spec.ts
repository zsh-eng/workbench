import { releases } from "./releases";
import { expect } from "@playwright/test";
import { addNote, button, editor, key, run, test } from "./steps";

const sample = "Before\n\n~~~ts\nfunction tide(n:number){return n>2}\n~~~\n\nAfter";
const formatted = "function tide(n: number) {";
test("format a fence offline, mirror into a split, undo once and format the whole note", async ({
  page: app,
  baseURL,
  browserName,
}) => {
  // setOffline in Playwright WebKit blocks even the service worker's
  // cached responses. Shut the origin down before loading the formatter.
  const site = await releases(baseURL!);
  try {
    await app.goto(site.url);
    await app.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await app.reload();
    await expect(editor(app)).toBeVisible();
    await expect.poll(() => app.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  } finally {
    site.close();
  }
  if (browserName === "chromium") await app.context().setOffline(true);
  await addNote(app, "Pier", sample);
  await key(app, "Mod+Backslash");
  await run(app, "Turn Vim on");
  const ed = editor(app);
  await app.keyboard.type("gg3j0");
  await expect(ed.locator(".dm-keyword").first()).toBeVisible();
  await app.keyboard.type(":formatcode");
  await key(app, "Enter");
  await expect(ed).toContainText(formatted);
  await expect(app.locator(".cm-content").first()).toContainText(formatted);
  await key(app, "u");
  await expect(ed).toContainText("n:number");
  await expect(ed).not.toContainText(formatted);
  await app.keyboard.type("gg");
  await run(app, "Format Markdown note");
  await expect(ed).toContainText(formatted);
  await expect(ed).toContainText("Before");
  await expect(ed).toContainText("After");
});

test("four-space tab stops apply immediately to both typing and formatting", async ({ app }) => {
  await addNote(app, "Harbor", sample);
  await key(app, "Mod+,");
  const dialog = app.getByRole("complementary", { name: "Settings" });
  await dialog.getByRole("button", { name: "Editor", exact: true }).click();
  await button(app, "4 spaces").click();
  await key(app, "Escape");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg3j0i");
  await key(app, "Tab");
  const lines = editor(app).locator(".cm-line");
  await expect
    .poll(() => lines.nth(3).textContent())
    .toBe("    function tide(n:number){return n>2}");
  await key(app, "Shift+Tab");
  await expect.poll(() => lines.nth(3).textContent()).toBe("function tide(n:number){return n>2}");
  await key(app, "Escape");
  await key(app, "Alt+Shift+f");
  await expect.poll(() => lines.nth(4).textContent()).toBe("    return n > 2;");
  await key(app, "Mod+s");
  await app.reload();
  await expect(editor(app)).toContainText(formatted);
  await expect.poll(() => editor(app).evaluate((el) => getComputedStyle(el).tabSize)).toBe("4");
});

test("a delayed format cannot overwrite newer typing", async ({ app }) => {
  await addNote(app, "Buoy", sample);
  const gate = await app.evaluateHandle(() => {
    const send = Worker.prototype.postMessage;
    let resume: (() => void) | undefined;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language !== "ts") return Reflect.apply(send, this, [body, ...args]);
      Worker.prototype.postMessage = send;
      resume = () => Reflect.apply(send, this, [body, ...args]);
    };
    return { ready: () => !!resume, resume: () => resume!() };
  });
  await editor(app).locator(".cm-line").nth(3).click();
  await run(app, "Format code block");
  await expect.poll(() => gate.evaluate((g) => g.ready())).toBe(true);
  await key(app, "End");
  await app.keyboard.insertText(" // new");
  await gate.evaluate((g) => g.resume());
  await expect(app.getByText("The note changed. Run format again.")).toBeVisible();
  await expect(editor(app)).toContainText("n:number");
  await expect(editor(app)).toContainText("// new");
});

test("Journal documents format the active code in place", async ({ app }) => {
  const { journal, attach, doc } = await import("./journal-steps");
  await journal(app);
  await attach(app, "Document");
  await doc(app).click();
  await app.keyboard.insertText(sample);
  await doc(app).locator(".cm-line").nth(3).click();
  await key(app, "Alt+Shift+f");
  await expect(doc(app)).toContainText(formatted);
  await expect(button(app, "Send")).not.toBeVisible();
});

test("one warm desktop worker survives inactivity and sees no text until commanded", async ({
  app,
}) => {
  await app.clock.install();
  await app.reload();
  const worker = () => app.workers().find((w) => w.url().includes("format.worker"));
  await expect
    .poll(async () =>
      worker()?.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((e) => e.name.includes("/oxfmt-") && e.name.endsWith(".wasm")),
      ),
    )
    .toBe(true);
  const first = worker();
  const probe = await app.evaluateHandle(() => {
    const requests: string[] = [];
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language) requests.push(body.language);
      return Reflect.apply(send, this, [body, ...args]);
    };
    return () => requests;
  });
  const sent = () => probe.evaluate((read) => read());
  await addNote(app, "Sound", sample + "\n\n~~~js\nconst sun=3\n~~~");
  const ed = editor(app);
  await ed.locator(".cm-line").nth(3).click();
  await key(app, "End");
  await app.keyboard.insertText(" // tide");
  await app.waitForTimeout(320);
  await app.clock.fastForward(31_000);
  expect(await sent()).toEqual([]);
  expect(worker()).toBe(first);
  await expect(ed).toContainText("n:number");
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText(formatted);
  await expect(ed).toContainText("const sun = 3;");
  await key(app, "Mod+z");
  await expect(ed).toContainText("const sun=3");
  await expect(ed).toContainText("// tide");
  await app.clock.fastForward(31_000);
  expect(worker()).toBe(first);
  await ed.locator(".cm-line").first().click();
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText(formatted);
  expect(await sent()).toEqual(["markdown", "markdown"]);
  expect(worker()).toBe(first);
});

test("two panes can finish formatting different files in reverse order", async ({ app }) => {
  await addNote(app, "Wind", sample);
  await key(app, "Mod+Backslash");
  await addNote(app, "Rain", '~~~json\n{"rain":true}\n~~~');
  const gate = await app.evaluateHandle(() => {
    const send = Worker.prototype.postMessage;
    let resume: (() => void) | undefined;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language !== "markdown") return Reflect.apply(send, this, [body, ...args]);
      Worker.prototype.postMessage = send;
      resume = () => Reflect.apply(send, this, [body, ...args]);
    };
    return { ready: () => !!resume, resume: () => resume!() };
  });
  const left = app.locator(".cm-content").first(),
    right = app.locator(".cm-content").last();
  await right.locator(".cm-line").nth(1).click();
  await key(app, "Alt+Shift+f");
  await expect.poll(() => gate.evaluate((g) => g.ready())).toBe(true);
  await left.locator(".cm-line").nth(3).click();
  await key(app, "Alt+Shift+f");
  await expect(left).toContainText(formatted);
  await gate.evaluate((g) => g.resume());
  await expect(right).toContainText('{ "rain": true }');
  await expect(left).toBeFocused();
  await expect(left).toContainText(formatted);
});

test("Vim format targets the whole note and formatcode limits the edit to one fence", async ({
  app,
}) => {
  await addNote(app, "Tides", sample + "\n\n~~~js\nconst sun=3\n~~~");
  await run(app, "Turn Vim on");
  const ed = editor(app);
  await app.keyboard.type("gg3j0:formatcode");
  await key(app, "Enter");
  await expect(ed).toContainText(formatted);
  await expect(ed).toContainText("const sun=3");
  await key(app, "u");
  for (const command of [":format", ":formatnote"]) {
    await app.keyboard.type("gg" + command);
    await key(app, "Enter");
    await expect(ed).toContainText(formatted);
    await expect(ed).toContainText("const sun = 3;");
    await key(app, "u");
    await expect(ed).toContainText("n:number");
    await expect(ed).toContainText("const sun=3");
  }
});

test("an engine failure retires the worker and the next command recovers", async ({ app }) => {
  await addNote(app, "Current", sample);
  const probe = await app.evaluateHandle(() => {
    let terminated = false;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language !== "markdown") return Reflect.apply(send, this, [body, ...args]);
      Worker.prototype.postMessage = send;
      const stop = this.terminate.bind(this);
      this.terminate = () => {
        terminated = true;
        stop();
      };
      this.dispatchEvent(
        new MessageEvent("message", { data: { error: "Engine failure", recycle: true } }),
      );
    };
    return () => terminated;
  });
  await editor(app).locator(".cm-line").nth(3).click();
  await key(app, "Alt+Shift+f");
  await expect.poll(() => probe.evaluate((stopped) => stopped())).toBe(true);
  await expect(editor(app)).toContainText("n:number");
  await key(app, "Alt+Shift+f");
  await expect(editor(app)).toContainText(formatted);
});

test("widening a narrow Mac window warms the engine without a format command", async ({ app }) => {
  await app.setViewportSize({ width: 650, height: 800 });
  await app.addInitScript(() => {
    window.damaiNative = {
      platform: "macos",
      async saveBlob() {
        return false;
      },
    };
  });
  await app.reload();
  await expect(app.locator('[data-platform="ios"]').first()).toBeVisible();
  const workers = () => app.workers().filter((w) => w.url().includes("format.worker"));
  expect(workers()).toHaveLength(0);
  await app.setViewportSize({ width: 1240, height: 800 });
  await expect.poll(() => workers().length).toBe(1);
});

test("the warm formatter survives a cached visit and stops on document replacement", async ({
  app,
}) => {
  const workers = () => app.workers().filter((w) => w.url().includes("format.worker"));
  await expect.poll(() => workers().length).toBe(1);
  const engine = workers()[0];
  await app.setViewportSize({ width: 640, height: 820 });
  await expect(app.locator('[data-platform="ios"]').first()).toBeVisible();
  await app.setViewportSize({ width: 1240, height: 820 });
  await expect(app.locator('[data-platform="ios"]').first()).toBeHidden();
  const hide = (persisted: boolean) =>
    app.evaluate((persisted) => {
      window.dispatchEvent(new PageTransitionEvent("pagehide", { persisted }));
    }, persisted);
  await hide(true);
  expect(workers()[0]).toBe(engine);
  await hide(false);
  await expect.poll(() => workers().length).toBe(0);
});

test("leaving before idle cancels a pending formatter startup", async ({ page }) => {
  await page.addInitScript(() => {
    const root = () => document.documentElement;
    window.requestIdleCallback = () => {
      root().dataset.warm = "waiting";
      return 42;
    };
    window.cancelIdleCallback = (id) => {
      if (id === 42) root().dataset.warm = "canceled";
    };
  });
  await page.goto("/");
  const html = page.locator("html");
  await expect(html).toHaveAttribute("data-warm", "waiting");
  await page.evaluate(() => window.dispatchEvent(new Event("beforeunload")));
  await expect(html).toHaveAttribute("data-warm", "canceled");
});
