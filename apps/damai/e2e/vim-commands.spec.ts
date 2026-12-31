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

test("Vim search paints during input, previews from the origin and keeps n/N stable on cancel", async ({
  app,
}) => {
  const content =
    "At dawn.\nThe harbour mouth.\nHarbour seals.\nA HARBOUR light.\nAnd again at the harbour.";
  await addNote(app, "Sea", content);
  await run(app, "Turn Vim on");
  const ed = editor(app);
  const hit = ed.locator(".cm-vimCurrent");
  const all = ed.locator(".cm-vimMatch");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await app.keyboard.type("gg0/");
  const f = app.getByRole("textbox", { name: "Search forward" });
  await expect(f).toBeFocused();
  // Held keys and paste have no keyup. Inspect the same input turn.
  await app.keyboard.down("h");
  expect(await hit.textContent({ timeout: 500 })).toBe("h");
  await app.keyboard.up("h");
  await app.keyboard.insertText("arb");
  expect(await all.allTextContents()).toEqual(["harb", "Harb", "HARB", "harb"]);
  expect(await hit.textContent()).toBe("harb");
  await f.fill("Harb");
  expect(await all.allTextContents()).toEqual(["Harb"]);
  await f.fill("harbour");
  await key(app, "Enter");
  await expect(block).toHaveText("h");
  await app.keyboard.type("n");
  await expect(block).toHaveText("H");
  await app.keyboard.type("?");
  const b = app.getByRole("textbox", { name: "Search backward" });
  await b.fill("harbour");
  expect(await hit.textContent()).toBe("harbour");
  await b.fill("HARBOUR");
  expect(await all.allTextContents()).toEqual(["HARBOUR"]);
  await b.fill("[");
  expect(await all.count()).toBe(0);
  await b.fill("dawn");
  await key(app, "Escape");
  await expect(block).toHaveText("H");
  await expect(ed.locator(".cm-searchMatch")).toHaveCount(0);
  await app.keyboard.type("n");
  await expect(block).toHaveText("H");
  await app.keyboard.type("n");
  await expect(block).toHaveText("h");
  await app.keyboard.type("N");
  await expect(block).toHaveText("H");
  await app.keyboard.type("gg0/");
  await f.fill("HARBOUR");
  await key(app, "Control+u");
  await expect(f).toHaveValue("");
  await expect(hit).toHaveCount(0);
  await key(app, "Escape");
  await expect(block).toHaveText("A");
  await expect(ed.locator(".cm-line")).toHaveText(content.split("\n"));
});

test("Vim keeps the operator range while previewing a search motion", async ({ app }) => {
  await addNote(app, "Search motion", "The first target and another target.");
  await run(app, "Turn Vim on");
  await app.keyboard.type("A!");
  await key(app, "Escape");
  await app.keyboard.type("gg0d/");
  await app.keyboard.insertText("target");
  const match = editor(app).locator(".cm-vimCurrent");
  await expect(match).toHaveText("target");
  await expect(editor(app)).toHaveText("The first target and another target.!");
  await key(app, "Enter");
  await expect(editor(app)).toHaveText("target and another target.!");
  await app.keyboard.type("u");
  await expect(editor(app)).toHaveText("The first target and another target.!");
});

test("Vim search cancels an abandoned delete before another pane receives focus", async ({
  app,
}) => {
  const text = "The first target and another target.";
  await addNote(app, "Origin", text);
  await open(app, "Weather log", true);
  await expect(panes(app)).toHaveCount(2);
  await run(app, "Turn Vim on");
  const a = app.locator('[data-pane][aria-label="Origin.md"] .cm-content');
  const b = app.locator('[data-pane][aria-label$="Weather log.md"] .cm-content');
  await a.click();
  await app.keyboard.type("gg0d/");
  await app.keyboard.insertText("target");
  await expect(a.locator(".cm-vimCurrent")).toHaveText("target");
  await b.click();
  await expect(b).toBeFocused();
  await expect(app.getByRole("textbox", { name: "Search forward" })).toHaveCount(0);
  await app.keyboard.type("w");
  await expect(b).toBeFocused();
  await a.click();
  await app.keyboard.type("w");
  await expect(a).toHaveText(text);
});

test("Vim search validates before accepting a destructive motion and handles braces and empty hits", async ({
  app,
}) => {
  const content = "The target, {two} and Target.\nOnly one.\nAnother line.";
  await addNote(app, "Pattern", content);
  await run(app, "Turn Vim on");
  const f = app.getByRole("textbox", { name: "Search forward" });
  const ed = editor(app);
  const hit = ed.locator(".cm-vimCurrent");
  const block = focus(app).locator(".cm-fat-cursor.cm-cursor-primary");
  await app.keyboard.type("gg0/");
  await f.fill("{");
  await expect(hit).toHaveText("{");
  await f.fill("^");
  await expect(ed.locator(".cm-vimPoint")).toHaveCount(1);
  await f.fill("target\\C");
  await expect(ed.locator(".cm-vimMatch")).toHaveCount(1);
  await f.fill("Target\\c");
  await expect(ed.locator(".cm-vimMatch")).toHaveCount(2);
  await f.fill("target");
  await key(app, "Enter");
  await expect(block).toHaveText("t");
  for (const bad of ["\\q", "/path", "["]) {
    await app.keyboard.type("gg0d/");
    await f.fill(bad);
    await expect(app.getByRole("status").filter({ hasText: "Incomplete pattern" })).toBeVisible();
    await key(app, "Enter");
    await expect(ed.locator(".cm-line")).toHaveText(content.split("\n"));
    await app.keyboard.type("n");
    await expect(block).toHaveText("t");
  }
  await app.keyboard.type("gg0/");
  await f.fill("Only");
  await expect(hit).toHaveText("Only");
  await key(app, "Enter");
  await expect(block).toHaveText("O");
});

