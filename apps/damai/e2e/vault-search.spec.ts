import { expect, type Locator } from "@playwright/test";
import {
  addNote,
  button,
  holdPublication,
  editor,
  field,
  focus,
  key,
  panes,
  run,
  test,
} from "./steps";

// The confirming event may arrive after compositionend with no composition flag.
async function confirmCandidate(input: Locator) {
  const untouched = await input.evaluate((el) => {
    const event = new KeyboardEvent("keydown", {
      bubbles: true,
      cancelable: true,
      key: "Enter",
      code: "Enter",
    });
    Object.defineProperty(event, "keyCode", { value: 229 });
    return el.dispatchEvent(event);
  });
  expect(untouched).toBe(true);
  await expect(input).toBeFocused();
}

test("vault search stays beside the editor and opens the exact Unicode hit in a split", async ({
  app,
}) => {
  await addNote(
    app,
    "Orchard",
    [
      "# Orchard",
      "",
      "- [ ] " + "pear trees ".repeat(7) + "🍐 in a bowl of crème brûlée",
      "## Later heading",
    ].join("\n"),
  );
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox", { name: "Search vault" });
  const tree = app.getByRole("tree");
  const before = await focus(app).boundingBox();
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await expect(tree).toHaveCount(0);
  await expect(app.getByRole("dialog")).toHaveCount(0);
  expect((await focus(app).boundingBox())!.width).toBe(before!.width);

  await input.fill("body:creme");
  const row = search.getByRole("option", { selected: true });
  await expect(row).toContainText("bowl of crème brûlée");
  await expect(row).not.toContainText("Later heading");
  await expect(row).toContainText("L3");
  await expect(row.locator("mark")).toHaveText("crème");
  await expect(row.locator("mark")).toBeInViewport({ ratio: 1 });

  // Do not let a queued Enter use the previous query’s span.
  await input.fill('body:"brulee"');
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app).locator(".dm-pulse")).toHaveText("brûlée");
  await expect(editor(app)).toBeFocused();
  await expect(input).toHaveValue('body:"brulee"');
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await app.keyboard.insertText("path:Coast");
  await expect(input).toHaveValue("path:Coast");
  await key(app, "Escape");
  await expect(tree).toBeVisible();
  await expect(editor(app)).toBeFocused();
});

test("search uses the current width when the resize event has not arrived", async ({ app }) => {
  // Keep real viewport changes, but hold their notification until after the
  // keystroke. Both directions can happen between two animation frames.
  const resize = await app.evaluateHandle(() => {
    const pause = (e: Event) => e.stopImmediatePropagation();
    window.addEventListener("resize", pause, true);
    return () => {
      window.removeEventListener("resize", pause, true);
      window.dispatchEvent(new Event("resize"));
    };
  });
  try {
    await app.setViewportSize({ width: 320, height: 568 });
    await key(app, "Mod+Shift+f");
    await expect(
      app.getByRole("complementary", { name: "Quick actions" }).getByRole("combobox"),
    ).toBeFocused();
    await key(app, "Escape");
    await expect(app.getByRole("complementary", { name: "Quick actions" })).not.toBeVisible();
    await app.setViewportSize({ width: 1230, height: 740 });
    await key(app, "Mod+Shift+f");
    const sidebar = app.getByRole("search", { name: "Vault" });
    await expect(sidebar.getByRole("combobox")).toBeFocused();
    await expect(app.getByRole("complementary", { name: "Quick actions" })).not.toBeVisible();
  } finally {
    await resize.evaluate((resume) => resume());
    await resize.dispose();
  }
  await expect(field(app)).toBeFocused();
});

