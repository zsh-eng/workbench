import { test, expect, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { article } from "./sample";
import { empty, newRow } from "../src/model";
import { pack } from "../src/archive";
import { stage } from "../src/files";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const edit = (page: Page) => page.getByRole("textbox", { name: "Note", exact: true });
async function start(page: Page) {
  await page.goto("/");
  await page.evaluate(async () => await navigator.serviceWorker.ready);
  await page
    .locator("#file-input")
    .setInputFiles({ name: "Context.md", mimeType: "text/markdown", buffer: Buffer.from(article) });
  await page.locator(".paper-link").click();
  await expect(page.locator(".prose p").first()).toBeVisible();
}
async function begin(page: Page) {
  await page.keyboard.press("Shift+n");
  await expect(edit(page)).toBeFocused();
}
async function markdown(page: Page) {
  const promise = page.waitForEvent("download");
  await button(page, "Editor options").click();
  await button(page, "Download Markdown").click();
  return readFile(await (await promise).path(), "utf8");
}

// An installed service worker would satisfy this request from its precache.
test.describe("cold note engine", () => {
  test.use({ serviceWorkers: "block" });
  test("a failed WASM request can be retried without reloading the library", async ({ page }) => {
    let requests = 0;
    await page.route("**/assets/loro_wasm_bg-*.wasm", (route) =>
      ++requests === 1 ? route.abort("failed") : route.continue(),
    );
    await page.goto("/");
    const started = await page.evaluate(() => performance.timeOrigin);
    await button(page, "New note").click();
    await expect(page.locator(".writing-desk").getByRole("alert")).toBeVisible();
    expect(requests).toBe(1);
    await button(page, "Close note").click();
    await expect(page.locator(".paper-link")).toHaveCount(0);
    await button(page, "New note").click();
    await expect(edit(page)).toBeFocused();
    await page.keyboard.insertText("# Reconnected\n\nThe first successful edit.");
    await button(page, "Save note").click();
    await expect(page.locator(".note-page h1")).toHaveText("Reconnected");
    await button(page, "Write in this note").click();
    await expect(edit(page)).toContainText("The first successful edit.");
    expect(requests).toBe(2);
    expect(await page.evaluate(() => performance.timeOrigin)).toBe(started);
  });
});

test("live Markdown, tasks, table columns, inline and display math, and Pele remain local", async ({
  page,
  context,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await start(page);
  await context.setOffline(true);
  await begin(page);
  const source =
    "# What survives a restart?\n\nA transaction can finish **before** its owner hears back. How does the reader tell?\n\n- [x] Trace the commit\n- [ ] Reconnect from a second device\n\n```mermaid\nflowchart LR\n  A[Write] --> B[(Log)]\n  B --> C[Replay]\n```\n\n## A useful bound\n\nAt quorum $q = \\lfloor n / 2 \\rfloor + 1$, two majorities must overlap.\n\n| Replicas | Quorum |\n| --- | --- |\n| 3 | 2 |\n| 5 | 3 |\n\n$$\n\\sum_{i=1}^{n} x_i^2\n$$\n\nCheck the final step.";
  await page.keyboard.insertText(source);
  await expect(page.locator(".cm-editor .note-diagram svg").first()).toBeAttached();
  await expect(page.locator(".cm-editor .katex")).toHaveCount(2);
  const task = page.locator(".live-task").last();
  await task.click();
  await expect(task).toBeChecked();
  await page.locator(".live-block table").click();
  await expect(page.locator(".cm-line").filter({ hasText: "| Replicas | Quorum |" })).toBeVisible();
  const result = source.replace("- [ ]", "- [x]");
  expect(await markdown(page)).toBe(result);
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  await expect(page.locator(".cm-editor .note-diagram")).toHaveCount(0);
  await expect(edit(page)).toContainText("flowchart LR");
  await button(page, "Editor options").click();
  await button(page, "Preview note").click();
  const preview = page.locator(".writing-preview");
  await expect(preview.locator(".katex")).toHaveCount(2);
  await expect(preview.locator(".note-diagram svg").first()).toBeVisible();
  await expect(preview.locator("[data-task=done]")).toHaveCount(2);
  const columns = await preview
    .locator("table")
    .evaluate((t) =>
      [...t.querySelectorAll("tr")].map((tr) => tr.children[1].getBoundingClientRect().x),
    );
  expect(columns.length).toBe(3);
  expect(Math.max(...columns) - Math.min(...columns)).toBeLessThan(1);
  await button(page, "Return to writing").click();
  await button(page, "Save note").click();
  await expect(page.locator(".rail-entry")).toHaveCount(1);
  await page.reload();
  await button(page, "Highlights and notes").click();
  await button(page, "Entry actions").first().click();
  await button(page, "Open full note").click();
  await expect(page.locator(".note-window .note-diagram svg").first()).toBeAttached();
  expect(errors).toEqual([]);
});
test("a cell opens at its own source even after escaped pipes and repeated words", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  const source = [
    "Location | Reading | Repeat",
    "--- | --- | ---",
    "Cape 🌊 \\| east <kbd>Esc</kbd> | 5 ms | 5 ms",
    "West | 5 ms | 5 ms",
    "",
    "End",
  ].join("\n");
  await page.keyboard.insertText(source);
  const cell = page.locator(".live-block table tbody tr").first().getByRole("cell").last();
  await expect(cell).toHaveText("5 ms");
  await expect(page.locator(".live-block table kbd")).toHaveCSS("border-bottom-width", "2px");
  await cell.click();
  await expect(edit(page)).toBeFocused();
  await page.keyboard.insertText("Check ");
  expect(await markdown(page)).toBe(source.replace("5 ms | 5 ms", "5 ms | Check 5 ms"));
});

test("keyboard formatting, command insertion, basic Vim, and undo leave no key events in the reader", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  await page.keyboard.type("Important");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("ControlOrMeta+i");
  expect(await markdown(page)).toBe("*Important*");
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await markdown(page)).toBe("Important");
  await edit(page).focus();
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.type("/mer");
  await expect(page.getByRole("option", { name: "Mermaid" })).toBeVisible();
  await page.keyboard.press("Enter");
  expect(await markdown(page)).toContain("flowchart LR");
  await button(page, "Vim mode").click();
  await expect(page.locator(".mode")).toHaveText(/normal/i);
  await page.keyboard.press("Escape");
  await page.keyboard.type("gg0i");
  await expect(page.locator(".mode")).toHaveText(/insert/i);
  await page.keyboard.type("Next: ");
  await page.keyboard.press("Escape");
  await expect(page.locator(".mode")).toHaveText(/normal/i);
  await page.keyboard.type("gg0");
  await page.keyboard.type("dw");
  expect(await markdown(page)).toMatch(/^: Important/);
  await edit(page).focus();
  await page.keyboard.type("u");
  expect(await markdown(page)).toMatch(/^Next: Important/);
  await edit(page).focus();
  await page.keyboard.type(":wq");
  await page.keyboard.press("Enter");
  await expect(page.locator(".writing-desk")).toHaveCount(0);
  await expect(page.locator(".rail-entry")).toContainText("Next: Important");
  await begin(page);
  await page.keyboard.type(":q");
  await page.keyboard.press("Enter");
  await expect(page.locator(".writing-desk")).toHaveCount(0);
  await expect(page.locator(".rail-entry")).toHaveCount(1);
});
test("quote links return to the original passage and keep the draft in place while reading", async ({
  page,
}) => {
  await start(page);
  await page
    .locator(".prose p")
    .first()
    .evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      getSelection()!.removeAllRanges();
      getSelection()!.addRange(range);
    });
  await button(page, "Quote in note").click();
  await expect(edit(page)).toContainText("A short introduction");
  await page.keyboard.type("An observation");
  await button(page, "Editor options").click();
  await button(page, "Expand editor").click();
  await expect(page.locator(".writing-desk.expanded")).toBeVisible();
  await button(page, "Editor options").click();
  await button(page, "Write beside paper").click();
  await button(page, "Save note").click();
  const quote = page.locator('.rail-entry .note-prose a[href*="?mark="]');
  await expect(quote).toHaveText("Passage");
  await quote.click();
  await expect(page.locator(".rail-entry.focused")).toContainText("A short introduction");
  const summary = page.locator(".rail-entry .note-summary");
  await expect(summary).toContainText("A short introduction");
  await expect(summary).toContainText("· Passage");
  await expect(summary).not.toContainText(">");
  await expect(page.locator(".article mark")).toContainText("A short introduction");
  await page.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", { value: { writeText: async () => {} } }),
  );
  await page.locator(".article mark").first().click();
  await button(page, "Comment").click();
  const comment = page.getByRole("textbox", { name: "Comment", exact: true });
  await comment.fill("My revised thought");
  await button(page, "Copy passage").click();
  await expect(comment).toHaveValue("My revised thought");
  await button(page, "Quote in note").click();
  await expect(edit(page)).toBeFocused();
  await button(page, "Save note").click();
  await expect(page.locator(".note-comment")).toHaveText("My revised thought");
  await expect(page.locator(".article mark")).toHaveCount(1);
});
test("an interrupted note has a recoverable draft after going back and reloading offline", async ({
  page,
  context,
}) => {
  await start(page);
  await begin(page);
  await context.setOffline(true);
  await page.keyboard.insertText("A local 🌱 draft.");
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.reload();
  await page.locator(".paper-link").click();
  await button(page, "Highlights and notes").click();
  await page.getByRole("button", { name: /Resume local draft/ }).click();
  await expect(edit(page)).toContainText("A local 🌱 draft.");
  await button(page, "Save note").click();
  await expect(page.locator(".rail-entry")).toHaveCount(1);
  await expect(page.locator(".recovered-draft")).toHaveCount(0);
});
test("Zotero standalone HTML and local pictures stay readable and editable without tracking", async ({
  page,
}) => {
  const data = empty(),
    files = new Map<string, Blob>();
  const origin = { app: "Zotero" as const, key: "KEY" };
  const image = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvEEgAAAABJRU5ErkJggg==",
    "base64",
  );
  const attachment = await stage(files, new Blob([image], { type: "image/png" }), "diagram.png");
  const html =
    '<div><h1>Notebook</h1><p>A <strong>bold</strong> claim</p><img data-attachment-key="IMG" src="https://example.invalid/track" onerror="alert(1)"/><img src="https://example.invalid/other" /><script>window.pwned=true</script></div>';
  const original = await stage(files, new Blob([html], { type: "text/html" }), "original.html");
  data.papers.push({ ...newRow("s"), origin, title: "Notebook", authors: [], tags: [] });
  data.notes.push({
    ...newRow("s"),
    origin,
    paperId: "s",
    body: "Notebook\nA bold claim",
    original,
  });
  data.editions.push({
    ...newRow("a"),
    origin: { ...origin, key: "IMG" },
    title: "Image",
    paperId: "s",
    attachment,
  });
  const blob = await pack(data, async (ref) => files.get(ref.id)!);
  const leaked: string[] = [];
  page.on("request", (request) => {
    if (request.url().includes("example.invalid")) leaked.push(request.url());
  });
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "A.papers",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(await blob.arrayBuffer()),
  });
  await page.locator(".paper-link").click();
  await expect(page.locator(".note-page strong")).toHaveText("bold");
  const picture = page.locator(".note-page img");
  await expect(picture).toHaveCount(1);
  await expect(picture).toHaveAttribute("src", /^blob:/);
  await button(page, "Write in this note").click();
  await expect(edit(page)).toBeVisible();
  const text = await markdown(page);
  expect(text).toContain("**bold**");
  expect(text).toContain("papers-image:IMG");
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("\n\nA new thought.");
  await button(page, "Save note").click();
  await expect(page.locator(".writing-desk")).toHaveCount(0);
  await expect(page.locator(".note-page")).toContainText("A new thought.");
  await expect(picture).toHaveCount(1);
  expect(leaked).toEqual([]);
  expect(await page.evaluate(() => "pwned" in window)).toBe(false);
});

