import { expect, type Page } from "@playwright/test";
import { addNote, button, editor, field, focus, key, open, panes, run, test } from "./steps";

const tab = (page: Page, n: number) =>
  focus(page).getByRole("tab", { name: "Tide log · " + n, exact: true });
test("two tabs of one note keep separate selections and undo as a third split edits it", async ({
  app,
}, info) => {
  await addNote(app, "Tide log", "North cove");
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await key(app, "ArrowRight");
  await run(app, "Duplicate tab");
  await expect(button(app, "Open tabs, Tide log · 2")).toBeVisible();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "ArrowRight");
  await app.keyboard.insertText(" at noon");
  await expect(editor(app)).toHaveText("North cove at noon");
  await run(app, "Show tab bar");
  await tab(app, 1).click();
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("!");
  await expect(editor(app)).toHaveText("N!orth cove at noon");
  await tab(app, 2).click();
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("?");
  await expect(editor(app)).toHaveText("N!orth cove at noon?");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("⚓ ");
  const both = app.locator(".cm-content");
  const pair = (s: string) => expect(both).toHaveText([s, s]);
  await pair("⚓ N!orth cove at noon?");
  await app.screenshot({ path: info.outputPath("views.png") });
  await panes(app).first().getByRole("tab", { name: "Tide log · 1" }).click();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+z");
  await pair("⚓ North cove at noon?");
  await tab(app, 2).click();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+z");
  await pair("⚓ North cove at noon");
  await tab(app, 1).click();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+Shift+z");
  await pair("⚓ N!orth cove at noon");
  await key(app, "Mod+s");
  await app.reload();
  await pair("⚓ N!orth cove at noon");
  await expect(tab(app, 1)).toHaveAttribute("aria-selected", "true");
  await tab(app, 2).click();
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText(".");
  await pair("⚓ N!orth cove at noon.");
  await run(app, "Close tab");
  await expect(tab(app, 2)).toHaveCount(0);
  await run(app, "Reopen closed tab");
  await expect(tab(app, 2)).toHaveAttribute("aria-selected", "true");
  await expect(focus(app)).toHaveAttribute("aria-label", "Tide log.md");
});

test("a saved viewport follows its opening line through an insertion above a dormant tab", async ({
  app,
}) => {
  const content = Array.from(
    { length: 200 },
    (_, i) => "Observation " + (i + 1) + " at the pier",
  ).join("\n");
  await addNote(app, "Tide log", content);
  await run(app, "Show tab bar");
  const scroller = focus(app).locator(".cm-scroller");
  await scroller.evaluate((node) => (node.scrollTop = 1800));
  const first = async () =>
    scroller.evaluate((node) => {
      const top = node.getBoundingClientRect().top;
      const line = Array.from(node.querySelectorAll(".cm-line")).find(
        (l) => l.getBoundingClientRect().top >= top + 1,
      );
      return [line?.textContent, (line?.getBoundingClientRect().top ?? 0) - top] as const;
    });
  await expect
    .poll(first)
    .toMatchObject([expect.stringMatching(/^Observation [4-9]\d/), expect.any(Number)]);
  const anchor = await first();
  await run(app, "Duplicate tab");
  await expect(tab(app, 2)).toHaveAttribute("aria-selected", "true");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await expect.poll(() => scroller.evaluate((node) => node.scrollTop)).toBeLessThan(100);
  await app.keyboard.insertText("Earlier entries\n".repeat(15));
  // The caret belongs after the last inserted line. WebKit may keep the
  // original opening line pinned while the new lines scroll above it.
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await expect(editor(app).locator(".cm-line").first()).toHaveText("Earlier entries");
  await tab(app, 1).click();
  await expect(editor(app)).toBeFocused();
  // WebKit rounds scrollTop independently of fractional line heights.
  // Compare the real rendered line and tolerate one physical CSS pixel.
  const followsAnchor = () =>
    expect
      .poll(async () => {
        const [text, offset] = await first();
        return text === anchor[0] ? Math.abs(offset - anchor[1]) : Infinity;
      })
      .toBeLessThanOrEqual(1);
  await followsAnchor();
  await tab(app, 2).click();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("Before dawn\n".repeat(12));
  await key(app, "Mod+s");
  await app.reload();
  await expect(tab(app, 2)).toHaveAttribute("aria-selected", "true");
  await tab(app, 1).click();
  await expect(editor(app)).toBeFocused();
  await followsAnchor();
});

