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