test("a standalone note starts instantly, survives offline reload and stays in its folder", async ({
  page,
  context,
}) => {
  const errors: Error[] = [];
  page.on("pageerror", (e) => errors.push(e));
  await page.goto("/");
  await page.evaluate(async () => await navigator.serviceWorker.ready);
  await page.reload();
  await context.setOffline(true);
  await button(page, "New folder").click();
  await page.getByPlaceholder("Folder name").fill("Observations");
  await button(page, "Create folder").click();
  await page.getByRole("link", { name: /Observations/ }).click();
  await button(page, "New note").click();
  await expect(edit(page)).toBeFocused();
  await page.keyboard.press("ControlOrMeta+e");
  await expect(page.locator(".writing-preview")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(edit(page)).toBeFocused();
  await button(page, "Cancel").click();
  await expect(page.locator(".paper-link")).toHaveCount(0);
  await begin(page);
  await page.keyboard.insertText("# Before the first write\n\nA quiet afternoon.");
  await page.reload();
  await page.getByRole("link", { name: "Highlights & notes" }).click();
  await page.getByRole("button", { name: /Resume local draft/ }).click();
  await expect(edit(page)).toContainText("A quiet afternoon.");
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".note-page h1")).toHaveText("Before the first write");
  await button(page, "Write in this note").click();
  await expect(edit(page)).toHaveCount(1);
  await button(page, "Save note").click();
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(page.locator(".recovered-draft")).toHaveCount(0);
  await expect(page.locator(".history-entry")).toHaveCount(1);
  await page.getByRole("link", { name: /Observations/ }).click();
  await expect(page.locator(".paper-link")).toHaveAttribute("title", "Before the first write");
  await expect(page.locator(".paper-link")).toHaveCount(1);
  expect(errors).toEqual([]);
});

