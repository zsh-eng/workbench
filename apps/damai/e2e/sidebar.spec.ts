import { expect } from "@playwright/test";
import { field, focus, key, run, test } from "./steps";

test("the tree keeps its keyboard target through dialogs and folder changes", async ({ app }) => {
  const tree = app.getByRole("tree");
  const cursor = () =>
    tree.evaluate(
      (el) => document.getElementById(el.getAttribute("aria-activedescendant") ?? "")?.dataset.path,
    );
  await tree.focus();
  await key(app, "ArrowDown");
  const file = "Coast/Weather log.md";
  await expect.poll(cursor).toBe(file);
  for (const shortcut of ["F2", "Shift+F10", "Mod+o"]) {
    await key(app, shortcut);
    await expect(
      shortcut === "F2"
        ? app.getByRole("textbox", { name: "Filename" })
        : app.getByRole(shortcut === "Shift+F10" ? "menu" : "dialog"),
    ).toBeVisible();
    await key(app, "Escape");
    await expect(tree).toBeFocused();
    await expect.poll(cursor).toBe(file);
    await key(app, "ArrowUp");
    await expect.poll(cursor).toBe("Coast/The shape of silence.md");
    await key(app, "ArrowDown");
  }
  const coast = tree.getByRole("treeitem", { name: "Coast", exact: true });
  await coast.click();
  await expect.poll(cursor).toBe("Coast");
  await key(app, "End");
  await coast.click();
  await expect.poll(cursor).toBe("Using Damai.md");
  await key(app, "ArrowUp");
  await expect.poll(cursor).toBe("Reading");
});

test("file commands keep the tree target when the palette changes mode", async ({ app }) => {
  const tree = app.getByRole("tree");
  await tree.focus();
  await key(app, "ArrowDown");
  await key(app, "Mod+o");
  await key(app, "Tab");
  await key(app, "Tab");
  await field(app).fill("Rename");
  await key(app, "Enter");
  await expect(app.getByRole("textbox", { name: "Filename" })).toHaveValue("Weather log.md");
  await key(app, "Escape");
  await expect(tree).toBeFocused();
  await run(app, "Move to Trash");
  await expect(tree.getByRole("treeitem", { name: "Weather log" })).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/The shape of silence.md");
  await app.getByRole("button", { name: "Undo" }).click();
  await expect(tree.getByRole("treeitem", { name: "Weather log" })).toBeVisible();
});

test("crossing results on the way to the footer keeps the keyboard selection", async ({ app }) => {
  await key(app, "Mod+o");
  await key(app, "ArrowDown");
  const selected = app.getByRole("option", { selected: true });
  await expect(selected).toContainText("Field recordings");
  const open = app.getByRole("dialog").getByRole("button", { name: "Open", exact: true });
  await field(app).hover();
  const box = (await open.boundingBox())!;
  await app.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
  await expect(selected).toContainText("Field recordings");
  await open.click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
});

test("a distant keyboard target survives virtual scrolling and Escape", async ({ app }) => {
  await app.locator("#pick-files").setInputFiles(
    Array.from({ length: 160 }, (_, i) => ({
      name: "Record " + (i + 1) + ".md",
      mimeType: "text/markdown",
      buffer: Buffer.from("# Sample " + i),
    })),
  );
  await expect(app.getByText("160 files imported")).toBeVisible();
  const tree = app.getByRole("tree");
  await tree.focus();
  await key(app, "End");
  await key(app, "ArrowUp");
  const last = tree.getByRole("treeitem", { name: "Record 160" });
  await expect(last).toBeInViewport({ ratio: 1 });
  await expect(last).toHaveAttribute("aria-setsize", "166");
  await expect(last).toHaveAttribute("aria-posinset", "165");
  await key(app, "PageUp");
  await expect(tree).not.toHaveAttribute(
    "aria-activedescendant",
    (await last.getAttribute("id")) ?? "",
  );
  await key(app, "PageDown");
  await expect(tree).toHaveAttribute(
    "aria-activedescendant",
    (await last.getAttribute("id")) ?? "",
  );
  // Scrolling with the wheel leaves the tree's keyboard target intact,
  // even if the target's row has been recycled.
  await tree.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(last).toHaveCount(0);
  await key(app, "Shift+F10");
  await expect(app.getByRole("menu")).toBeVisible();
  await key(app, "Escape");
  await expect(tree).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await tree.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(last).toHaveCount(0);
  await key(app, "F2");
  await expect(app.getByRole("textbox", { name: "Filename" })).toHaveValue("Record 160.md");
  await key(app, "Escape");
  await expect(tree).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 1 });
  await key(app, "ArrowUp");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Record 159.md");
});

test("both sidebar edges return to the same pixel, resize by keyboard and persist on release", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1430, height: 816 });
  await app.getByRole("button", { name: "Note details" }).click();
  for (const side of ["Resize sidebar", "Resize details"]) {
    const rail = app.getByRole("separator", { name: side });
    const pos = async () => (await rail.boundingBox())!.x;
    const initial = await pos();
    const box = (await rail.boundingBox())!;
    const x = box.x + 5,
      y = box.y + box.height / 2;
    await app.mouse.move(x, y);
    await app.mouse.down();
    await app.mouse.move(x + 37, y, { steps: 8 });
    await expect.poll(pos).toBe(initial + 37);
    await app.mouse.move(x, y, { steps: 5 });
    await app.mouse.up();
    await expect.poll(pos).toBe(initial);
    await rail.press("ArrowLeft");
    await expect.poll(pos).toBeLessThan(initial - 30);
    await rail.press("Enter");
    await expect.poll(pos).toBe(initial);
    await app.mouse.move(x, y);
    await app.mouse.down();
    await app.mouse.move(x - 34, y, { steps: 7 });
    await app.mouse.up();
    await expect.poll(pos).toBe(initial - 34);
    // The width cannot rely on a delayed persistence timer.
    await app.reload();
    await expect(rail).toBeVisible();
    await expect.poll(pos).toBe(initial - 34);
  }
});

