import { expect } from "@playwright/test";
import { test, button, editor, key, addNote } from "./steps";

test("pin an ordinary folder, read, open its original note and unpin without deleting", async ({
  app,
}) => {
  const folder = app.getByRole("treeitem", { name: "Coast", exact: true });
  await folder.click({ button: "right" });
  await app.getByRole("menuitem", { name: "Pin as guide" }).click();
  const guide = app.getByRole("region", { name: "Guide", exact: true });
  await expect(guide).toBeVisible();
  await button(app, "The shape of silence").first().click();
  await expect(guide.locator("h1")).toHaveText("The shape of silence");
  await button(app, "Article").click();
  await expect(app.getByRole("navigation", { name: "On this page" })).toBeVisible();
  await expect(button(app, "Journal")).toBeHidden();
  await key(app, "Escape");
  await expect(guide).toBeVisible();
  await button(app, "Edit note").click();
  await expect(editor(app)).toBeVisible();
  await expect(editor(app)).toContainText("refrigerator");
  await expect(editor(app)).toBeFocused();
  await key(app, "Mod+End");
  await app.keyboard.insertText("\n\nA late addition.");
  await button(app, "Coast").click();
  await expect(guide.locator(".guide-prose")).toContainText("A late addition.");
  await expect(guide.locator("img").first()).toHaveAttribute("src", /^blob:/);
  await button(app, "Edit note").click();
  await key(app, "Mod+s");
  await app.reload();
  await button(app, "Coast").click();
  await expect(guide.locator("h1")).toHaveText("The shape of silence");
  await expect(guide.locator(".guide-prose")).toContainText("A late addition.");
  await button(app, "Unpin guide").click();
  await expect(folder).toBeVisible();
  await expect(button(app, "Coast")).toHaveCount(0);
});

test("wide figures, tables, local links and footnotes work without loading outside resources", async ({
  app,
}) => {
  const requests: string[] = [];
  app.on("request", (r) => {
    if (r.url().includes("test.invalid")) requests.push(r.url());
  });
  await addNote(
    app,
    "Coast/index",
    [
      "---",
      "title: Shore",
      "created: 2026-01-01",
      "---",
      "",
      "# Shore",
      "",
      "## Road",
      "",
      "First.[^n]",
      "",
      "![Water](../Media/Soundings.svg)",
      "",
      "| Name |" + " Amount |".repeat(14),
      "| --- |" + " ---: |".repeat(14),
      "| Alice |" + " 100.00 |".repeat(14),
      "| Bob |" + " 250.00 |".repeat(14),
      "",
      "[Log](Weather%20log.md)",
      "",
      "![forbidden](https://test.invalid/leak)",
      "",
      '<img srcset="https://test.invalid/x" onerror="alert(1)">',
      "",
      "[bad](javascript:alert%281%29)",
      "",
      "[^n]: A footnote.",
    ].join("\n"),
  );
  await app.getByRole("treeitem", { name: "Coast", exact: true }).click({ button: "right" });
  await app.getByRole("menuitem", { name: "Pin as guide" }).click();
  const prose = app.locator(".guide-prose");
  await expect(prose.locator("h1")).toHaveCount(0);
  await expect(app.locator(".guide h1")).toHaveText("Shore");
  await expect(app.locator(".guide-dates")).toContainText("1 Jan 2026");
  await expect(prose.locator(".guide-margin")).toBeVisible();
  await expect(prose.locator("[onerror],[srcset],a[href^=javascript]")).toHaveCount(0);
  await expect
    .poll(() =>
      prose
        .locator("img")
        .evaluateAll((imgs) => imgs.some((img) => (img as HTMLImageElement).naturalWidth > 0)),
    )
    .toBe(true);
  for (const selector of ["figure", ".md-table-scroll"]) {
    expect(
      await prose.evaluate((p, s) => p.querySelector(s)!.clientWidth > p.clientWidth, selector),
    ).toBe(true);
  }
  await app.setViewportSize({ width: 930, height: 700 });
  const table = prose.locator(".md-table-scroll");
  await expect
    .poll(() =>
      table.evaluate((el) => {
        el.scrollLeft = 100;
        return el.scrollLeft;
      }),
    )
    .toBeGreaterThan(0);
  const first = table.locator("td").first();
  await expect(first).toHaveCSS("position", "sticky");
  expect(await first.evaluate((el) => getComputedStyle(el).backgroundColor)).not.toBe(
    "rgba(0, 0, 0, 0)",
  );
  await expect(prose.locator(".guide-margin")).toBeHidden();
  await button(app, "Footnote 1").click();
  await expect(prose.locator(".guide-margin")).toBeVisible();
  await prose.getByText("Log", { exact: true }).click();
  await expect(app.locator(".guide h1")).toHaveText("Weather log");
  expect(requests).toEqual([]);
});

test("page position survives switching chapters, Article and a reload", async ({ app }) => {
  await addNote(
    app,
    "Coast/index",
    "# Collection\n\n- Intro[^short]\n\n" +
      "Paragraph of sample prose.\n\n".repeat(70) +
      "## Destination\n\nEnd.\n\n[^short]: Source",
  );
  await app.getByRole("treeitem", { name: "Coast", exact: true }).click({ button: "right" });
  await app.getByRole("menuitem", { name: "Pin as guide" }).click();
  await button(app, "Footnote 1").click();
  await expect(app.locator(".guide-margin")).toContainText("Source");
  const scroller = app.locator(".guide-scroll");
  const top = () => scroller.evaluate((el) => el.scrollTop);
  await scroller.evaluate((el) => (el.scrollTop = 900));
  await button(app, "Article").click();
  await key(app, "Escape");
  await expect.poll(top).toBeCloseTo(900, 0);
  await app.locator(".guide-pages").getByText("Weather log", { exact: true }).click();
  await app.locator(".guide-pages").getByText("Collection", { exact: true }).click();
  await expect.poll(top).toBeCloseTo(900, 0);
  await app.reload();
  await button(app, "Coast").click();
  await expect.poll(top).toBeCloseTo(900, 0);
});