test("double bracket completion creates a stable paper link, with a backlink outside code", async ({
  page,
}) => {
  await start(page);
  const paperPath = new URL(page.url()).hash;
  await page.getByRole("link", { name: "Back to library" }).click();
  await begin(page);
  await page.keyboard.insertText("# A small library\n\nSee ");
  await page.keyboard.type("[[Comput");
  await expect(page.locator(".cm-tooltip-autocomplete li").first()).toContainText(
    "Computing in context",
  );
  await page.keyboard.press("Enter");
  const link = "[Computing in context](" + paperPath + ")";
  expect(await markdown(page)).toBe("# A small library\n\nSee " + link);
  await button(page, "Save note").click();
  await page.getByRole("link", { name: "Back to library" }).click();
  await begin(page);
  await page.keyboard.insertText("# Just an example\n\n```md\n" + link + "\n```");
  await button(page, "Save note").click();
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.locator('.paper-link[title="A small library"]').click();
  await page.locator(".note-page").getByRole("link", { name: "Computing in context" }).click();
  await button(page, "Paper menu").click();
  await button(page, "Paper information").click();
  await expect(page.locator(".backlink")).toHaveCount(1);
  await expect(page.locator(".backlink")).toContainText("A small library");
  await page.locator(".backlink").click();
  await expect(page.locator(".note-page h1")).toHaveText("A small library");
});