test("removing a divider during a drag restores text selection and the original width", async ({
  app,
}) => {
  await app.setViewportSize({ width: 1350, height: 864 });
  const rail = app.getByRole("separator", { name: "Resize sidebar" });
  const interaction = () =>
    app.evaluate(() => {
      const style = getComputedStyle(document.body);
      return [
        style.getPropertyValue("user-select") || style.getPropertyValue("-webkit-user-select"),
        style.cursor,
      ];
    });
  const before = await interaction();
  expect(before[0]).not.toBe("none");
  const initial = (await rail.boundingBox())!;
  const x = initial.x + 5;
  await app.mouse.move(x, 311);
  await app.mouse.down();
  await app.mouse.move(x - 68, 311, { steps: 4 });
  await expect.poll(async () => (await rail.boundingBox())!.x).toBe(initial.x - 68);
  expect(await interaction()).toEqual(["none", "col-resize"]);
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(rail).toHaveCount(0);
  expect(await interaction()).toEqual(before);
  await app.mouse.up();
  await app.setViewportSize({ width: 1350, height: 864 });
  await expect(rail).toBeVisible();
  await expect.poll(async () => (await rail.boundingBox())!.x).toBe(initial.x);
});

test("a fast scroll or reversal always has a screen of real rows ready to paint", async ({
  app,
}) => {
  await app.locator("#pick-files").setInputFiles(
    Array.from({ length: 320 }, (_, i) => ({
      name: "Survey " + (i + 1) + ".md",
      mimeType: "text/markdown",
      buffer: Buffer.from("Survey " + (i + 1)),
    })),
  );
  await expect(app.getByText("320 files imported")).toBeVisible();
  const tree = app.getByRole("tree");
  const sample = await tree.evaluate(async (el) => {
    const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    const viewport = el.getBoundingClientRect();
    const offset = el.scrollHeight / 2;
    const step = Math.floor(viewport.height);
    el.scrollTop = offset;
    await frame();
    await frame();
    let largest = 0,
      gap = 0;
    // A sub-threshold nudge followed by a nearly full screen must fit
    // even when the virtual window hasn't moved since the nudge.
    for (const delta of [0.19, 1.17, 2.16, 1.18, 0.2, 0, -0.98, -1.96, -0.98, 0]) {
      el.scrollTop = offset + Math.round(delta * step);
      // Before the next scroll event, the compositor can already present
      // the new offset. Measure the actual row boundaries in that interval.
      const rows = el.querySelectorAll('[role="treeitem"]');
      largest = Math.max(largest, rows.length);
      gap = Math.max(
        gap,
        rows[0].getBoundingClientRect().top - viewport.top,
        viewport.bottom - rows[rows.length - 1].getBoundingClientRect().bottom,
      );
      await frame();
    }
    return { gap, largest, screen: Math.ceil(viewport.height / 28) };
  });
  expect(sample.gap).toBeLessThanOrEqual(1);
  expect(sample.largest).toBeLessThan(sample.screen * 4);
});

test("touching a constrained split does not overwrite its wider layout", async ({ app }) => {
  await app.setViewportSize({ width: 1480, height: 828 });
  await key(app, "Mod+o");
  await field(app).fill("Field recordings");
  await key(app, "Mod+Enter");
  const seam = app.getByRole("separator", { name: "Resize columns" });
  await expect(seam).toBeVisible();
  const x = async () => Math.round((await seam.boundingBox())!.x);
  const center = await x();
  await seam.press("Shift+ArrowLeft");
  await seam.press("Shift+ArrowLeft");
  await expect.poll(x).toBeLessThan(center - 190);
  const original = await x();
  await app.setViewportSize({ width: 808, height: 828 });
  await expect.poll(x).toBeLessThan(original - 90);
  await seam.click();
  await app.setViewportSize({ width: 1480, height: 828 });
  await expect.poll(x).toBe(original);
  // A transient drag that disappears with the mobile layout must retire, too.
  await app.mouse.move(original + 5, 340);
  await app.mouse.down();
  await app.mouse.move(original + 84, 340, { steps: 4 });
  await expect.poll(x).toBeGreaterThan(original + 60);
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(seam).toHaveCount(0);
  await app.mouse.up();
  await app.setViewportSize({ width: 1480, height: 828 });
  await expect(seam).toBeVisible();
  await expect.poll(x).toBe(original);
});

test("type to move within visible files, without opening a note until Enter", async ({ app }) => {
  const tree = app.getByRole("tree");
  const target = async () =>
    tree.evaluate(
      (el) => document.getElementById(el.getAttribute("aria-activedescendant") ?? "")?.dataset.path,
    );
  await tree.focus();
  await key(app, "Home");
  await app.keyboard.type("notes f");
  await expect.poll(target).toBe("Coast/Notes from the jetty.md");
  const item = tree.getByRole("treeitem", { name: "Notes from the jetty" });
  await expect(item).toHaveAttribute("aria-posinset", "2");
  await expect(item).toHaveAttribute("aria-setsize", "4");
  await key(app, "Home");
  await app.keyboard.type("li");
  await expect.poll(target).toBe("Ideas/Listening walks.md");
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/The shape of silence.md");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Ideas/Listening walks.md");
});
