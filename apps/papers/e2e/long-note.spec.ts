import { expect, test } from "@playwright/test";

test("a long note keeps its formatting, searchable text and keyboard links in preview and reading", async ({
  page,
  browserName,
}) => {
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Note", exact: true });
  await button("New note").click();
  await expect(editor).toBeFocused();
  await page.keyboard.insertText("# Returning to port");
  await button("Save note").click();
  await expect(page.locator(".note-page h1")).toHaveText("Returning to port");
  const target = new URL(page.url()).hash;
  await page.getByRole("link", { name: "Back to library" }).click();
  await button("New note").click();
  await expect(editor).toBeFocused();
  const source = [
    "Field notes\n===",
    "[First crossing][port]",
    "  > Tide rising",
    "  * * *",
    "An equation\n$$\nx = 1 + 2\n$$",
    "An example\n\n```text\nOne\n\nTwo\n```",
    ...Array.from(
      { length: 720 },
      (_, i) => "Offshore observation " + i + ". " + "Waves cross the channel. ".repeat(5),
    ),
    // A keyboard jump to the end reveals unusually tall paragraphs.
    ...Array.from({ length: 32 }, () => "The last stretch of open water. ".repeat(14)),
    "The way home\n   ---",
    "<div><strong>Clear sky</strong><script>window.unwanted = 1</script></div>",
    "[Final crossing][port]",
    "[port]: " + target,
  ].join("\n\n");
  await page.keyboard.insertText(source);
  await page.keyboard.press("ControlOrMeta+e");
  const preview = page.getByRole("region", { name: "Note preview" });
  await expect(preview.getByRole("heading", { level: 1 })).toHaveText("Field notes");
  await expect(preview.locator("blockquote")).toContainText("Tide rising");
  await expect(preview.locator("hr")).toHaveCount(1);
  await expect(preview.locator(".katex-display")).toHaveCount(1);
  await expect(preview.locator("pre code")).toHaveText("One\n\nTwo\n", { useInnerText: true });
  await expect(preview.getByRole("link", { name: "First crossing" })).toHaveAttribute(
    "href",
    target,
  );
  await button("Save note").click();

  const note = page.locator(".note-page");
  await expect(note.getByRole("heading", { level: 2 })).toHaveText("The way home");
  await expect(note.locator("strong")).toHaveText("Clear sky");
  await expect(note.locator("script")).toHaveCount(0);
  const paragraph = note.locator("p").filter({ hasText: "Offshore observation 581." });
  await expect(paragraph).not.toBeInViewport();
  await expect(paragraph).toHaveCSS("content-visibility", "auto");
  const match = await page.evaluate(() => {
    if (!("find" in window) || typeof window.find !== "function") return;
    getSelection()?.removeAllRanges();
    return window.find("Offshore observation 581.") && getSelection()?.toString();
  });
  expect(match).toBe("Offshore observation 581.");
  // Chromium's scripted find selects without scrolling, even on plain pages.
  await paragraph.evaluate((el) => el.scrollIntoView({ block: "center" }));
  await expect(paragraph).toBeInViewport();
  // A narrow column wraps more text than the initial height estimates.
  await page.setViewportSize({ width: 320, height: 900 });
  await button("Write in this note").focus();
  // macOS WebKit uses Option-Tab to include links in keyboard navigation.
  const tab = browserName === "webkit" && process.platform === "darwin" ? "Alt+Tab" : "Tab";
  await page.keyboard.press(tab);
  await expect(note.getByRole("link", { name: "First crossing" })).toBeFocused();
  await page.keyboard.press(tab);
  const last = note.getByRole("link", { name: "Final crossing" });
  await expect(last).toBeFocused();
  await expect(last).toBeInViewport({ ratio: 0.9 });
  await page.keyboard.press("Enter");
  await expect(page.locator(".prose h1")).toHaveText("Returning to port");
});