test("typing and navigation ease the painted caret while reduced motion stays immediate", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await start(page);
  await begin(page);
  const watch = () =>
    page.evaluate(() => {
      const animate = Element.prototype.animate;
      Element.prototype.animate = function (...args: Parameters<typeof animate>) {
        const v = animate.apply(this, args);
        if (this.matches(".cm-cursor-primary,.cm-fat-cursor")) {
          const key = this.matches(".cm-fat-cursor") ? "vimMoves" : "caretMoves";
          const d = document.documentElement.dataset;
          d[key] = String(1 + Number(d[key] ?? "0"));
          v.addEventListener("finish", () => {
            if (this.isConnected) d[key + "Finished"] = String(v.effect?.getTiming().duration);
          });
        }
        return v;
      };
    });
  await watch();
  await page.keyboard.type("Leaf and stem");
  const root = page.locator("html");
  await expect(root).toHaveAttribute("data-caret-moves-finished", "48");
  await page.waitForTimeout(100);
  await page.keyboard.press("ArrowLeft");
  await expect(root).toHaveAttribute("data-caret-moves-finished", "65");
  await page.keyboard.type("s");
  await expect(edit(page)).toContainText("Leaf and stesm");
  await expect(root).toHaveAttribute("data-caret-moves-finished", "48");
  await button(page, "Vim mode").click();
  await page.waitForTimeout(140);
  await page.keyboard.press("h");
  await expect(root).toHaveAttribute("data-vim-moves-finished", "65");
  const before = await root.getAttribute("data-vim-moves");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.keyboard.press("h");
  await page.waitForTimeout(110);
  await expect(root).toHaveAttribute("data-vim-moves", before!);
});

test("a failed draft write keeps the editor and Markdown download available", async ({ page }) => {
  await start(page);
  await begin(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (this.name === "noteDrafts")
        throw new DOMException("Test storage is full", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  const body = "This paragraph only exists here.";
  await page.keyboard.insertText(body);
  await expect(page.getByRole("alert")).toContainText("Local draft failed");
  await button(page, "Keep draft and close").click();
  await expect(page.getByRole("alert")).toContainText("This draft could not be saved");
  await expect(edit(page)).toContainText(body);
  expect(await markdown(page)).toBe(body);
  const before = page.url();
  const confirm = page.waitForEvent("dialog");
  const back = page.getByRole("link", { name: "Back to library" }).click();
  await (await confirm).dismiss();
  await back;
  await expect(page).toHaveURL(before);
  await expect(edit(page)).toContainText(body);
});

test("an open saved note deleted in another tab remains recoverable without reviving its ID", async ({
  page,
  context,
}) => {
  await start(page);
  await begin(page);
  await page.keyboard.insertText("Original field notes");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".write-status")).toContainText("Saved");
  const other = await context.newPage();
  await other.goto(page.url());
  await button(other, "Highlights and notes").click();
  await expect(other.locator(".rail-entry")).toContainText("Original field notes");
  await button(other, "Entry actions").first().click();
  await button(other, "Remove entry").click();
  await button(other, "Remove").click();
  await expect(page.getByRole("alert")).toContainText("removed elsewhere");
  await page.keyboard.insertText(" saved again");
  await button(page, "Keep draft and close").click();
  await page.getByRole("button", { name: /Recover as new note/ }).click();
  await expect(edit(page)).toContainText("Original field notes saved again");
  await button(page, "Save note").click();
  await expect(other.locator(".rail-entry")).toHaveCount(1);
  await expect(other.locator(".rail-entry")).toContainText("saved again");
});
test("the first edit preserves significant Markdown indentation and headings from Papers", async ({
  page,
}) => {
  const data = empty();
  const body = "    code\n    next\n\n# Notes: core\n\n*Add your notes about this paper here.*\n";
  data.papers.push({ ...newRow("p"), title: "Older notes", authors: [], tags: [] });
  data.notes.push({ ...newRow("p"), paperId: "p", body, origin: { app: "Papers", key: "n" } });
  const archive = await pack(data, async () => {
    throw Error("Unexpected file");
  });
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Earlier.papers",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(await archive.arrayBuffer()),
  });
  await page.locator(".paper-link").click();
  await button(page, "Write in this note").click();
  await expect(edit(page)).toBeFocused();
  expect(await markdown(page)).toBe(body);
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+End");
  await page.keyboard.insertText("After.");
  expect(await markdown(page)).toBe(body + "After.");
});

