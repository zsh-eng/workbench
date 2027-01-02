// Browser checks of an Obsidian vault note opened in `/v2` (`app/NoteView.tsx`,
// `app/use-note-file.ts`): drawn with `DocumentView`, searchable with ⌘F,
// inline word comments saved back to the vault file on disk, external agent
// edits picked up without reload, and 409 conflict replay preserving both edits.
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

const settle = (ms) => new Promise((done) => setTimeout(done, ms));

async function until(read, ms = 6000) {
  const end = Date.now() + ms;
  for (;;) {
    const value = await read();
    if (value || Date.now() > end) return value;
    await settle(150);
  }
}

export async function noteFileChecks({ page, check, world, out }) {
  const view = page.locator('[data-slot="note-view"] [data-slot="document-view"]');
  await page.getByRole("button", { name: "Comments", exact: true }).click();
  await view.waitFor();
  const path = join(world.home, "notes", "Harbour list.md");
  const original = await readFile(path, "utf8");
  const reopenNote = async () => {
    await page.keyboard.press("Meta+k");
    const search = page.getByRole("combobox", { name: "Commands" });
    await search.fill("Open note");
    await search.press("Tab");
    const notes = page.getByRole("combobox", { name: "Notes" });
    await notes.fill("Harbour list");
    await notes.press("Enter");
    await page.getByRole("button", { name: "Comments", exact: true }).click();
    await view.waitFor();
  };
  const onDisk = () => readFile(path, "utf8").catch(() => "");

  let gate = null;
  let onRequest = null;
  let onResponse = null;

  try {
    // 1. The vault note renders as a DocumentView and ⌘F searches its words.
    await page.keyboard.press("Meta+f");
    const findInput = view.locator('[data-slot="document-find"] input');
    await findInput.waitFor();
    await findInput.fill("Bergen");
    const countText = await until(async () => {
      const text = await view.locator('[data-slot="document-find"]').innerText();
      return text.includes("1 of 1") ? text : "";
    });
    check("note view: ⌘F finds text in the open Obsidian note", Boolean(countText), countText);
    await page.keyboard.press("Escape");

    // 2. Selecting words and adding a comment writes it directly into the vault note on disk.
    const box = await view.locator("p", { hasText: "Stations to add next" }).evaluate((element) => {
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
      let text = "";
      const nodes = [];
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        nodes.push([node, text.length]);
        text += node.data;
      }
      const start = text.indexOf("Plymouth");
      const place = (offset) => {
        const [node, at] = nodes.findLast(([, begin]) => begin <= offset);
        return [node, offset - at];
      };
      const range = document.createRange();
      range.setStart(...place(start));
      range.setEnd(...place(start + "Plymouth".length));
      const rect = range.getClientRects()[0];
      return {
        x1: rect.left + 1,
        y1: rect.top + rect.height / 2,
        x2: rect.right - 1,
        y2: rect.top + rect.height / 2,
      };
    });
    await page.mouse.move(box.x1, box.y1);
    await page.mouse.down();
    await page.mouse.move(box.x2, box.y2, { steps: 6 });
    await page.mouse.up();

    const startBtn = view.locator('[data-slot="comment-start"]');
    await startBtn.waitFor();
    await startBtn.click();
    await page.keyboard.type("Verify tide gauge source");
    await page.getByRole("button", { name: "New", exact: true }).click();
    await page.getByLabel("Task", { exact: true }).press("Escape");
    const unfinished = view.locator('[data-slot="comment-draft"] input');
    await unfinished.waitFor();
    check(
      "New returns to the unsent note comment",
      (await unfinished.inputValue()) === "Verify tide gauge source",
    );
    await unfinished.press("Meta+k");
    const search = page.getByRole("combobox", { name: "Commands" });
    await search.fill("Daylight saving times");
    await search.press("Enter");
    await view.waitFor({ state: "detached" });
    const before = await onDisk();
    await writeFile(path, "New line before the paragraph.\n\n" + before);
    await reopenNote();
    await unfinished.waitFor({ timeout: 5000 });
    check(
      "keyboard switching restores a draft beside the same passage after it moves",
      (await unfinished.inputValue()) === "Verify tide gauge source" &&
        !(await onDisk()).includes("Verify tide gauge source") &&
        (await unfinished.locator("xpath=ancestor::*[@data-md-row]").innerText()).includes(
          "Plymouth",
        ),
    );
    await unfinished.press("Enter");

    const saved = await until(async () => (await onDisk()).includes("Verify tide gauge source"));
    const written = await onDisk();
    check(
      "note view: a comment on selected words writes back to the vault file on disk",
      saved &&
        written.includes("[Plymouth][^c1]") &&
        /\[\^c1\]: \*\*You\*\* · /.test(written) &&
        (await view.getByText("Verify tide gauge source").count()) > 0,
      written.split("\n").find((line) => line.includes("[^c1]")) ?? "not written",
    );
    await page.screenshot({ path: join(out, "flows-note.png") });

    // 3. An external edit on disk (agent writing to Obsidian) appears without reload.
    await writeFile(path, `${await onDisk()}\nAdded by agent: Santander.\n`);
    const agentEditShown = await until(() => view.getByText("Added by agent: Santander.").count());
    check("note view: external edit on disk appears with no reload", agentEditShown > 0);

    // 4. Replying while the file changed on disk triggers 409, re-reads, and keeps both edits.
    const reply = view.getByLabel("Reply to this thread");
    await view.locator('[data-comment-thread="c1"]').first().click();
    await reply.fill("Use UKHO harmonic constants.");
    await reply.press("Meta+[");
    await page
      .getByRole("listbox", { name: "Threads" })
      .locator('[aria-selected="true"]')
      .filter({ hasText: "Forgiving station search" })
      .waitFor({ timeout: 5000 });
    // The previous thread already had this note open in Comments.
    await view.waitFor();
    await reply.waitFor({ timeout: 5000 });
    check(
      "Back keeps an unsubmitted reply in this window without editing the file",
      (await reply.inputValue()) === "Use UKHO harmonic constants." &&
        !(await onDisk()).includes("Use UKHO harmonic constants."),
    );

    let blockReads = true;
    gate = (route) => (blockReads ? route.abort() : route.continue());
    await page.route("**/api/service/read", gate);
    await writeFile(
      path,
      (await onDisk()).replace("Added by agent: Santander.", "Added by agent: Santander & Vigo."),
    );
    const statuses = [];
    // Unblock reads only after the stale write leaves the page so no poll can sneak in first.
    onRequest = (request) => {
      if (new URL(request.url()).pathname === "/api/local-files/write") blockReads = false;
    };
    onResponse = (response) => {
      if (new URL(response.url()).pathname === "/api/local-files/write")
        statuses.push(response.status());
    };
    page.on("request", onRequest);
    page.on("response", onResponse);
    await reply.press("Enter");
    const both = await until(async () => {
      if (statuses.at(-1) !== 200) return false;
      const now = await onDisk();
      return (
        now.includes("Use UKHO harmonic constants.") &&
        now.includes("Added by agent: Santander & Vigo.")
      );
    });
    check(
      "note view: 409 conflict replays the edit and keeps both writers' changes",
      both && statuses.includes(409) && statuses.at(-1) === 200,
      `statuses ${JSON.stringify(statuses)}`,
    );
  } finally {
    if (onRequest) page.off("request", onRequest);
    if (onResponse) page.off("response", onResponse);
    if (gate) await page.unroute("**/api/service/read", gate).catch(() => {});
    await writeFile(path, original);
  }
}
