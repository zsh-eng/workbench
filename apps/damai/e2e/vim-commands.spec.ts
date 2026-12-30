import { expect, type Page } from "@playwright/test";
import { addNote, editor, field, focus, key, open, panes, run, test } from "./steps";

test("Vim takes literal Space for replace, find and till before the leader", async ({ app }) => {
  await addNote(app, "Whitespace", "abc\nad b\ncd e");
  await run(app, "Turn Vim on");
  const lines = editor(app).locator(".cm-line");
  await app.keyboard.type("gg0r");
  await key(app, "Space");
  await key(app, "l");
  expect(await lines.first().textContent()).toBe(" bc");
  await expect(focus(app).locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("b");
  await app.keyboard.type("2G0f");
  await key(app, "Space");
  await app.keyboard.type("r-");
  await app.keyboard.type("3G0t");
  await key(app, "Space");
  await app.keyboard.type("r-");
  expect(await lines.allTextContents()).toEqual([" bc", "ad-b", "c- e"]);
  await expect(app.getByLabel("Leader keys")).toHaveCount(0);
  await key(app, "Space");
  await expect(app.getByLabel("Leader keys")).toBeVisible();
  await key(app, "Escape");
});

// Hold just this draft at the writer boundary. The app still exercises
// its real editor, draft journal, worker reply handling and vault commit.
async function pendingWrite(app: Page) {
  const pending = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let release: ((fail: boolean) => void) | undefined;
    Worker.prototype.postMessage = function (message, ...args) {
      if (!message?.base || message.text !== "abc!")
        return Reflect.apply(post, this, [message, ...args]);
      Worker.prototype.postMessage = post;
      release = (fail) => {
        if (fail) {
          const data = { token: message.token, error: "Draft write failed" };
          this.dispatchEvent(new MessageEvent("message", { data }));
        } else post.call(this, message);
      };
    };
    return { ready: () => !!release, resume: (fail: boolean) => release!(fail) };
  });
  await app.keyboard.type("A!");
  await key(app, "Escape");
  await app.keyboard.type(":wq");
  await key(app, "Enter");
  await expect.poll(() => pending.evaluate((job) => job.ready())).toBe(true);
  return (fail = false) => pending.evaluate((job, error) => job.resume(error), fail);
}

test(":wq closes only its original pane and respects a palette opened during the save", async ({
  app,
}) => {
  await addNote(app, "Ledger", "abc");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await run(app, "Turn Vim on");
  const finish = await pendingWrite(app);
  await key(app, "Control+h");
  await open(app, "Weather log");
  await key(app, "Mod+p");
  await field(app).fill("Ledger");
  await expect(panes(app)).toHaveCount(2);
  await finish();
  await expect(panes(app)).toHaveCount(1);
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
  await expect(field(app)).toBeFocused();
  await key(app, "Enter");
  await expect(editor(app)).toHaveText("abc!");
});

test("a failed :wq leaves both the requested tab and the new tab open", async ({ app }) => {
  await addNote(app, "Ledger", "abc");
  await run(app, "Show tab bar");
  await run(app, "Turn Vim on");
  const finish = await pendingWrite(app);
  await open(app, "Weather log");
  await finish(true);
  await expect(app.getByText("Draft write failed", { exact: true })).toBeVisible();
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
  const tab = app.getByRole("tab", { name: "Ledger", exact: true });
  await expect(tab).toBeVisible();
  await tab.click();
  await expect(editor(app)).toHaveText("abc!");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.type(":wq");
  await key(app, "Enter");
  await expect(tab).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
});