test("dropping a file does not dismiss a local writing session", async ({ page }) => {
  await page.goto("/");
  await button(page, "New note").click();
  await expect(edit(page)).toBeFocused();
  await page.keyboard.insertText("Keep this thought.");
  await page.locator(".write-bar").evaluate((bar) => {
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["# No import"], "Reading.md", { type: "text/markdown" }));
    for (const event of ["dragover", "drop"])
      bar.dispatchEvent(new DragEvent(event, { bubbles: true, cancelable: true, dataTransfer }));
  });
  await expect(edit(page)).toContainText("Keep this thought.");
  await expect(page.locator(".dropping")).toHaveCount(0);
  await button(page, "Save note").click();
  await page.getByRole("link", { name: "Back to library" }).click();
  await expect(page.locator(".paper-link")).toHaveCount(1);
});

test("the highlight picker reaches later passages and inserts CRLF quotes with a trailing caret", async ({
  page,
}) => {
  const data = empty();
  const files = new Map<string, Blob>();
  const text = await stage(
    files,
    new Blob(["First\r\nSecond"], { type: "text/plain" }),
    "text.txt",
  );
  data.papers.push({ ...newRow("paper"), title: "Observations", authors: [], tags: [] });
  data.editions.push({ ...newRow("reading"), paperId: "paper", title: "Selection source", text });
  for (let i = 0; i < 63; i++) {
    data.marks.push({
      ...newRow("mark" + i, 100 - i),
      paperId: "paper",
      editionId: "reading",
      origin: { app: "Zotero", key: "Z" + i },
      kind: "highlight",
      color: "yellow",
      quote: i === 62 ? "First\r\nSecond\rThird" : "Passage " + i,
      comment: "",
      tags: [],
      anchors: [],
    });
  }
  const blob = await pack(data, async (ref) => files.get(ref.id)!);
  await page.goto("/");
  await page.locator("#file-input").setInputFiles({
    name: "Selections.papers",
    mimeType: "application/octet-stream",
    buffer: Buffer.from(await blob.arrayBuffer()),
  });
  await expect(page.locator(".paper-item")).toHaveCount(1);
  await begin(page);
  await page.keyboard.type("/high");
  await page.getByRole("option", { name: /Highlights/ }).waitFor();
  await page.keyboard.press("Enter");
  const search = page.getByRole("combobox", { name: "Search highlights" });
  await expect(search).toBeFocused();
  await expect(page.getByRole("option")).toHaveCount(50);
  await page.getByRole("listbox").evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(page.getByRole("option")).toHaveCount(63);
  await search.fill("second");
  await expect(page.getByRole("option")).toHaveCount(1);
  await expect(page.locator(".picked-text mark")).toHaveText("Second");
  await search.press("Enter");
  await expect(edit(page)).toBeFocused();
  await page.keyboard.insertText("My own words");
  await expect(edit(page)).toContainText("My own words");
  await button(page, "Insert block").click();
  await button(page, "From highlights…").click();
  await expect(search).toBeFocused();
  await search.press("Escape");
  await expect(search).toHaveCount(0);
  await expect(edit(page)).toBeFocused();
  expect(await markdown(page)).toBe(
    "> First\n> Second\n> Third\n>\n> [Observations · Passage](#/paper/paper?mark=mark62)\n\nMy own words",
  );
});