test("browser windows reload their own layout while sharing durable text", async ({
  app,
  context,
}) => {
  await addNote(app, "Tide log", "North cove");
  await run(app, "Duplicate tab");
  await expect(button(app, "Open tabs, Tide log · 2")).toBeVisible();
  // Force a persisted starting layout without assuming a particular debounce.
  await app.reload();
  await expect(button(app, "Open tabs, Tide log · 2")).toBeVisible();
  // Older installed shells parse only strings. A fresh window on the new
  // shell still gets the extra view, even without this window's session.
  const legacy = await app.evaluate(
    () => JSON.parse(localStorage.getItem("damai.ui.sample")!).layout.root,
  );
  for (const records of [legacy.tabs, legacy.back, legacy.forward])
    expect(records.every((item: unknown) => typeof item === "string")).toBe(true);
  expect(legacy.tabs).toContain(legacy.current);
  const other = await context.newPage();
  try {
    await other.goto(app.url());
    await expect(editor(other)).toBeVisible();
    await expect(button(other, "Open tabs, Tide log · 2")).toBeVisible();
    await open(other, "Tide log");
    await expect(editor(other)).toBeFocused();
    await key(other, "Mod+a");
    await key(other, "ArrowRight");
    await other.keyboard.insertText(" at noon");
    await expect(editor(other)).toHaveText("North cove at noon");
    await key(other, "Mod+s");
    await expect(editor(app)).toHaveText("North cove at noon");
    await open(other, "Field recordings");
    await other.reload();
    await expect(focus(other)).toHaveAttribute("aria-label", /Field recordings\.md$/);
    await app.reload();
    await expect(button(app, "Open tabs, Tide log · 2")).toBeVisible();
    await expect(editor(app)).toHaveText("North cove at noon");
    await other.reload();
    await expect(focus(other)).toHaveAttribute("aria-label", /Field recordings\.md$/);
  } finally {
    await other.close();
  }
});

for (const method of ["drag", "reopen"]) {
  test(
    method + " retains each side's undo when both panes have the same primary view key",
    async ({ app }) => {
      await addNote(app, "Tide log", "North cove");
      await run(app, "Show tab bar");
      await key(app, "Mod+Backslash");
      await expect(panes(app)).toHaveCount(2);
      await expect(editor(app)).toBeFocused();
      await key(app, "Mod+a");
      await key(app, "ArrowRight");
      await app.keyboard.insertText(" at noon");
      await expect(app.locator(".cm-content")).toHaveText([
        "North cove at noon",
        "North cove at noon",
      ]);
      if (method === "drag") {
        const both = app.getByRole("tab", { name: "Tide log", exact: true });
        await expect(both).toHaveCount(2);
        await both.last().dragTo(both.first());
      } else {
        await run(app, "Close tab");
        await expect(panes(app)).toHaveCount(1);
        await run(app, "Reopen closed tab");
      }
      await expect(panes(app)).toHaveCount(1);
      await expect(tab(app, method === "drag" ? 1 : 2)).toHaveAttribute("aria-selected", "true");
      await expect(editor(app)).toBeFocused();
      await key(app, "Mod+z");
      await expect(editor(app)).toHaveText("North cove");
      await key(app, "Mod+Shift+z");
      await expect(editor(app)).toHaveText("North cove at noon");
      await tab(app, method === "drag" ? 2 : 1).click();
      await expect(editor(app)).toBeFocused();
      await key(app, "Mod+z");
      await expect(editor(app)).toHaveText(" at noon");
    },
  );
}

test("opening a specific duplicate beside the current view uses the chosen tab's caret", async ({
  app,
}) => {
  await addNote(app, "Tide log", "North cove");
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await run(app, "Duplicate tab");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "ArrowRight");
  await button(app, "Open tabs, Tide log · 2").click();
  await field(app).fill("Tide log");
  await expect(app.getByRole("option").first()).toContainText("Tide log · 1");
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("The ");
  await expect(app.locator(".cm-content")).toHaveText(["The North cove", "The North cove"]);
});

test("a delayed attachment never edits a replacement view outside its undo history", async ({
  app,
}) => {
  await addNote(app, "Tide log", "North cove");
  await run(app, "Duplicate tab");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText(" at noon");
  await run(app, "Show tab bar");
  const chooser = app.waitForEvent("filechooser");
  await run(app, "Add attachment");
  const picker = await chooser;
  await tab(app, 1).click();
  await expect(editor(app)).toBeFocused();
  await picker.setFiles({
    name: "waves.md",
    mimeType: "text/markdown",
    buffer: Buffer.from("one"),
  });
  await expect(
    app.getByText("Files saved in Attachments. The original tab is no longer active."),
  ).toBeVisible();
  await expect(editor(app)).toHaveText("North cove at noon");
  await tab(app, 2).click();
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+z");
  await expect(editor(app)).toHaveText("North cove");
  await open(app, "waves");
  await expect(editor(app)).toHaveText("one");
});