test("temporary search restores a hidden sidebar, supports filters and yields to mobile search", async ({
  app,
}) => {
  const files = app.getByRole("complementary", { name: "Files" });
  const search = app.getByRole("search", { name: "Vault" });
  await button(app, "Hide sidebar").click();
  await expect(files).toHaveCount(0);
  await run(app, "Search vault");
  await expect(field(app)).toBeFocused();
  await search.getByRole("button", { name: /Folder or path/ }).click();
  await expect(field(app)).toHaveValue("path:");
  await app.keyboard.insertText("Coast");
  await button(app, "Search filters").click();
  await search.getByRole("button", { name: /Exact phrase/ }).click();
  await app.keyboard.insertText("Tidal pool");
  const query = 'path:Coast "Tidal pool"';
  await expect(field(app)).toHaveValue(query);
  await search.getByRole("option").filter({ hasText: "Field recordings" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
  await expect(field(app)).toHaveValue(query);
  await button(app, "Close vault search").click();
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue(query);
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(search).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(
    app.getByRole("complementary", { name: "Quick actions" }).getByRole("combobox"),
  ).toBeFocused();
  await key(app, "Escape");
  await app.setViewportSize({ width: 1300, height: 840 });
  await expect(app.locator('[data-platform="desktop"]')).toBeVisible();
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue(query);
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await expect(files).toHaveCount(0);
  await key(app, "Mod+Shift+f");
  await expect(field(app)).toHaveValue("");
});

test("vault menu, keyboard selection, Quick open and live edits share one local index", async ({
  app,
}) => {
  await addNote(app, "Ridge", "cobalt coast");
  await addNote(app, "Lake", "cobalt coast");
  await button(app, "Vault menu").click();
  await app.getByRole("menuitem", { name: /Search vault/ }).click();
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("body:cobalt");
  const rows = search.getByRole("option");
  await expect(rows).toHaveCount(2);
  await key(app, "ArrowDown");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  const target = (await rows.nth(1).getAttribute("title"))!;
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", target);
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+Shift+f");
  await expect(search.getByRole("option", { selected: true })).toHaveAttribute("title", target);
  await key(app, "Mod+o");
  const quick = app.getByRole("dialog").getByRole("combobox");
  await quick.fill("Field recordings");
  await confirmCandidate(quick);
  await key(app, "Escape");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("body:cobalt");
  await expect(rows).toHaveCount(2);
  await key(app, "Enter");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await app.keyboard.insertText("empty shore");
  await key(app, "Mod+s");
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).not.toHaveAttribute("title", target);
  await input.fill("body:cobalt -body:coast");
  await expect(search.getByRole("status")).toHaveText("No matches");
  await button(app, "Clear search").click();
  await expect(input).toHaveValue("");
  await expect(input).toBeFocused();
});

test("sidebar hits follow unsaved edits and cannot jump into a replacement", async ({ app }) => {
  await addNote(app, "Pigment", "cobalt coast");
  await key(app, "Mod+Shift+f");
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  await input.fill("file:Pigment body:cobalt");
  const row = search.getByRole("option").filter({ hasText: "Pigment" });
  await expect(row).toContainText("cobalt coast");

  // Hold one writer request. Keep the real draft journal and search worker running.
  const pending = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let release: (() => void) | undefined;
    Worker.prototype.postMessage = function (message, ...args) {
      if (!message?.base || message.text !== "🐚 notes\ncobalt coast")
        return Reflect.apply(post, this, [message, ...args]);
      Worker.prototype.postMessage = post;
      release = () => post.call(this, message);
    };
    return { ready: () => !!release, resume: () => release!() };
  });
  await editor(app).focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("🐚 notes\n");
  await expect.poll(() => pending.evaluate((job) => job.ready())).toBe(true);
  await row.click();
  await expect(editor(app).locator(".dm-pulse")).toHaveText("cobalt");
  await expect(editor(app)).toBeFocused();

  await key(app, "Mod+a");
  await app.keyboard.insertText("New shoreline");
  await key(app, "Mod+Shift+f");
  await expect(input).toBeFocused();
  await expect(row).toContainText("cobalt coast");
  await key(app, "Mod+Enter");
  await expect(app.getByText("This match changed.", { exact: true })).toBeVisible();
  await expect(input).toBeFocused();
  await expect(panes(app)).toHaveCount(1);
  await expect(editor(app)).toHaveText("New shoreline");

  await pending.evaluate((job) => job.resume());
  await expect(row).toHaveCount(0);
});