test("a pasted screenshot survives an interrupted draft, an offline read and a clean restore", async ({
  page,
  context,
  browser,
  baseURL,
}, testInfo) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await start(page);
  await begin(page);
  await context.setOffline(true);
  await page.keyboard.insertText("Compare the measurements.");
  const preview = async (p: Page, selector: string) => {
    const pic = p.locator(selector).first();
    await expect(pic).toHaveAttribute("src", /^blob:/);
    await expect.poll(() => pic.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(240);
  };
  await edit(page).evaluate(async (el) => {
    const canvas = document.createElement("canvas");
    canvas.width = 240;
    canvas.height = 120;
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#00b050";
    ctx.fillRect(0, 0, 240, 120);
    const blob = await new Promise<Blob>((resolve) => canvas.toBlob((b) => resolve(b!)));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], "Chart.png", { type: "image/png" }));
    el.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true }),
    );
  });
  await preview(page, ".live-block img");
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.reload();
  await page.locator(".paper-link").click();
  await button(page, "Highlights and notes").click();
  await page.getByRole("button", { name: /Resume local draft/ }).click();
  await preview(page, ".live-block img");
  await button(page, "Editor options").click();
  await button(page, "Preview note").click();
  await preview(page, ".writing-preview img");
  const text = await markdown(page);
  expect(text).toMatch(
    /^Compare the measurements\.\n\n!\[Chart\]\(papers-image:image-[0-9a-f-]+\)\n\n$/,
  );
  await button(page, "Save note").click();
  await preview(page, ".rail-entry .note-prose img");
  await page.getByRole("link", { name: "Back to library" }).click();
  await button(page, "Library settings").click();
  const download = page.waitForEvent("download");
  await button(page, "Export library").click();
  const path = testInfo.outputPath("images.papers");
  await (await download).saveAs(path);
  const fresh = await browser.newContext({ baseURL });
  try {
    const other = await fresh.newPage();
    await other.goto("/");
    await other.evaluate(async () => await navigator.serviceWorker.ready);
    await other.locator("#file-input").setInputFiles(path);
    await expect(other.locator(".paper-link")).toHaveCount(1);
    await fresh.setOffline(true);
    await other.reload();
    await other.locator(".paper-link").click();
    await button(other, "Highlights and notes").click();
    await other.locator(".rail-entry .jump").first().click();
    await preview(other, ".rail-entry .note-prose img");
    await button(other, "Entry actions").first().click();
    await button(other, "Edit note").click();
    await preview(other, ".live-block img");
    expect(await markdown(other)).toBe(text);
  } finally {
    await fresh.close();
  }
  expect(errors).toEqual([]);
});

test("paste over prose creates a link, while code and source mode keep plain text", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  const url = "https://example.org/a_(b)";
  async function paste() {
    return edit(page).evaluate((el, href) => {
      const transfer = new DataTransfer();
      transfer.setData("text/plain", href);
      const event = new ClipboardEvent("paste", {
        clipboardData: transfer,
        bubbles: true,
        cancelable: true,
      });
      el.dispatchEvent(event);
    }, url);
  }
  await page.keyboard.type("A label");
  await page.keyboard.press("ControlOrMeta+a");
  await paste();
  await expect(edit(page)).toContainText("A label");
  expect(await markdown(page)).toBe("[A label](https://example.org/a_%28b%29)");
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  expect(await markdown(page)).toBe("A label");
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText("`literal`");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await paste();
  expect(await markdown(page)).toBe("`litera" + url + "`");
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("Source");
  await page.keyboard.press("ControlOrMeta+a");
  await paste();
  expect(await markdown(page)).toBe(url);
});

const imageFile = {
  name: "Small.png",
  mimeType: "image/png",
  buffer: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIW2P4//8/AwAI/AL+KDvEEgAAAABJRU5ErkJggg==",
    "base64",
  ),
};
async function addPicture(page: Page) {
  await page.locator('input[aria-label="Add note images"]').setInputFiles(imageFile);
  await expect(page.locator(".live-block img").first()).toHaveAttribute("src", /^blob:/);
}

test("undoing the only image clears its draft, while redo survives leaving the page", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  await addPicture(page);
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(button(page, "Save note")).toBeDisabled();
  const back = () => page.getByRole("link", { name: "Back to library" }).click();
  await back();
  await page.reload();
  await page.locator(".paper-link").click();
  await button(page, "Highlights and notes").click();
  await expect(page.locator(".recovered-draft")).toHaveCount(0);
  await expect(page.locator(".rail-entry")).toHaveCount(0);
  await begin(page);
  await addPicture(page);
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+z");
  await edit(page).focus();
  await page.keyboard.press("ControlOrMeta+Shift+z");
  await back();
  await page.reload();
  await page.locator(".paper-link").click();
  await button(page, "Highlights and notes").click();
  await page.getByRole("button", { name: /Resume local draft/ }).click();
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
});

test("a quota failure offers the actual unsaved image bytes as well as Markdown", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args: Parameters<typeof put>) {
      if (["noteDrafts", "notes", "editions", "noteHeads"].includes(this.name))
        throw new DOMException("Full storage", "QuotaExceededError");
      return put.apply(this, args);
    };
  });
  await addPicture(page);
  await expect(page.getByRole("alert")).toContainText("Local draft failed");
  const saved = page.waitForEvent("download");
  await button(page, "Download Small.png").click();
  const copy = await saved;
  expect(await readFile(await copy.path())).toEqual(imageFile.buffer);
  expect(await markdown(page)).toContain(
    "papers-image:" + copy.suggestedFilename().replace(/\.png$/, ""),
  );
  await button(page, "Save note").click();
  await expect(page.getByRole("alert")).toContainText("Full storage");
  await expect(button(page, "Download Small.png")).toBeVisible();
});