test("reloading a bare window keeps its vault after another window switches", async ({
  app,
  context,
}) => {
  const original = button(app, "Vault menu");
  await expect(original).toHaveText(/Fieldwork/);
  const other = await context.newPage();
  try {
    await other.goto(app.url());
    await expect(editor(other)).toBeVisible();
    await run(other, "New vault");
    await other.getByRole("textbox", { name: "New vault" }).fill("Elsewhere");
    await Promise.all([other.waitForURL("**/?vault=*"), key(other, "Enter")]);
    await expect(button(other, "Vault menu")).toHaveText(/Elsewhere/);
    await app.reload();
    await expect(original).toHaveText(/Fieldwork/);
    await expect(editor(app)).toBeVisible();
    const fresh = await context.newPage();
    try {
      await fresh.goto(app.url());
      await expect(button(fresh, "Vault menu")).toHaveText(/Elsewhere/);
    } finally {
      await fresh.close();
    }
  } finally {
    await other.close();
  }
});

for (const blocked of ["localStorage", "sessionStorage"] as const) {
  test("restores duplicate tabs and carets with a failed " + blocked + " copy", async ({ app }) => {
    await addNote(app, "Tide log", "North cove");
    await app.reload();
    await expect(editor(app)).toHaveText("North cove");
    // A stale copy exists. Only the other store can accept new state.
    await app.evaluate((blocked) => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (this === window[blocked] && /^damai\.(ui|carets)\./.test(key))
          throw new DOMException("Full", "QuotaExceededError");
        write.call(this, key, value);
      };
    }, blocked);
    await run(app, "Duplicate tab");
    const second = button(app, "Open tabs, Tide log · 2");
    await expect(second).toBeVisible();
    await expect(editor(app)).toBeFocused();
    await key(app, "Mod+a");
    await key(app, "ArrowLeft");
    await key(app, "ArrowRight");
    if (blocked === "localStorage") {
      // Its JSON can be damaged as well. Reading a healthy private
      // layout should not depend on decoding the shared preferences.
      await app.addInitScript(() => {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith("damai.ui.")) localStorage.setItem(key, "{");
        }
      });
    } else {
      // A syntactically valid cache with a damaged row shouldn't mask
      // the last usable shared position.
      await app.addInitScript(() => {
        for (const key of Object.keys(localStorage))
          if (key.startsWith("damai.carets."))
            sessionStorage.setItem(key, JSON.stringify([["pane/tab", null]]));
      });
    }
    await app.reload();
    await expect(second).toBeVisible();
    // Reload deliberately leaves the keyboard closed until the editor
    // is focused. Focusing without a pointer must retain the caret.
    await editor(app).focus();
    await expect(editor(app)).toBeFocused();
    await app.keyboard.insertText("!");
    await expect(editor(app)).toHaveText("N!orth cove");
  });
}

test("saving a layout keeps migrated writing defaults and independent preferences", async ({
  app,
}) => {
  await app.addInitScript(() => {
    if (sessionStorage.getItem("injected")) return;
    sessionStorage.setItem("injected", "1");
    localStorage.setItem(
      "damai.ui.sample",
      JSON.stringify({
        settings: { font: "serif", fontSize: 18, lineHeight: 1.54, measure: 75, vim: true },
      }),
    );
  });
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await app.reload();
  await expect(editor(app)).toBeVisible();
  const saved = await app.evaluate(() => JSON.parse(localStorage.getItem("damai.ui.sample")!));
  expect(saved).toMatchObject({
    typography: 1,
    settings: { font: "sans", fontSize: 15, lineHeight: 1.5, measure: 61, vim: true },
  });
});

test("a malformed preference never blocks commands after a reload", async ({ app }) => {
  await app.addInitScript(() =>
    localStorage.setItem("damai.ui.sample", JSON.stringify({ settings: false })),
  );
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await run(app, "Duplicate tab");
  await expect(focus(app).getByRole("button", { name: /^Open tabs, .* · 2$/ })).toBeVisible();
});
