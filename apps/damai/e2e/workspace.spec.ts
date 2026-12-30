import { expect } from "@playwright/test";
import { editor, field, focus, key, open, panes, run, test, button } from "./steps";

test("search accepts immediate Enter, opens beside and restores responsive splits", async ({
  app,
}) => {
  await open(app, "Field recordings", true);
  await expect(panes(app)).toHaveCount(2);
  await expect(focus(app).locator("table")).toContainText("Tidal pool");
  const seam = app.getByRole("separator", { name: "Resize columns" });
  const left = panes(app).first();
  const first = await left.boundingBox();
  const divider = await seam.boundingBox();
  const y = divider!.y + divider!.height / 2;
  const x = divider!.x + divider!.width / 2;
  await app.mouse.move(x, y);
  await app.mouse.down();
  await app.mouse.move(x - 92, y, { steps: 8 });
  await app.mouse.up();
  await expect
    .poll(async () => Math.round((await left.boundingBox())!.width))
    .toBeLessThan(first!.width - 80);
  await seam.dblclick();
  await expect
    .poll(async () => Math.round((await left.boundingBox())!.width))
    .toBe(Math.round(first!.width));
  await seam.press("ArrowRight");
  await expect.poll(async () => (await left.boundingBox())!.width).toBeGreaterThan(first!.width);
  await key(app, "Mod+Shift+f");
  await field(app).fill('"slowly unzipping"');
  await expect(app.getByRole("option").first()).toContainText("The shape of silence");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await key(app, "Mod+Shift+m");
  await expect(panes(app)).toHaveCount(1);
  await key(app, "Mod+Shift+m");
  await expect(panes(app)).toHaveCount(2);
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(panes(app)).toHaveCount(1);
  await app.setViewportSize({ width: 1350, height: 840 });
  await expect(panes(app)).toHaveCount(2);
  await app.reload();
  await expect(panes(app)).toHaveCount(2);
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
});