test("Vim search lets Escape supersede a pending offscreen reveal before paint", async ({
  app,
}) => {
  await addNote(app, "Long note", "Start\n" + "A longer line here\n".repeat(400) + "Destination");
  await run(app, "Turn Vim on");
  await app.keyboard.type("gg0");
  const scroll = focus(app).locator(".cm-scroller");
  await expect(scroll.locator(".cm-line").first()).toHaveText("Start");
  await expect(scroll.locator(".cm-line").first()).toBeInViewport();
  const start = await scroll.evaluate((el) => el.scrollTop);
  await app.keyboard.type("/");
  const f = app.getByRole("textbox", { name: "Search forward" });
  await f.evaluate((node) => {
    const input = node as HTMLInputElement;
    input.value = "Destination";
    input.dispatchEvent(new InputEvent("input", { bubbles: true }));
    input.dispatchEvent(
      new KeyboardEvent("keydown", {
        bubbles: true,
        cancelable: true,
        key: "Escape",
        code: "Escape",
        keyCode: 27,
      }),
    );
  });
  await expect(f).toHaveCount(0);
  await app.evaluate(
    () =>
      new Promise<void>((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))),
  );
  expect(Math.abs((await scroll.evaluate((el) => el.scrollTop)) - start)).toBeLessThan(2);
});

test("Vim search keeps typing inside the prompt across a synced edit and drops a pending delete", async ({
  app,
  context,
}) => {
  const line = "The address is here.";
  await addNote(app, "Window", line);
  const other = await context.newPage();
  try {
    await other.goto("/");
    await expect(editor(other)).toBeVisible();
    await open(other, "Window");
    await expect(editor(other)).toHaveText(line);
    await editor(other).click();
    await key(other, "End");
    await app.bringToFront();
    await run(app, "Turn Vim on");
    await editor(app).click();
    await app.keyboard.type("gg0d/a");
    const field = app.getByRole("textbox", { name: "Search forward" });
    await expect(field).toBeFocused();
    await other.keyboard.insertText(" More.");
    await key(other, "Mod+s");
    await expect(editor(app)).toHaveText(line + " More.");
    await expect(field).toBeFocused();
    await app.keyboard.type("dd");
    await expect(field).toHaveValue("add");
    await expect(editor(app).locator(".cm-vimCurrent")).toHaveText("add");
    await key(app, "Enter");
    await expect(editor(app)).toHaveText(line + " More.");
    await expect(focus(app).locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("a");
  } finally {
    await other.close();
  }
});

test("Vim search preserves the previous edit after a missed operator and repaints after Cmd-F", async ({
  app,
}) => {
  const line = "prefix target more target";
  await addNote(app, "Repeat", line);
  await run(app, "Turn Vim on");
  await app.keyboard.type("A!");
  await key(app, "Escape");
  await app.keyboard.type("gg0d/absent");
  await key(app, "Enter");
  await expect(editor(app)).toHaveText(line + "!");
  await app.keyboard.type("/target");
  await key(app, "Enter");
  await expect(editor(app).locator(".cm-searchMatch")).toHaveCount(2);
  await key(app, "Mod+f");
  const find = app.getByRole("textbox", { name: "Find in note" });
  await expect(find).toBeFocused();
  await key(app, "Escape");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.type("n");
  await expect(editor(app).locator(".cm-searchMatch")).toHaveCount(2);
  await app.keyboard.type(".");
  await expect(editor(app)).toHaveText(line + "!!");
});

test("Vim search operators keep Neovim's line breaks, registers and indentation across lines", async ({
  app,
}) => {
  const source = ["Across the cove", "target one", "edge", "  target two", "end"];
  await addNote(app, "Waterline", source.join("\n"));
  await run(app, "Turn Vim on");
  const rows = editor(app).locator(".cm-line");
  const operation = async (command: string, expected: string[]) => {
    await app.keyboard.type(command);
    await key(app, "Enter");
    expect(await rows.allTextContents()).toEqual(expected);
    await key(app, "u");
    expect(await rows.allTextContents()).toEqual(source);
  };
  await operation("gg0d/target", source.slice(1));
  await operation("gg0ld/target", ["A", ...source.slice(1)]);
  await operation("3G0ld/target", [...source.slice(0, 2), "etarget two", "end"]);
  await operation("3G0d?target", [source[0], ...source.slice(2)]);
  await app.keyboard.type("gg0y/target");
  await key(app, "Enter");
  await key(app, "p");
  expect(await rows.allTextContents()).toEqual([source[0], ...source]);
});
