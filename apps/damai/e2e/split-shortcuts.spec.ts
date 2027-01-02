import { expect } from "@playwright/test";
import { addNote, editor, field, focus, key, panes, test } from "./steps";

test("Mac split shortcuts dispatch before the editor and keep the backslash alternatives", async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "platform", { value: "MacIntel" });
    Object.defineProperty(navigator, "maxTouchPoints", { value: 0 });
  });
  await page.goto("/");
  await editor(page).focus();
  await page.keyboard.press("Meta+o");
  await expect(
    page.getByRole("dialog").getByRole("button", { name: "Quick open", exact: true }),
  ).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await editor(page).focus();
  await page.keyboard.press("Meta+p");
  await field(page).fill("Split right");
  await expect(page.getByRole("option").first().locator("kbd")).toHaveText("⌘D");
  await page.keyboard.press("Escape");
  await editor(page).focus();

  await page.keyboard.press("Meta+d");
  await expect(panes(page)).toHaveCount(2);
  await expect(page.getByRole("separator", { name: "Resize columns" })).toHaveCount(1);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Meta+Shift+d");
  await expect(panes(page)).toHaveCount(3);
  await expect(page.getByRole("separator", { name: "Resize rows" })).toHaveCount(1);
  await expect(editor(page)).toBeFocused();
  // Mac Option may report a symbol for the key. Match its physical code.
  await editor(page).dispatchEvent("keydown", {
    code: "KeyK",
    key: "˚",
    altKey: true,
    bubbles: true,
    cancelable: true,
  });
  await expect(panes(page).nth(1)).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Alt+j");
  await expect(panes(page).last()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Alt+h");
  await expect(panes(page).first()).toHaveAttribute("data-focused", "true");
  await expect(focus(page)).toHaveAttribute("aria-label", /silence.md$/);
  await page.keyboard.press("Alt+l");
  await expect(panes(page).first()).not.toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Alt+h");
  await expect(panes(page).first()).toHaveAttribute("data-focused", "true");
  await page.keyboard.press("Meta+Backslash");
  await expect(panes(page)).toHaveCount(4);
  await page.keyboard.press("Meta+Shift+Backslash");
  await expect(panes(page)).toHaveCount(5);
  for (const remaining of [4, 3, 2, 1, 1]) {
    await page.keyboard.press("Meta+Alt+x");
    await expect(panes(page)).toHaveCount(remaining);
  }
  await expect(focus(page)).toHaveAttribute("aria-label", /silence.md$/);
});

test("an image pane takes keyboard focus away from selected note text", async ({ app }) => {
  await addNote(app, "West", "North");
  await key(app, "Mod+o");
  await field(app).fill("Soundings.svg");
  await key(app, "Mod+Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Media/Soundings.svg");
  await expect(focus(app).locator("img")).toBeVisible();
  await key(app, "Alt+h");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+a");
  await key(app, "Alt+l");
  await expect(focus(app)).toHaveAttribute("aria-label", "Media/Soundings.svg");
  await expect(focus(app).locator("[data-pane-surface]")).toBeFocused();
  await app.keyboard.type("z");
  await expect(panes(app).first().locator(".cm-content")).toHaveText("North");
  await key(app, "Alt+h");
  await expect(editor(app)).toBeFocused();
  await app.keyboard.insertText("South");
  await expect(editor(app)).toHaveText("South");
});

test("each pane move hands off typing before the next animation frame", async ({ app }) => {
  await addNote(app, "West", "West point");
  await key(app, "Mod+Backslash");
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  await addNote(app, "East", "East point");
  await key(app, "Mod+a");
  const owners = await app.evaluate(() =>
    ["h", "l", "h", "l"].map((key) => {
      document.activeElement!.dispatchEvent(
        new KeyboardEvent("keydown", {
          key,
          code: "Key" + key.toUpperCase(),
          altKey: true,
          bubbles: true,
          cancelable: true,
        }),
      );
      const owner = document.activeElement;
      return (
        owner?.matches(".cm-content") && owner.closest("[data-pane]")?.getAttribute("aria-label")
      );
    }),
  );
  expect(owners).toEqual(["West.md", "East.md", "West.md", "East.md"]);
  await app.keyboard.insertText("Reading");
  await expect(panes(app).first().locator(".cm-content")).toHaveText("West point");
  await expect(panes(app).last().locator(".cm-content")).toHaveText("Reading");
});

test("Journal keeps its draft across command and file palettes until a file is chosen", async ({
  app,
}) => {
  await key(app, "Mod+Shift+j");
  const draft = app.getByRole("textbox", { name: "Journal message" });
  await draft.fill("On the way");
  await key(app, "Mod+p");
  await expect(app.getByPlaceholder("Type a command…")).toBeFocused();
  await field(app).fill("Save changes");
  await expect(app.getByRole("option").filter({ hasText: "Save changes" })).toHaveCount(0);
  await key(app, "Escape");
  await expect(draft).toHaveValue("On the way");
  await key(app, "Mod+o");
  await field(app).fill("Weather log");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", /Weather log.md$/);
  await expect(editor(app)).toBeVisible();
  await key(app, "Mod+Shift+j");
  await expect(draft).toHaveValue("On the way");
});
