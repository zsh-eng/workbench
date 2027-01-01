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
  await app.keyboard.type(":format");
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
  const dialog = app.getByRole("dialog", { name: "Settings" });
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

test("formatting cannot overwrite typing during a cold worker start", async ({ app }) => {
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

test("Journal documents format the active code without saving the draft", async ({ app }) => {
  const { journal, attach, doc } = await import("./journal-steps");
  await journal(app);
  await attach(app, "Document");
  await doc(app).click();
  await app.keyboard.insertText(sample);
  await doc(app).locator(".cm-line").nth(3).click();
  await key(app, "Alt+Shift+f");
  await expect(doc(app)).toContainText(formatted);
  await expect(button(app, "Send")).toBeDisabled();
});

test("an idle fence prepares changes locally, applies only on command and expires", async ({
  app,
}) => {
  const probe = await app.evaluateHandle(() => {
    let started = 0,
      stopped = 0,
      sent = 0;
    const timers = window.setTimeout;
    let expire: (() => void) | undefined;
    window.setTimeout = ((fn: TimerHandler, ms?: number, ...args: unknown[]) => {
      if (ms === 30_000 && typeof fn === "function") expire = () => fn();
      return timers(fn, ms, ...args);
    }) as typeof window.setTimeout;
    window.Worker = class extends Worker {
      constructor(url: string | URL, options?: WorkerOptions) {
        super(url, options);
        if (!String(url).includes("format.worker")) return;
        started++;
        const stop = this.terminate.bind(this);
        this.terminate = () => {
          stopped++;
          stop();
        };
        const post = this.postMessage.bind(this);
        this.postMessage = (message: unknown) => {
          sent++;
          post(message);
        };
      }
    };
    return { stats: () => [started, sent, stopped], expire: () => expire!() };
  });
  const stats = () => probe.evaluate((p) => p.stats());
  await addNote(app, "Sound", sample);
  const ed = editor(app);
  await ed.locator(".cm-line").first().click();
  await expect(ed).toBeFocused();
  // Wait past the cursor dwell interval. Plain prose must leave Oxfmt unloaded.
  await app.waitForTimeout(250);
  expect(await stats()).toEqual([0, 0, 0]);
  await ed.locator(".cm-line").nth(3).click();
  await expect.poll(stats).toEqual([1, 1, 0]);
  await expect
    .poll(async () => {
      const worker = app.workers().find((w) => w.url().includes("format.worker"));
      return worker?.evaluate(() =>
        performance
          .getEntriesByType("resource")
          .some((e) => e.name.includes("/oxfmt-") && e.name.endsWith(".wasm")),
      );
    })
    .toBe(true);
  await expect(ed).toContainText("n:number");
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText(formatted);
  expect(await stats()).toEqual([1, 1, 0]);
  await key(app, "Mod+z");
  await expect(ed).toContainText("n:number");
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText(formatted);
  expect(await stats()).toEqual([1, 2, 0]);
  await probe.evaluate((p) => p.expire());
  expect(await stats()).toEqual([1, 2, 1]);
});

test("two panes can finish formatting different files in reverse order", async ({ app }) => {
  await addNote(app, "Wind", sample);
  await key(app, "Mod+Backslash");
  await addNote(app, "Rain", '~~~json\n{"rain":true}\n~~~');
  const gate = await app.evaluateHandle(() => {
    const send = Worker.prototype.postMessage;
    let resume: (() => void) | undefined;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language !== "json") return Reflect.apply(send, this, [body, ...args]);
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

test("prepared changes follow the exact fence and document, even for equal-length edits", async ({
  app,
}) => {
  await addNote(app, "Tides", sample + "\n\n~~~ts\nfunction moon(n:number){return n>2}\n~~~");
  const replies = await app.evaluateHandle(() => {
    let count = 0;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.source?.includes("function tide"))
        this.addEventListener("message", () => count++, { once: true });
      return Reflect.apply(send, this, [body, ...args]);
    };
    return () => count;
  });
  const received = () => replies.evaluate((count) => count());
  const ed = editor(app);
  const lines = ed.locator(".cm-line");
  await lines.nth(3).click();
  await expect.poll(received).toBe(1);
  await lines.nth(9).click();
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText("function moon(n: number)");
  await expect(ed).toContainText("tide(n:number)");
  await lines.nth(3).click();
  await expect.poll(received).toBe(2);
  await key(app, "Home");
  await key(app, "Shift+End");
  await app.keyboard.insertText("function tide(n:number){return 123}");
  await key(app, "Alt+Shift+f");
  await expect(ed).toContainText("return 123;");
  await key(app, "Mod+z");
  await expect(ed).toContainText("return 123");
});

test("a failed speculative worker is discarded before the next command", async ({ app }) => {
  await addNote(app, "Current", sample);
  const probe = await app.evaluateHandle(() => {
    let terminated = false;
    const send = Worker.prototype.postMessage;
    Worker.prototype.postMessage = function (body, ...args) {
      if (body?.language !== "ts") return Reflect.apply(send, this, [body, ...args]);
      Worker.prototype.postMessage = send;
      const stop = this.terminate.bind(this);
      this.terminate = () => {
        terminated = true;
        stop();
      };
      this.dispatchEvent(new MessageEvent("message", { data: { error: "Engine failure" } }));
    };
    return () => terminated;
  });
  await editor(app).locator(".cm-line").nth(3).click();
  await expect.poll(() => probe.evaluate((stopped) => stopped())).toBe(true);
  await expect(editor(app)).toContainText("n:number");
  await key(app, "Alt+Shift+f");
  await expect(editor(app)).toContainText(formatted);
});