test("images can move between notebooks before saving and remain available by link after saving", async ({
  page,
}) => {
  await page.goto("/");
  await page.evaluate(async () => await navigator.serviceWorker.ready);
  await begin(page);
  await addPicture(page);
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  await page.keyboard.press("ControlOrMeta+a");
  const transfer = await edit(page).evaluate((el) => {
    const data = new DataTransfer();
    const event = new ClipboardEvent("cut", {
      clipboardData: data,
      bubbles: true,
      cancelable: true,
    });
    el.dispatchEvent(event);
    return data.getData("text/plain");
  });
  expect(transfer).toContain("papers-image:");
  await expect(button(page, "Save note")).toBeDisabled();
  await button(page, "Cancel").click();
  await expect(edit(page)).toHaveCount(0);
  await begin(page);
  async function paste(value: string) {
    await edit(page).evaluate((el, source) => {
      const data = new DataTransfer();
      data.setData("text/plain", source);
      el.dispatchEvent(
        new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
      );
    }, value);
  }
  await paste(transfer);
  await button(page, "Editor options").click();
  await button(page, "Source mode").click();
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
  const saved = await markdown(page);
  await button(page, "Save note").click();
  await expect(page.locator(".note-page img")).toHaveAttribute("src", /^blob:/);
  await page.getByRole("link", { name: "Back to library" }).click();
  await page.reload();
  await expect(page.locator(".paper-link")).toHaveCount(1);
  await begin(page);
  await page.keyboard.insertText("# The other notebook\n\n");
  await paste(saved);
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
  await button(page, "Save note").click();
  await expect(page.locator(".note-page img")).toHaveAttribute("src", /^blob:/);
  await page.reload();
  await expect(page.locator(".note-page img")).toHaveAttribute("src", /^blob:/);
});

test("live formatting preserves plain Markdown, a normal Vim block, and quiet yanks", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  const source = "First line\nSecond line\n\n- A *single* italic\n- A **bold** idea\n\nEnd";
  await page.keyboard.insertText(source);
  await expect(page.locator(".live-bullet")).toHaveCount(2);
  await expect(page.locator(".live-em")).toHaveCSS("font-style", "italic");
  expect(
    await page.locator(".live-em").evaluate(async (element) => {
      const style = getComputedStyle(element);
      await document.fonts.load("italic 400 16px Inter", "single");
      return (
        style.fontFamily.includes("Inter") &&
        document.fonts.check("italic 400 16px Inter", "single")
      );
    }),
  ).toBe(true);
  expect(
    await page
      .locator(".live-bullet")
      .first()
      .evaluate((el) => {
        const style = getComputedStyle(el, "::after");
        return style.borderRadius === "50%" && parseFloat(style.width) > 2;
      }),
  ).toBe(true);
  await button(page, "Vim mode").click();
  await page.keyboard.type("gg0");
  const block = page.locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toHaveCSS("border-radius", "0px");
  const height = () => block.evaluate((el) => el.getBoundingClientRect().height);
  const normal = await height();
  expect(normal).toBeGreaterThan(12);
  for (const key of ["z", "z", "j", "g", "g", "d", "Escape", "y", "Escape", "c", "Escape"]) {
    await page.keyboard.press(key);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await height()).toBeCloseTo(normal, 0);
    if (key === "j") continue;
    expect(
      await block.evaluate(
        (el) =>
          el
            .getAnimations()
            .filter((a) => (a.effect as KeyframeEffect).getKeyframes().some((k) => !!k.transform))
            .length,
      ),
    ).toBe(0);
  }
  await page.keyboard.type("yy");
  await expect(page.locator(".yank-flash")).toHaveText("First line");
  await expect(page.getByText(/lines? yanked/)).toHaveCount(0);
  await expect(page.locator(".yank-flash")).toHaveCount(0);
  await page.keyboard.type("Gyy");
  await expect(page.locator(".yank-flash")).toHaveText("End");
  await page.keyboard.press("i");
  await expect(page.locator(".mode")).toHaveText(/insert/i);
  const caret = page.locator(".cm-cursor-primary:not(.cm-fat-cursor)");
  await expect(caret).toHaveCSS("border-radius", "999px");
  expect(await caret.evaluate((el) => el.getBoundingClientRect().width)).toBeLessThanOrEqual(2);
  expect((await markdown(page)).trim()).toBe(source);
});

