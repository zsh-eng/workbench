import { join } from "node:path";
import { appendFile, readFile } from "node:fs/promises";

export async function workspace({ page, row, check, out, world, origin }) {
  const fileLink = new URL("/file", origin);
  fileLink.searchParams.set("repo", world.sessions.dst.cwd);
  fileLink.searchParams.set("path", "src/stations.ts");
  await appendFile(
    join(world.home, "notes", "Harbour list.md"),
    `\n\n[Station list](${fileLink})\n\nPorts to visit`,
  );
  page.setDefaultTimeout(5000);
  await page.setViewportSize({ width: 1440, height: 864 });
  const button = (name) => page.getByRole("button", { name, exact: true });
  const key = (k) => page.keyboard.press(k);
  const bar = page.getByRole("tablist", { name: "Workspace tabs" });
  const tabs = bar.getByRole("tab");
  const tab = (name) => bar.getByRole("tab", { name, exact: true });
  const current = bar.getByRole("tab", { selected: true });
  const side = page.locator('[data-slot="v2-right-sidebar"]');
  const input = page.getByLabel("Prompt input with tokens");
  const shot = (name) => page.screenshot({ path: join(out, name + ".png") });
  const openFile = async (name) => {
    await key("Meta+Shift+k");
    const picker = page.getByRole("combobox", { name: "Find file" });
    await picker.fill(name);
    await page
      .getByRole("listbox", { name: "Files" })
      .getByRole("option")
      .filter({ hasText: name })
      .first()
      .click();
    await tab(name).waitFor();
  };
  await row("Daylight saving times").click();
  await input.fill("Keep the local timezone.");
  await button("Summary").click();
  await page
    .locator("#thread-summary")
    .getByRole("button", { name: /Daylight saving times/ })
    .click();
  await page.locator('[data-slot="review-file"] [data-line]').first().waitFor();
  const titleType = (el) => {
    const s = getComputedStyle(el);
    return [s.fontSize, s.fontWeight].join("/");
  };
  const reviewType = await page.locator('[data-slot="review-file"] h1').first().evaluate(titleType);
  const width = (await side.boundingBox()).width;
  const checkSelection = async (label) => {
    check(
      label,
      await tabs.evaluateAll((nodes) => {
        const selected = nodes.filter((tab) => tab.getAttribute("aria-selected") === "true");
        if (selected.length !== 1) return false;
        const active = getComputedStyle(selected[0].parentElement);
        return (
          active.boxShadow === "none" &&
          active.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          nodes.every(
            (tab) =>
              tab === selected[0] ||
              getComputedStyle(tab.parentElement).backgroundColor !== active.backgroundColor,
          )
        );
      }),
    );
  };
  await checkSelection("the first tab has a flat selected fill");
  await shot("one");
  await key("Alt+2");
  await tab("Changes").waitFor();
  await openFile("stations.ts");
  await page.locator('[data-slot="file-reader"] [data-line]').first().waitFor();
  await tab("Changes").hover();
  await checkSelection("hover stays distinct from the selected fill");
  await shot("code");
  check(
    "the toolbar omits the palette button",
    (await button("Open command palette").count()) === 0,
  );
  await key("Meta+k");
  const commands = page.getByRole("dialog", { name: "Commands" });
  await commands.waitFor();
  await key("Escape");
  await commands.waitFor({ state: "hidden" });
  check(
    "TypeScript tab uses a mounted file symbol",
    await tab("stations.ts").evaluate((node) => {
      const ref = node.querySelector("use")?.getAttribute("href");
      return !!ref && !!document.getElementById(ref.slice(1));
    }),
  );
  const reader = page.locator('[data-slot="file-reader"]');
  await reader.focus();
  await key("Meta+f");
  await reader.getByRole("textbox", { name: "Search in file" }).waitFor();
  check(
    "Find stays in the focused source file",
    !(await page.locator('[data-slot="thread-find-bar"]').isVisible()),
  );
  await key("Escape");
  await input.focus();
  await key("Meta+f");
  await page.locator('[data-slot="thread-find-bar"]').waitFor();
  check(
    "Find follows focus back to the conversation",
    !(await reader.getByRole("textbox", { name: "Search in file" }).isVisible()),
  );
  await key("Escape");
  await button("New").click();
  await page.getByRole("textbox", { name: "Task" }).waitFor();
  await key("Meta+Shift+o");
  await page.getByRole("combobox", { name: "Find symbol in project" }).waitFor();
  check(
    "the draft has one project symbol picker with no hidden file context",
    (await page.locator('input[aria-label^="Find symbol in"]').count()) === 1 &&
      !(await reader.count()),
  );
  await key("Escape");
  await row("Daylight saving times").click();
  await reader.waitFor();
  const readme = join(world.sessions.dst.cwd, "README.md");
  const before = await readFile(readme, "utf8");
  await openFile("README.md");
  await page.locator(".med-live-note .cm-content").focus();
  await openFile("stations.ts");
  check(
    "one tab for the same file, no resize",
    (await tabs.count()) === 4 &&
      (await current.innerText()) === "stations.ts" &&
      (await side.boundingBox()).width === width,
  );
  check("Find file preserves Markdown source", before === (await readFile(readme, "utf8")));
  await button("New tab").click();
  const query = page.getByRole("combobox", { name: "New tab" });
  await query.fill("Harbour list");
  await shot("picker");
  await key("Enter");
  const live = page.locator(".med-live-note .cm-content");
  await live.waitFor();
  const editorType = await live.locator(".dm-h1").first().evaluate(titleType);
  check(`review title ${reviewType} matches editor ${editorType}`, reviewType === editorType);
  await live.focus();
  await page.keyboard.type("GA");
  await page.keyboard.type(" Check Bergen.");
  await key("Escape");
  await key("Meta+s");
  await shot("note");
  const windows = page.context().pages().length;
  await live.locator("[data-damai-path]").filter({ hasText: "Station list" }).first().click();
  await reader.waitFor();
  check(
    "a same-origin link in the editor reuses the file tab",
    (await current.innerText()) === "stations.ts" &&
      (await tabs.count()) === 5 &&
      page.context().pages().length === windows,
  );
  await tab("Harbour list.md").click();
  await live.waitFor();
  const bounds = () =>
    tabs.evaluateAll((nodes) =>
      nodes.map((node) => {
        const { x, width } = node.parentElement.getBoundingClientRect();
        return [x, width];
      }),
    );
  const initial = await bounds();
  check(
    "crowded tabs share the width",
    initial.every(([, width]) => Math.abs(width - initial[0][1]) < 0.1 && width < 174),
  );
  for (const label of ["Changes", "stations.ts", "README.md", "Harbour list.md"]) {
    await tab(label).click();
    check(
      "stable geometry when selecting " + label,
      JSON.stringify(await bounds()) === JSON.stringify(initial),
    );
  }
  await tab("Changes").click();
  await row("Forgiving station search").click();
  check("a different thread starts with its own workspace", !(await side.isVisible()));
  await row("Daylight saving times").click();
  await bar.waitFor();
  check(
    "returning to a thread restores the workspace",
    (await tabs.count()) === 5 &&
      (await current.innerText()) === "Changes" &&
      (await input.inputValue()) === "Keep the local timezone.",
  );
  await tab("Harbour list.md").click();
  await live
    .getByText(/Check Bergen/)
    .first()
    .waitFor();
  check(
    "the edit survives opening another tab and thread",
    (await readFile(join(world.home, "notes", "Harbour list.md"), "utf8")).includes(
      "Check Bergen.",
    ),
  );
  await key("Meta+Shift+b");
  check(
    "hiding the workspace leaves the draft visible",
    !(await bar.isVisible()) && (await input.isVisible()),
  );
  await key("Meta+Shift+b");
  await current.waitFor();
  check(
    "the shortcut restores the selected note",
    (await current.innerText()) === "Harbour list.md",
  );
  await current.press("Home");
  await page
    .getByRole("tablist", { name: "Workspace tabs" })
    .locator('[data-kind="review"][aria-selected="true"]')
    .waitFor();
  await key("ArrowRight");
  await bar.locator('[data-kind="changes"][aria-selected="true"]').waitFor();
  check("keyboard selects the next tab", (await current.innerText()) === "Changes");
  await checkSelection("the selected fill follows the arrow keys");
  await key("ArrowRight");
  await page.locator('[data-slot="file-reader"] [data-line]').first().waitFor();
  await key("ArrowRight");
  await live.waitFor();
  check(
    "code and Markdown keep arrow navigation on the strip",
    await current.evaluate((el) => el === document.activeElement && el.innerText === "README.md"),
  );
  await key("ArrowLeft");
  await key("ArrowLeft");
  await key("Delete");
  check("closing a tab selects its neighbour", (await current.innerText()) === "stations.ts");
  const closeChanges = async () => {
    await key("Alt+2");
    await tab("Changes").waitFor();
    const before = await bounds();
    const close = await button("Close stations.ts").boundingBox();
    const click = () => page.mouse.click(close.x + close.width / 2, close.y + close.height / 2);
    await click();
    await tab("stations.ts").waitFor({ state: "detached" });
    await click();
    await tab("README.md").waitFor({ state: "detached" });
    check(
      "rapid closes keep the next target in place",
      Math.abs((await bounds())[1][1] - before[1][1]) < 0.1,
    );
    await page.waitForFunction(
      () =>
        document
          .querySelector('[aria-label="Workspace tabs"] [role="tab"]')
          ?.parentElement.getBoundingClientRect().width > 130,
    );
    check(
      "tabs grow together after closing stops",
      (await bounds()).every(([, width]) => width > 130 && width <= 174),
    );
    await button("Close Changes").press("Enter");
    await openFile("README.md");
    await openFile("stations.ts");
  };
  await closeChanges();
  await page.setViewportSize({ width: 360, height: 740 });
  await page.waitForFunction(() => !document.querySelector('[aria-label="Resize thread list"]'));
  if (!(await bar.isVisible())) await key("Meta+Shift+b");
  await bar.waitFor();
  await page.locator('[data-slot="file-reader"] [data-line]').first().waitFor();
  await checkSelection("the selected tab stays marked on a phone");
  await shot("compact");
  check("tabs fit the phone", await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  for (let i = 0; i < 4; i++) {
    await current.press("Delete");
    await page.waitForFunction(
      (n) => document.querySelectorAll('[aria-label="Workspace tabs"] [role="tab"]').length === n,
      3 - i,
    );
  }
  check(
    "closing the final tab restores the conversation",
    !(await bar.isVisible()) && (await input.isVisible()),
  );
}
