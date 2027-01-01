import { readFile, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";

export async function editor({ page, check, world, out, openNotes, row }) {
  page.setDefaultTimeout(9000);
  const path = join(world.home, "notes", "Harbour list.md");
  await copyFile("public/icons/app-192.png", join(world.home, "notes", "harbour.png"));
  const draft = [
    "# Harbour list",
    "",
    "One spread per place. An illustration on the left, a field note on the right.",
    "",
    "- [ ] Check the tide at Bergen",
    "- [x] Mark the harbour entrance",
    "",
    "<details>",
    "<summary>Field notes</summary>",
    "",
    "Use **local time** for every crossing.",
    "",
    "</details>",
    "",
    "~~~ts",
    "const depth = tide.height + offset",
    "~~~",
    "",
    "~~~mermaid",
    "flowchart LR",
    "  Bergen --> Stavanger --> Oslo",
    "~~~",
    "",
    "![Harbour](harbour.png)",
    "",
    "Next crossing",
  ].join("\n");
  await writeFile(path, draft);
  const live = page.locator('[data-slot="live-markdown"]');
  const open = async () => {
    await openNotes();
    const input = page.getByRole("combobox", { name: "Notes" });
    await input.fill("Harbour list");
    await page.getByRole("option").filter({ hasText: "Harbour list" }).first().click();
    await live.locator(".cm-content").waitFor();
  };
  await open();
  const key = (k) => page.keyboard.press(k);
  const capture = (name) => page.screenshot({ path: join(out, name + ".png") });
  await capture("opening");
  await live.locator("summary").click();
  await live.locator("details strong").waitFor();
  await live.locator('[aria-label="Mermaid diagram"] svg').first().waitFor();
  await live.locator("pre code").first().waitFor();
  await live.locator("img[src]").first().waitFor({ state: "attached" });
  await page.waitForFunction(
    () => document.querySelector(".med-live-note img[src]")?.naturalWidth > 0,
  );
  check(
    "a vault embed loads",
    await live
      .locator("img[src]")
      .first()
      .evaluate((el) => el.naturalWidth > 0),
  );
  await page.mouse.move(10, 10);
  await capture("editor");
  await key("Meta+k");
  const commands = page.getByRole("combobox", { name: "Commands" });
  await commands.fill("Use Codex Light");
  await commands.press("Enter");
  await page.locator('[data-med-theme="light"]').first().waitFor();
  await live.locator(".cm-content").focus();
  await page.keyboard.type("ggjj0");
  await page.waitForTimeout(260);
  await capture("light");
  await live.locator(".cm-content").focus();
  await key("Escape");
  await page.keyboard.type("GA");
  await page.keyboard.type(" at noon");
  await key("Escape");
  await page.keyboard.type(":w");
  await key("Enter");
  const saved = async (expected) => {
    for (let i = 0; i < 35; i++) {
      if ((await readFile(path, "utf8")) === expected) return true;
      await page.waitForTimeout(100);
    }
    return false;
  };
  check("Vim edits and saves exactly the intended text", await saved(draft + " at noon"));
  await capture("saved");
  await live.getByRole("button", { name: "Comments", exact: true }).click();
  await page.getByText("Next crossing at noon", { exact: true }).first().waitFor();
  await page.getByRole("button", { name: "Edit note" }).click();
  check(
    "a save reaches Comments and back immediately",
    await live.getByText("Next crossing at noon").isVisible(),
  );
  await row("Forgiving station search").click();
  await live.waitFor({ state: "detached" });
  await open();
  check(
    "reopening restores the saved text",
    await live.getByText("Next crossing at noon").isVisible(),
  );
  await live.locator(".cm-content").focus();
  await page.keyboard.type("ggjj0");
  await page.setViewportSize({ width: 390, height: 780 });
  await page.waitForTimeout(350);
  await capture("narrow");
  check(
    "the note fits a phone",
    await live.evaluate((el) => el.clientWidth <= innerWidth && el.scrollWidth <= el.clientWidth),
  );

  await page.setViewportSize({ width: 1280, height: 820 });
  // Ensure a competing writer wins the compare-and-swap while typing.
  const external = draft + " at high water";
  await page.route(
    "**/api/local-files/write",
    async (r) => {
      await writeFile(path, external);
      await r.continue();
    },
    { times: 1 },
  );
  await live.locator(".cm-content").focus();
  await page.keyboard.type("GA!");
  await key("Escape");
  await key("Meta+s");
  await live.getByRole("button", { name: "Copy draft" }).waitFor();
  check(
    "a conflicting draft stays visible while disk changes survive",
    (await saved(external)) && (await live.getByText("Next crossing at noon!").isVisible()),
  );
  await capture("conflict");
  await row("Forgiving station search").click();
  await live.waitFor({ state: "detached" });
  await open();
  check(
    "the conflict survives switching away",
    (await live.getByText("Next crossing at noon!").isVisible()) &&
      (await live.getByRole("button", { name: "Discard draft" }).isVisible()) &&
      (await saved(external)),
  );
}