test("refining a query keeps matching rows and their count on screen", async ({ app }) => {
  await key(app, "Mod+Shift+f");
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  await input.fill("body:rec");
  const row = search.locator('[role=option][title="Coast/Field recordings.md"]');
  await expect(row).toBeVisible();

  // A fast worker can replace a blank list before the next assertion runs.
  const watch = await row.evaluateHandle((item) => {
    const panel = item.closest("[role=search]")!;
    const status = panel.querySelector("[role=status]")!;
    let flashed = false;
    const observer = new MutationObserver(() => {
      if (!item.isConnected || !status.textContent || status.textContent === "Searching…")
        flashed = true;
    });
    observer.observe(panel, { childList: true, subtree: true, characterData: true });
    return () => {
      observer.disconnect();
      return flashed;
    };
  });
  await input.pressSequentially("order", { delay: 40 });
  await expect(search.getByRole("listbox")).toHaveAttribute("aria-busy", "false");
  await expect(row.locator("mark").first()).toHaveText(/^recorder$/i);
  expect(await watch.evaluate((stop) => stop())).toBe(false);
});

test("pending vault rows stay visible but only the new query can open a hit", async ({ app }) => {
  await key(app, "Mod+Shift+f");
  const search = app.getByRole("search", { name: "Vault" });
  const input = search.getByRole("combobox");
  const list = search.getByRole("listbox");
  const selected = search.getByRole("option", { selected: true });
  await input.fill("body:recorder");
  await expect(search.getByRole("option")).toHaveCount(2);
  await key(app, "ArrowDown");
  const saved = (await selected.getAttribute("title"))!;
  const term = saved.includes("Field recordings") ? "refrigerator" : "hydrophone";

  // Keep the index, cancellations and user input live. Hold only sidebar queries.
  const gate = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    const waiting: (() => void)[] = [];
    Worker.prototype.postMessage = function (message, ...args) {
      if (message?.type !== "search" || message.channel !== "sidebar")
        return Reflect.apply(post, this, [message, ...args]);
      waiting.push(() => post.call(this, message));
    };
    return () => waiting.splice(0).forEach((send) => send());
  });
  await input.fill("body:" + term);
  await expect(list).toHaveAttribute("aria-busy", "true");
  await expect(search.getByRole("status")).toHaveText("Searching…");
  await key(app, "ArrowUp");
  await expect(selected).toHaveAttribute("title", saved);
  await selected.dispatchEvent("click");
  await expect(input).toBeFocused();
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(1);
  await gate.evaluate((release) => release());
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app).locator(".dm-pulse")).toHaveText(new RegExp(term, "i"));

  // Reopen with no worker reply. The same vault revision needs no second lookup.
  await key(app, "Mod+Shift+f");
  await key(app, "Escape");
  await expect(search).toHaveCount(0);
  await run(app, "Search vault");
  await expect(input).toBeFocused();
  await expect(list).toHaveAttribute("aria-busy", "false");
  await expect(selected.locator("mark").first()).toHaveText(new RegExp(term, "i"));
  await input.fill("body:recorder");
  await expect(list).toHaveAttribute("aria-busy", "true");
  await key(app, "Mod+Enter");
  await button(app, "Clear search").click();
  await gate.evaluate((release) => release());
  await expect(search.getByRole("group")).toBeVisible();
  await expect(input).toBeFocused();
  await expect(panes(app)).toHaveCount(2);

  // Confirming a candidate can precede the worker reply. It must never
  // queue a jump or move the focus away from the search field.
  await input.fill("body:hydrophone");
  await expect(search.getByRole("status")).toHaveText("Searching…");
  await confirmCandidate(input);
  await gate.evaluate((release) => release());
  await expect(list).toHaveAttribute("aria-busy", "false");
  await expect(selected.locator("mark").first()).toHaveText(/hydrophone/i);
  await confirmCandidate(input);
  await key(app, "Enter");
  await expect(editor(app)).toBeFocused();
  await expect(editor(app).locator(".dm-pulse")).toHaveText(/hydrophone/i);
});