test("horizontal and vertical Vim moves ease once, land exactly and respect reduced motion", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  await page.keyboard.insertText("Movement on one line.\nAnd another.");
  await button(page, "Vim mode").click();
  await page.keyboard.type("gg0");
  const block = page.locator(".cm-fat-cursor.cm-cursor-primary");
  await expect(block).toBeVisible();
  await page.evaluate(() => {
    const animate = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = animate.apply(this, args);
      if (this.matches(".cm-fat-cursor.cm-cursor-primary")) {
        const frames = (animation.effect as KeyframeEffect).getKeyframes();
        if (frames.some((frame) => frame.transform)) {
          animation.pause();
          animation.currentTime = 0;
          this.setAttribute("data-paused", "true");
        }
      }
      return animation;
    };
  });
  const x = () => block.evaluate((el) => el.getBoundingClientRect().left);
  await page.waitForTimeout(120);
  const initial = await x();
  await page.keyboard.press("l");
  await expect(block).toHaveAttribute("data-paused", "true");
  expect(Math.abs((await x()) - initial)).toBeLessThanOrEqual(1.5);
  const shift = await block.evaluate((el) => {
    const shift = new DOMMatrix(getComputedStyle(el).transform).m41;
    for (const a of el.getAnimations()) if (a.playState === "paused") a.finish();
    el.removeAttribute("data-paused");
    return shift;
  });
  expect(shift).toBeLessThan(-2);
  const final = await x();
  expect(Math.abs(final - initial + shift)).toBeLessThanOrEqual(1.5);
  const y = () => block.evaluate((el) => el.getBoundingClientRect().top);
  const startY = await y();
  await page.keyboard.press("j");
  await expect(block).toHaveAttribute("data-paused", "true");
  expect(Math.abs((await y()) - startY)).toBeLessThanOrEqual(1);
  const vertical = await block.evaluate((el) => {
    const movement = new DOMMatrix(getComputedStyle(el).transform).m42;
    for (const animation of el.getAnimations())
      if (animation.playState === "paused") animation.finish();
    el.removeAttribute("data-paused");
    return movement;
  });
  expect(vertical).toBeLessThan(-8);
  expect(Math.abs((await y()) - startY + vertical)).toBeLessThanOrEqual(1);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.waitForTimeout(120);
  await page.keyboard.press("k");
  await page.keyboard.press("h");
  await expect.poll(x).toBeCloseTo(initial, 0);
  await expect(block).not.toHaveAttribute("data-paused");
});

test("long image and note labels cannot put half a glyph into the editing history", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  const first = "Soundings " + "a".repeat(179);
  await page.keyboard.insertText(first + "🌊 on the shore");
  await button(page, "Save note").click();
  await expect(page.locator(".rail-entry")).toHaveCount(1);
  await begin(page);
  await page.keyboard.type("[[Soundings");
  await expect(page.locator(".cm-tooltip-autocomplete li").first()).toHaveText(/Soundings/);
  await page.keyboard.press("Enter");
  const base = "b".repeat(89);
  await page
    .locator('input[aria-label="Add note images"]')
    .setInputFiles({ ...imageFile, name: base + "🌊.png" });
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
  const saved = await markdown(page);
  expect(saved).toContain("[" + first + "](");
  expect(saved).toContain("![" + base + "](papers-image:");
  expect(saved).not.toContain("\uFFFD");
  await button(page, "Save note").click();
  await expect(page.locator(".rail-entry")).toHaveCount(2);
  await page.reload();
  await button(page, "Highlights and notes").click();
  const entries = page.locator(".rail-entry");
  await entries.filter({ hasText: base }).locator(".jump").click();
  const entry = entries.filter({ has: page.getByRole("img", { name: base, exact: true }) });
  await expect(entry.locator(".note-prose img")).toHaveAttribute("src", /^blob:/);
  await entry.getByRole("button", { name: "Entry actions" }).click();
  await button(page, "Edit note").click();
  await expect(page.locator(".live-block img")).toHaveAttribute("src", /^blob:/);
  expect(await markdown(page)).toBe(saved);
});

test("Vim finds on input, handles paste and removes cancelled results without a delayed repaint", async ({
  page,
}) => {
  await start(page);
  await begin(page);
  await page.keyboard.insertText("Start here.\nHarbour harbour HARBOUR\nÉtude étude");
  await button(page, "Vim mode").click();
  await page.keyboard.type("gg0/");
  const prompt = page.getByRole("textbox", { name: "Search forward" });
  await expect(prompt).toBeFocused();
  const hits = edit(page).locator(".cm-vimMatch");
  await page.keyboard.insertText("harb");
  expect(await hits.allTextContents()).toEqual(["Harb", "harb", "HARB"]);
  await prompt.fill("Étu");
  expect(await hits.allTextContents()).toEqual(["Étu"]);
  await prompt.fill("étu");
  expect(await hits.allTextContents()).toEqual(["Étu", "étu"]);
  await page.keyboard.press("Escape");
  await page.waitForTimeout(90);
  await expect(edit(page).locator(".cm-searchMatch")).toHaveCount(0);
  await expect(page.locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("S");
  await page.keyboard.type("/harbour");
  await page.keyboard.press("Enter");
  await expect(page.locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("H");
  await page.keyboard.press("n");
  await expect(page.locator(".cm-fat-cursor.cm-cursor-primary")).toHaveText("h");
});