test("the soundings lightbox preserves the note and Open still visits the actual asset", async ({
  app,
}) => {
  const chart = editor(app).getByAltText("Soundings.svg");
  await chart.click();
  const preview = app.getByRole("dialog", { name: "Media/Soundings.svg" });
  await expect(preview.getByRole("img")).toBeVisible();
  await key(app, "=");
  await expect(preview).toHaveAttribute("data-zoom", "in");
  await key(app, "Escape");
  await expect(preview).toHaveCount(0);
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await chart.hover();
  await editor(app).getByRole("button", { name: "Open Soundings.svg" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", "Media/Soundings.svg");
  await expect(focus(app).locator("img")).toBeVisible();
});

test("Vim leader, directional movement and reopening a closed tab", async ({ app }) => {
  await run(app, "Turn Vim on");
  await editor(app).focus();
  await key(app, "Escape");
  await expect(focus(app).locator("[data-mode]")).toHaveText("normal");
  await key(app, "Space");
  await expect(app.getByLabel("Leader keys")).toBeVisible();
  await key(app, "Shift+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await key(app, "Space");
  await key(app, "Minus");
  await expect(panes(app)).toHaveCount(3);
  const ids = await panes(app).evaluateAll((nodes) =>
    nodes.map((n) => n.getAttribute("data-pane")!),
  );
  for (const [ch, i] of [
    ["k", 1],
    ["j", 2],
    ["h", 0],
    ["h", 0],
    ["k", 0],
    ["j", 0],
    ["l", 1],
    ["h", 0],
  ] as const) {
    await key(app, "Control+" + ch);
    await expect(focus(app)).toHaveAttribute("data-pane", ids[i]);
    await expect(editor(app)).toBeFocused();
  }
  await open(app, "Weather log");
  await run(app, "Close tab");
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await run(app, "Reopen closed tab");
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
});

test("dock tabs and sidebar notes without changing the text under the drop", async ({ app }) => {
  await open(app, "Field recordings");
  await expect(app.getByRole("tablist")).toHaveCount(0);
  await run(app, "Show tab bar");
  const tab = app.getByRole("tab", { name: "The shape of silence" });
  // Dock against the pane's edge, independent of the reading column width.
  const box = await focus(app).boundingBox();
  await tab.dragTo(focus(app), { targetPosition: { x: box!.width - 12, y: box!.height / 2 } });
  await expect(panes(app)).toHaveCount(2);
  await expect(app.getByRole("separator", { name: "Resize columns" })).toHaveCount(1);
  await expect(panes(app).first()).toHaveAttribute("aria-label", /Field recordings.md$/);
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  const fieldNotes = app.getByRole("treeitem", { name: /Weather log/ });
  const bottom = await focus(app).boundingBox();
  await fieldNotes.dragTo(focus(app), {
    targetPosition: { x: bottom!.width / 2, y: bottom!.height - 12 },
  });
  await expect(panes(app)).toHaveCount(3);
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
  await expect(panes(app).first().locator("table")).toContainText("Old jetty");
  await expect(panes(app).nth(1).locator(".cm-content")).toContainText("The first thing");
});

test("keyboard customization survives a reload and can be reset", async ({ app }) => {
  await run(app, "Keyboard shortcuts");
  const binding = button(app, "Shortcut for Split right");
  await binding.click();
  await expect(binding).toBeFocused();
  await key(app, "Mod+Shift+u");
  await expect(button(app, "Reset Split right")).toBeVisible();
  await key(app, "Escape");
  await expect(app.locator("dialog")).toHaveCount(0);
  await app.reload();
  await expect(editor(app)).toBeVisible();
  await key(app, "Mod+Shift+u");
  await expect(panes(app)).toHaveCount(2);
  await run(app, "Keyboard shortcuts");
  await button(app, "Reset Split right").click();
  await expect(button(app, "Reset Split right")).toHaveCount(0);
});

test("the command palette, keyboard focus and reduced motion work at narrow widths", async ({
  app,
}) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [980, 741, 740, 390, 320]) {
    await app.setViewportSize({ width, height: 670 });
    await key(app, "Mod+p");
    const q = field(app);
    await expect(q).toBeFocused();
    const bounds = await app.locator("dialog").evaluate((d) => {
      const r = d.getBoundingClientRect();
      const b = d.querySelector('[aria-label="Commands"]')!.getBoundingClientRect();
      return [r.left, innerWidth - r.right, r.right - b.right];
    });
    expect(Math.min(...bounds)).toBeGreaterThanOrEqual(-0.5);
    expect(bounds[2]).toBeGreaterThan(6);
    await key(app, "Escape");
  }
});

test("each command category appears once and stays out of the action labels", async ({ app }) => {
  await key(app, "Mod+k");
  const results = app.getByRole("listbox", { name: "Results" });
  for (const group of ["Navigate", "Files", "Writing", "Layout", "Vault"]) {
    await expect(results.getByText(group, { exact: true })).toHaveCount(1);
  }
  await field(app).fill("New note");
  await expect(results.getByRole("option").first()).toContainText("New note");
  await expect(results.getByRole("option").first()).not.toContainText("Files");
});

test("the file tree stays quiet while pins, tabs and actions remain accessible", async ({
  app,
}) => {
  const files = app.getByRole("complementary", { name: "Files" });
  const header = files.locator("header");
  const workspaces = files.getByRole("group", { name: "Workspaces" });
  await expect(header.getByRole("button")).toHaveCount(3);
  await expect(header.getByRole("button", { name: "Quick open" })).toBeVisible();
  await expect(workspaces.getByRole("button", { name: "Notes", pressed: true })).toBeVisible();
  await expect(workspaces.getByRole("button", { name: "Journal", pressed: false })).toBeVisible();
  await expect(files.getByRole("button")).toHaveCount(5);
  await expect(files.locator("footer,nav,[role=status]")).toHaveCount(0);
  await expect(files.locator("[role=treeitem][aria-selected] svg")).toHaveCount(0);
  const vault = button(app, "Vault menu");
  await vault.click();
  const pop = app.getByRole("menu");
  await expect(pop).toBeVisible();
  await pop.evaluate(async (n) =>
    Promise.all(
      n
        .closest("dialog")!
        .getAnimations()
        .map((a) => a.finished),
    ),
  );
  const a = (await vault.boundingBox())!,
    b = (await pop.boundingBox())!;
  expect(Math.abs(a.x - b.x)).toBeLessThan(2);
  expect(Math.abs(a.y + a.height + 5 - b.y)).toBeLessThan(2);
  await pop.getByRole("menuitem", { name: "Pinned notes" }).click();
  const recordings = app.getByRole("option").filter({ hasText: "Field recordings" });
  await recordings.click();
  await expect(focus(app)).toHaveAttribute("aria-label", /Field recordings.md$/);
  await button(app, "Open tabs, Field recordings").click();
  await app.getByRole("option").filter({ hasText: "The shape of silence" }).click();
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await button(app, "Hide sidebar").click();
  await expect(files).toHaveCount(0);
  await run(app, "Reveal in sidebar");
  await expect(files.getByRole("treeitem", { selected: true })).toBeInViewport();
});

test("file actions respect the keyboard target and never attach into a different note", async ({
  app,
}) => {
  const tree = app.getByRole("tree");
  await tree.focus();
  await key(app, "ArrowDown");
  await key(app, "F2");
  const rename = app.locator("dialog input");
  await expect(rename).toHaveValue(/Weather log/);
  await key(app, "Escape");
  await expect(focus(app)).toHaveAttribute("aria-label", /silence.md$/);
  await tree.getByRole("treeitem", { name: "Weather log" }).click({ button: "right" });
  const menu = app.getByRole("menu");
  await expect(menu).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: /Add attachment/ })).toHaveCount(0);
  await key(app, "Escape");
  await tree.getByRole("treeitem", { name: "The shape of silence" }).click({ button: "right" });
  await expect(menu.getByRole("menuitem", { name: /Add attachment/ })).toBeVisible();
});