for (const [action, replacement] of [
  ["retains the sidebar pick", "Revision checkpoint"],
  ["cannot turn text into a file pick", "Revision checkpoint"],
  ["cannot replace a passage with a different use of the word", "silence in another recording"],
] as const) {
  const stays = action === "retains the sidebar pick";
  test(`a save before the next frame ${action}`, async ({ app }) => {
    await key(app, "Mod+Shift+f");
    const search = app.getByRole("search", { name: "Vault" });
    const input = search.getByRole("combobox");
    const list = search.getByRole("listbox");
    const selected = search.getByRole("option", { selected: true });
    await input.fill(stays ? "body:recorder" : "silence");
    const file = stays ? "Coast/Field recordings.md" : "Coast/The shape of silence.md";
    await expect(selected).toBeVisible();
    if ((await selected.getAttribute("title")) !== file) await key(app, "ArrowDown");
    await expect(selected).toHaveAttribute("title", file);
    if (!stays) await expect(selected.getByText("L1")).toBeVisible();

    const gate = await holdPublication(app, replacement);
    await input.focus();
    await expect(list).toHaveAttribute("aria-busy", "false");
    await key(app, "Mod+Enter");
    await expect(panes(app)).toHaveCount(1);
    await gate.evaluate((job) => job.resume());
    if (stays) {
      await expect(panes(app)).toHaveCount(2);
      await expect(focus(app)).toHaveAttribute("aria-label", file);
      await expect(editor(app).locator(".dm-pulse")).toHaveText("recorder");
    } else {
      if (replacement.startsWith("silence"))
        await expect(selected).toContainText("another recording");
      else await expect(selected.getByText("L1")).toHaveCount(0);
      await expect(selected).toHaveAttribute("title", file);
      await expect(input).toBeFocused();
      await expect(panes(app)).toHaveCount(1);
    }
  });
}

test("a filename matching the heading cannot mask a replaced body result", async ({ app }) => {
  await addNote(app, "Pigment", "# Pigment\ncobalt coast");
  await key(app, "Mod+Shift+f");
  const rail = app.getByRole("search", { name: "Vault" });
  const input = rail.getByRole("combobox");
  const row = rail.getByRole("option", { selected: true });
  await input.fill("file:Pigment body:cobalt");
  await expect(row.getByText("L2")).toBeVisible();
  await expect(row.locator("mark")).toHaveText("cobalt");
  await expect(row).toContainText("coast");

  const gate = await holdPublication(app, "# Pigment\ncobalt sale");
  await input.focus();
  await key(app, "Mod+Enter");
  await gate.evaluate((job) => job.resume());
  await expect(row).toContainText("sale");
  await expect(input).toBeFocused();
  await expect(panes(app)).toHaveCount(1);
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app).locator(".dm-pulse")).toHaveText("cobalt");
});

test("vault search reveals a scrolled-away hit before opening beside", async ({ app }) => {
  await app.setViewportSize({ width: 1024, height: 380 });
  await key(app, "Mod+Shift+f");
  const rail = app.getByRole("search", { name: "Vault" });
  const input = rail.getByRole("combobox");
  const list = rail.getByRole("listbox");
  await input.fill("ext:md");
  const active = list.getByRole("option", { selected: true });
  await expect(active).toBeVisible();
  await list.evaluate((box) => (box.scrollTop = box.scrollHeight));
  await expect(active).not.toBeInViewport();
  await app.keyboard.down("Enter");
  await expect(active).toBeInViewport({ ratio: 1 });
  await app.keyboard.down("Enter");
  await app.keyboard.up("Enter");
  await expect(input).toBeFocused();
  await expect(panes(app)).toHaveCount(1);
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
});
