import { expect, type Page } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";

import {
  input,
  editing,
  doc,
  title,
  rows,
  destination,
  journal,
  attach,
  send,
  track,
  create,
  parkDocument,
  stageJetty,
  browse,
} from "./journal-steps";

test("Journal keeps the file tree in place and lets a note interrupt an unsent draft", async ({
  app,
}) => {
  const entry = destination(app, "Journal");
  const tree = app.getByRole("tree");
  const note = tree.getByRole("treeitem", { name: "Weather log" });
  const before = await note.boundingBox();
  await journal(app);
  await expect(entry).toHaveAttribute("aria-current", "page");
  await expect(tree.getByRole("treeitem", { selected: true })).toHaveCount(0);
  await expect(app.getByRole("complementary")).toHaveCount(1);
  expect(await note.boundingBox()).toEqual(before);
  await input(app).fill("Ferry at six");
  await note.click();
  await expect(note).toHaveAttribute("aria-selected", "true");
  await expect(editor(app)).toBeVisible();
  await journal(app);
  await expect(input(app)).toHaveValue("Ferry at six");
  await button(app, "Hide sidebar").click();
  await expect(tree).toBeHidden();
  await button(app, "Show sidebar").click();
  await expect(tree).toBeVisible();
  await tree.focus();
  await key(app, "Enter");
  await expect(editor(app)).toBeVisible();
});

const sample = "A quiet minute before the first ferry.";
test("Journal can still open and write if the Notes database cannot be opened", async ({ app }) => {
  await journal(app);
  await send(app, "An early start");
  await app.addInitScript(() => {
    const open = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (name: string, version?: number) {
      if (!name.startsWith("damai.personal.journal.")) throw new Error("Test vault unavailable");
      return open.call(this, name, version);
    };
  });
  await app.reload();
  await expect(app.getByText("Test vault unavailable")).toBeVisible();
  await button(app, "Open Journal").click();
  await expect(rows(app).last()).toContainText("An early start");
  await send(app, "A second thought");
  await app.reload();
  await button(app, "Open Journal").click();
  await expect(rows(app)).toHaveCount(2);
  await expect(rows(app).last()).toContainText("A second thought");
});

test("an iPhone waits for the native Journal and never opens a second data store", async ({
  app,
}) => {
  await app.evaluate(() => {
    Object.defineProperty(window, "damaiNative", {
      configurable: true,
      value: { platform: "ios" },
    });
  });
  await destination(app, "Journal").click();
  await expect(app.getByText(/Can’t reach Journal on this device/)).toBeVisible();
  await expect(input(app)).toHaveCount(0);
  await expect(editor(app)).toBeVisible();
  await app.evaluate(() => {
    const WK = window as Window & { webkit?: { messageHandlers?: Record<string, unknown> } };
    WK.webkit ??= {};
    WK.webkit.messageHandlers ??= {};
    WK.webkit.messageHandlers.damaiJournal = {
      postMessage: async ({ open }: { open: boolean }) => {
        if (open) document.body.dataset.nativeChat = "open";
      },
    };
  });
  await destination(app, "Journal").click();
  await expect(app.locator("body")).toHaveAttribute("data-native-chat", "open");
  await expect(input(app)).toHaveCount(0);
});

test("a private timeline keeps dates, captions, named Markdown, drafts and prior versions on reload", async ({
  app,
}) => {
  const before = await editor(app).innerText();
  await journal(app);
  await send(app, sample);
  await input(app).fill("Not sent yet");
  await create(
    app,
    "Field notes",
    "# Field notes\n\nThe first minute was quiet.\n\n## Recordings\n\nThree knocks under the jetty.",
  );
  await expect(rows(app)).toHaveCount(2);
  await expect(rows(app).last()).not.toContainText("##");
  await expect(rows(app).last()).not.toContainText("Three knocks");
  const date = await rows(app).first().locator("time").getAttribute("datetime");
  await track(app);
  await editing(app).fill("The night ferry.");
  await button(app, "Save edit").click();
  await expect(rows(app).first()).toContainText("The night ferry.");
  await expect(rows(app).first().locator("time")).toHaveAttribute("datetime", date!);
  await button(app, "Edited · Entry history").click();
  await button(app, "History").click();
  const history = app.getByRole("region", { name: "Entry history" });
  await expect(history).toContainText(sample);
  await expect(history).toContainText("The night ferry.");
  await button(app, "Close").click();
  await key(app, "Mod+f");
  const search = app.getByRole("textbox", { name: "Search journal entries" });
  await expect(app.getByRole("search")).toContainText("Recent entries");
  await search.fill("Field notes");
  const result = app.getByRole("search").getByRole("button").filter({ hasText: "Field notes" });
  await expect(result.locator("mark")).toHaveText("Field notes");
  expect((await result.innerText()).match(/Field notes/g)).toHaveLength(1);
  await search.fill("THREE KNOCKS");
  await expect(app.getByRole("search").locator("mark")).toHaveText("Three knocks");
  await expect(result).toContainText("Three knocks under the jetty.");
  await expect(result).not.toContainText("Recordings");
  await expect(result).not.toContainText("first minute");
  await app
    .getByRole("search")
    .getByText(/Three knocks/i)
    .first()
    .click();
  await expect(button(app, "Open Field notes")).toBeInViewport();
  await browse(app, "Documents");
  await expect(rows(app)).toHaveCount(1);
  await button(app, "Open Field notes").click();
  await expect(doc(app)).toContainText("Three knocks");
  await title(app).fill("Tide log");
  await button(app, "Back to Journal").click();
  await destination(app, "Notes").click();
  await expect(editor(app)).toHaveText(before, { useInnerText: true });
  await expect(input(app)).not.toBeVisible();
  await app.reload();
  await journal(app);
  await expect(input(app)).toHaveValue("Not sent yet");
  await button(app, "Open Tide log").click();
  await expect(title(app)).toHaveValue("Tide log");
  await button(app, "Back to Journal").click();
  await expect(rows(app)).toHaveCount(2);
  await expect(button(app, "Open Tide log")).toBeVisible();
  await button(app, "Open Tide log").click();
  await button(app, "Document history").click();
  await app
    .getByRole("region", { name: "Entry history" })
    .getByText("Field notes", { exact: true })
    .click();
  await expect(doc(app)).toHaveAttribute("contenteditable", "false");
  await expect(title(app)).toHaveValue("Field notes");
  await expect(doc(app)).toContainText("Three knocks");
});

test("a complete draft stays accessible without its original, retaining line endings on export and title edits", async ({
  app,
}) => {
  await journal(app);
  await create(app, "Channel", "Committed original.");
  const body = "\uFEFF# Cafe\u0301\r\n\r\nFirst 🌊\rSecond\n";
  await app.evaluate(async (text) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("damai.personal.journal.1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(["heads", "drafts", "files"], "readwrite");
      const rows = tx.objectStore("heads").getAll();
      rows.onsuccess = () => {
        const first = rows.result[0].event;
        const key = "document:" + first.message;
        tx.objectStore("drafts").put(
          {
            id: key,
            base: first.id,
            title: "From this device",
            text,
            updatedAt: Date.now(),
            token: crypto.randomUUID(),
          },
          key,
        );
        tx.objectStore("files").delete(first.body.file.digest);
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  }, body);
  const exportSource = async () => {
    const download = app.waitForEvent("download");
    await button(app, "Export Markdown").click();
    const stream = await (await download).createReadStream();
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(Buffer.from(chunk));
    expect(Buffer.concat(chunks).toString("utf8")).toBe(body);
  };
  await button(app, "Open Channel").click();
  await expect(app.getByText(/Original unavailable/)).toBeVisible();
  await expect(title(app)).toHaveValue("From this device");
  await expect(doc(app)).toContainText("Second");
  await exportSource();
  await title(app).fill("Recovered");
  await button(app, "Save").click();
  await button(app, "Open Recovered").click();
  await expect(app.getByText(/Original unavailable/)).not.toBeVisible();
  await exportSource();
  await title(app).fill("Title only");
  await button(app, "Back to Journal").click();
  await expect(button(app, "Open Title only")).toBeVisible();
  await app.reload();
  await journal(app);
  await button(app, "Open Title only").click();
  await exportSource();
});

test("Documents opens newest first and keeps an unsent thought separate from a writing draft", async ({
  app,
}) => {
  await journal(app);
  await create(app, "Monday", "First trip.");
  await input(app).fill("Catch the ferry");
  await browse(app, "Documents");
  await expect(input(app)).not.toBeVisible();
  await button(app, "New document").click();
  await title(app).fill("Tuesday");
  await doc(app).click();
  await app.keyboard.insertText("A quieter crossing.");
  await button(app, "Back to Journal").click();
  await button(app, "Open Tuesday").click();
  await expect(title(app)).toHaveValue("Tuesday");
  await expect(doc(app)).toContainText("A quieter crossing.");
  await button(app, "Back to Journal").click();
  await expect(rows(app)).toHaveCount(2);
  await expect(rows(app).first()).toContainText("Tuesday");
  await expect(rows(app).last()).toContainText("Monday");
  await expect(button(app, "Continue writing")).not.toBeVisible();
  await browse(app, "All entries");
  await expect(rows(app).last()).toContainText("Tuesday");
  await expect(input(app)).toHaveValue("Catch the ferry");
});

async function dailyDocuments(app: Page) {
  await journal(app);
  await create(app, "Notebook", "Same body, different days");
  // Reuse one verified source with different message dates to cross the
  // bounded window in both directions without 140 editor launches.
  await app.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("damai.personal.journal.1");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const tx = db.transaction(["heads", "events"], "readwrite");
      const heads = tx.objectStore("heads");
      const read = heads.getAll();
      read.onsuccess = () => {
        const source = read.result[0].event;
        for (let i = 1; i <= 140; i++) {
          const id = crypto.randomUUID();
          // The oldest document was written on leap day, just after midnight UTC.
          const at = Date.UTC(2024, 2, 1, 1) + (140 - i) * 86400000;
          const event = {
            ...source,
            id,
            message: id,
            createdAt: at,
            editedAt: at,
            offset: -300,
            body: { ...source.body, title: "Notebook " + i },
          };
          tx.objectStore("events").add(event);
          heads.add({ event, count: 1, tips: [id] }, id);
        }
      };
      await new Promise<void>((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error);
      });
    } finally {
      db.close();
    }
  });
  await browse(app, "Documents");
  await expect(rows(app)).toHaveCount(40);
}

test("date navigation follows the recorded day outside the loaded window and keeps the list clear", async ({
  app,
}) => {
  await dailyDocuments(app);
  const open = button(app, "Jump to date");
  await open.click();
  const cal = app.getByRole("region", { name: "Jump to date" });
  const date = (iso: string) => cal.locator('[data-day="' + iso + '"]');
  await cal.getByLabel("Year", { exact: true }).selectOption("2024");
  await cal.getByLabel("Month", { exact: true }).selectOption("1");
  const leap = date("2024-02-29");
  await expect(leap).toHaveAccessibleName(/1 entry$/);
  await expect(date("2024-02-28")).toHaveAccessibleName(/No entries$/);
  await leap.focus();
  await cal.evaluate((el) =>
    Promise.all(el.getAnimations().map((a) => a.finished.then(() => undefined))),
  );
  const bounds = await cal.boundingBox();
  await app.keyboard.press("ArrowRight");
  await expect(date("2024-03-01")).toBeFocused();
  await app.keyboard.press("PageDown");
  await expect(date("2024-04-01")).toBeFocused();
  await app.keyboard.press("Home");
  await expect(date("2024-04-01")).toBeFocused();
  await app.keyboard.press("PageUp");
  await app.keyboard.press("ArrowLeft");
  await expect(leap).toBeFocused();
  await expect(leap).toHaveAccessibleName(/1 entry$/);
  expect(await cal.boundingBox()).toEqual(bounds);
  await app.keyboard.press("Enter");
  await expect(cal).not.toBeVisible();
  const target = button(app, "Open Notebook 140");
  await expect(target).toBeInViewport({ ratio: 0.99 });
  await expect(button(app, "Latest entries")).toBeVisible();
  expect(
    await target.evaluate((el) => {
      const b = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2));
    }),
  ).toBe(true);
  await open.press("Enter");
  await expect(leap).toBeFocused();
  await app.keyboard.press("Escape");
  await expect(cal).not.toBeVisible();
  await expect(open).toBeFocused();
  await button(app, "Latest entries").click();
  await expect(button(app, "Open Notebook")).toBeInViewport();
});

test("the document index pages both ways without moving the visible entry", async ({ app }) => {
  await dailyDocuments(app);
  const list = app.locator("[data-stream]");
  await expect(button(app, "Open Notebook")).toBeInViewport();
  for (const n of [39, 79, 119]) {
    const anchor = button(app, "Open Notebook " + n);
    const before = await anchor.evaluate((el) => {
      el.scrollIntoView({ block: "end", behavior: "instant" });
      return el.getBoundingClientRect().top;
    });
    await expect(button(app, "Open Notebook " + (n + 1))).toBeAttached();
    expect(Math.abs((await anchor.boundingBox())!.y - before)).toBeLessThan(1);
    expect(await rows(app).count()).toBeLessThanOrEqual(120);
  }
  await expect(button(app, "Open Notebook 140")).toBeAttached();
  await list.evaluate((el) => {
    el.scrollTop = 0;
  });
  await expect(button(app, "Open Notebook")).toBeAttached();
  await button(app, "Latest entries").click();
  await expect(button(app, "Open Notebook")).toBeInViewport();
  await button(app, "Open Notebook").click();
  await expect(doc(app)).toContainText("Same body");
});

test("another window's newer draft and an independent revision both survive a send", async ({
  app,
  context,
}) => {
  await journal(app);
  await send(app, "One");
  const b = await context.newPage();
  await b.goto("/");
  await journal(b);
  await track(app);
  await track(b);
  await editing(app).fill("North");
  await editing(b).fill("South");
  await button(b, "Save edit").click();
  await expect(rows(app).first()).toContainText("South");
  await expect(editing(app)).toHaveValue("North");
  await key(app, "Escape");
  await expect(editing(app)).not.toBeVisible();
  const reopen = async () => {
    await rows(app).first().getByRole("button", { name: "Entry actions" }).click();
    await button(app, "Edit").click();
    await expect(app.getByRole("region", { name: "Resume your draft?" })).toContainText("North");
  };
  await reopen();
  await button(app, "Cancel").click();
  await expect(editing(app)).not.toBeVisible();
  await reopen();
  await button(app, "Resume draft").click();
  await expect(editing(app)).toHaveValue("North");
  await button(app, "Close and keep draft").click();
  await reopen();
  await button(app, "Resume draft").click();
  await button(app, "Save edit").click();
  await expect(rows(b).first()).toContainText("Concurrent edits");
  await rows(b).first().getByRole("button", { name: "Entry actions" }).click();
  await expect(button(b, "Copy text")).toBeVisible();
  await expect(button(b, "Reply")).toBeVisible();
  await button(b, "Review edits").click();
  const versions = b.getByRole("region", { name: "Entry history" });
  await expect(versions).toContainText("North");
  await expect(versions).toContainText("South");
  await versions.getByRole("button", { name: "Edit from here" }).first().click();
  await editing(b).fill("Both drafts");
  await key(b, "Escape");
  await rows(b).first().getByRole("button", { name: "Entry actions" }).click();
  await button(b, "History").click();
  await versions.getByRole("button", { name: "Edit from here" }).last().click();
  await button(b, "Resume draft").click();
  await expect(editing(b)).toHaveValue("Both drafts");
  await button(b, "Save edit").click();
  await expect(rows(app).first()).toContainText("Both drafts");
  await expect(rows(app).first()).not.toContainText("Concurrent edits");
  await button(app, "Edited · Entry history").click();
  await button(app, "History").click();
  for (const text of ["One", "North", "South", "Both drafts"])
    await expect(app.getByRole("region", { name: "Entry history" })).toContainText(text);
  await b.close();
});

test("choosing a newer document asks before replacing a local draft from another revision", async ({
  app,
  context,
}) => {
  await journal(app);
  await create(app, "Jetty", "The water rose.");
  const b = await context.newPage();
  await b.goto("/");
  await journal(b);
  await button(app, "Open Jetty").click();
  await button(b, "Open Jetty").click();
  await title(app).fill("My notes");
  await parkDocument(app);
  await expect(title(app)).not.toBeVisible();
  await title(b).fill("High water");
  await key(b, "Mod+Enter");
  await expect(button(app, "Open High water")).toBeVisible();
  const review = async () => {
    await button(app, "Open High water").click();
    await expect(app.getByRole("region", { name: "Resume your draft?" })).toContainText("My notes");
  };
  await review();
  await button(app, "Resume draft").click();
  await expect(title(app)).toHaveValue("My notes");
  await button(app, "Back to Journal").click();
  await review();
  await button(app, "Replace draft").click();
  await button(app, "Discard and replace").click();
  await expect(title(app)).toHaveValue("High water");
  await expect(doc(app)).toContainText("The water rose.");
  await button(app, "Back to Journal").click();
  await button(app, "Open High water").click();
  await expect(title(app)).toHaveValue("High water");
  await button(app, "Document history").click();
  const history = app.getByRole("region", { name: "Entry history" });
  await expect(history).toContainText("Jetty");
  await expect(history).toContainText("High water");
  await expect(history).not.toContainText("My notes");
  await b.close();
});

test("a draft that loses its write stays editable across Back, Escape, competing edits and a document send", async ({
  app,
  context,
}) => {
  await journal(app);
  await send(app, "One");
  await send(app, "Two");
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await track(app);
  await track(peer);
  await editing(peer).fill("Their unsent edit");
  await key(peer, "Escape");
  await expect(editing(peer)).not.toBeVisible();
  await editing(app).fill("My unsent edit");
  const local = app.locator("[data-composer]").filter({ has: editing(app) });
  await expect(local.getByRole("alert")).toContainText("another window");
  await key(app, "Escape");
  await expect(editing(app)).toHaveValue("My unsent edit");
  await app.evaluate(() =>
    window.dispatchEvent(new Event("damai:journal-back", { cancelable: true })),
  );
  await expect(editing(app)).toHaveValue("My unsent edit");
  await rows(app).last().getByRole("button", { name: "Entry actions" }).click();
  await button(app, "Edit").click();
  await expect(local.getByRole("alert")).toContainText("another window");
  await button(app, "New document").click();
  await title(app).fill("Third");
  await doc(app).click();
  await app.keyboard.insertText("An independent thought.");
  await button(app, "Back to Journal").click();
  await expect(editing(app)).toHaveValue("My unsent edit");
  await button(app, "Save edit").click();
  await expect(rows(app).first()).toContainText("My unsent edit");
  await rows(peer).first().getByRole("button", { name: "Entry actions" }).click();
  await button(peer, "Edit").click();
  await button(peer, "Resume draft").click();
  await expect(editing(peer)).toHaveValue("Their unsent edit");
  await peer.close();
});

test("new document leaves a saved editor and keeps conflicting text on screen", async ({
  app,
  context,
}) => {
  await journal(app);
  await attach(app, "Document");
  await title(app).fill("First");
  await doc(app).click();
  await app.keyboard.insertText("The first flight out.");
  await app.keyboard.press("Control+s");
  await expect(button(app, "Document history")).toBeVisible();
  await button(app, "New document").click();
  await expect(title(app)).toHaveValue("");
  await expect(doc(app)).not.toContainText("first flight");
  await button(app, "Back to Journal").click();
  const other = await context.newPage();
  await other.goto("/");
  await journal(other);
  for (const p of [app, other]) {
    await button(p, "Open First").click();
    await expect(doc(p)).toContainText("first flight");
  }
  await title(app).fill("First window");
  await parkDocument(app);
  await expect(title(app)).not.toBeVisible();
  await title(other).fill("Second window");
  await button(other, "New document").click();
  await expect(other.getByRole("alert").filter({ hasText: "another window" })).toBeVisible();
  await expect(title(other)).toHaveValue("Second window");
  await button(other, "Save").click();
  await expect(button(app, "Open Second window")).toBeVisible();
  await other.close();
});

for (const titleEdit of [true, false])
  test(`changing the selected starting version while History is open resolves with ${titleEdit ? "edits" : "the original text"}`, async ({
    app,
    context,
  }) => {
    await journal(app);
    await create(app, "Tides", "A morning walk.");
    const other = await context.newPage();
    await other.goto("/");
    await journal(other);
    for (const page of [app, other]) {
      await button(page, "Open Tides").click();
      await expect(doc(page)).toContainText("A morning walk.");
    }
    await title(other).fill("North");
    await button(other, "Back to Journal").click();
    await expect(button(other, "Open North")).toBeVisible();
    await title(app).fill("South");
    await button(app, "Back to Journal").click();
    await expect(rows(app).first()).toContainText("Concurrent edits");
    const actions = rows(app).first().getByRole("button", { name: "Entry actions" });
    const versions = app.getByRole("region", { name: "Entry history" });
    const from = async (text: string) => {
      const item = versions.getByText(text, { exact: true }).locator("../../..");
      await item.getByRole("button", { name: "Edit from here" }).click();
    };
    await actions.click();
    await expect(button(app, "Export Markdown")).toBeVisible();
    await button(app, "Review edits").click();
    await from("North");
    await expect(title(app)).toHaveValue("North");
    await title(app).fill("Combined draft");
    await button(app, "Back to Journal").click();
    await actions.click();
    await expect(button(app, "Export Markdown")).toBeVisible();
    await button(app, "Review edits").click();
    await from("South");
    await button(app, "Resume draft").click();
    await expect(title(app)).toHaveValue("Combined draft");
    await button(app, "Document history").click();
    await from("South");
    await button(app, "Replace draft").click();
    await button(app, "Discard and replace").click();
    await expect(title(app)).toHaveValue("South", { timeout: 2300 });
    const kept = titleEdit ? "Decided" : "South";
    if (titleEdit) await title(app).fill(kept);
    await button(app, "Save").click();
    await expect(button(other, "Open " + kept)).toBeVisible();
    await expect(rows(app).first()).not.toContainText("Concurrent edits");
    await button(app, "Open " + kept).click();
    await expect(title(app)).toHaveValue(kept);
    await other.close();
  });

test("Vim document writes stay in Journal, including a second write after :w", async ({ app }) => {
  const before = await editor(app).innerText();
  await run(app, "Turn Vim on");
  await journal(app);
  await attach(app, "Document");
  await title(app).fill("Private");
  await doc(app).click();
  await key(app, "i");
  await app.keyboard.insertText("First draft");
  await key(app, "Escape");
  await app.keyboard.type(":w");
  await key(app, "Enter");
  await expect(button(app, "Document history")).toBeVisible();
  await expect(doc(app)).toBeVisible();
  await key(app, "A");
  await app.keyboard.insertText(" revised");
  await key(app, "Escape");
  await app.keyboard.type(":wq");
  await key(app, "Enter");
  await expect(button(app, "Open Private")).toContainText("First draft revised");
  await button(app, "Open Private").click();
  await doc(app).click();
  await key(app, "Escape");
  await app.keyboard.type(":q");
  await key(app, "Enter");
  await expect(doc(app)).not.toBeVisible();
  await destination(app, "Notes").click();
  expect(await editor(app).innerText()).toBe(before);
});

test("photo originals, dimensions, caption edit and temporary media URLs survive an offline restart", async ({
  app,
  browserName,
}) => {
  await journal(app);
  const png = await stageJetty(app);
  await input(app).fill("Day one");
  // A draft has no timeline row or sync object until explicitly sent.
  await expect
    .poll(() =>
      app.evaluate(async () => {
        const req = indexedDB.open("damai.personal.journal.1");
        return new Promise((yes, no) => {
          req.onsuccess = () => {
            const db = req.result;
            const tx = db.transaction(["drafts", "files", "heads", "outbox"]);
            const draft = tx.objectStore("drafts").get("message:new"),
              keys = tx.objectStore("files").getAllKeys(),
              entries = tx.objectStore("heads").count(),
              pending = tx.objectStore("outbox").count();
            tx.oncomplete = () => {
              db.close();
              yes([
                draft.result?.text,
                keys.result.filter((k) => String(k).startsWith("draft:")).length,
                entries.result,
                pending.result,
              ]);
            };
            tx.onabort = () => no(tx.error);
          };
          req.onerror = () => no(req.error);
        });
      }),
    )
    .toEqual(["Day one", 2, 0, 0]);
  await app.reload();
  await journal(app);
  await expect(input(app)).toHaveValue("Day one");
  await expect(button(app, "Remove photo")).toBeVisible();
  await button(app, "Send message").click();
  await expect(button(app, "View Jetty.png")).toBeEnabled();
  await button(app, "View Jetty.png").click();
  await expect(app.getByRole("dialog", { name: "Jetty.png" })).toBeVisible();
  await button(app, "Close image").click();
  await expect(app.getByRole("dialog")).toHaveCount(0);
  await track(app, "Edit caption");
  await editing(app).fill("Day two");
  await button(app, "Save edit").click();
  await expect(rows(app)).toContainText("Day two");
  const image = button(app, "View Jetty.png").locator("img");
  await expect(image).toBeVisible();
  const url = await image.getAttribute("src");
  expect(url).toMatch(/^blob:/);
  await destination(app, "Notes").click();
  await expect
    .poll(() =>
      app.evaluate(async (src) => {
        try {
          await fetch(src!);
          return true;
        } catch {
          return false;
        }
      }, url),
    )
    .toBe(false);
  if (browserName === "chromium") {
    await app.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    await app.context().setOffline(true);
  }
  try {
    await app.reload();
    await journal(app);
    const box = button(app, "View Jetty.png");
    await expect(box).toBeEnabled();
    const original = await app.evaluate(async () => {
      const req = indexedDB.open("damai.personal.journal.1");
      const db = await new Promise<IDBDatabase>((yes, no) => {
        req.onsuccess = () => yes(req.result);
        req.onerror = () => no(req.error);
      });
      try {
        const tx = db.transaction(["heads", "files"]);
        const read = <T>(request: IDBRequest<T>) =>
          new Promise<T>((yes, no) => {
            request.onsuccess = () => yes(request.result);
            request.onerror = () => no(request.error);
          });
        const [head] = await read(tx.objectStore("heads").getAll());
        const photo = head.event.body.photos[0],
          raw = await read(tx.objectStore("files").get(photo.file.digest));
        const keys = await read(tx.objectStore("files").getAllKeys());
        const bytes = new Uint8Array(raw instanceof Blob ? await raw.arrayBuffer() : raw);
        return {
          width: photo.width,
          height: photo.height,
          size: bytes.byteLength,
          short: photo.preview.size,
          staged: keys.filter((k) => String(k).startsWith("draft:")).length,
          edits: head.count,
        };
      } finally {
        db.close();
      }
    });
    expect(original).toMatchObject({
      width: 1080,
      height: 720,
      size: Buffer.from(png, "base64").length,
      staged: 0,
      edits: 2,
    });
    await expect(rows(app)).toContainText("Day two");
    await track(app, "Edit caption");
    await editing(app).fill("");
    await button(app, "Save edit").click();
    await expect(rows(app)).not.toContainText("Day two");
    const stamp = await button(app, "Edited · Entry history").boundingBox();
    const a = await box.boundingBox();
    expect(stamp!.y).toBeGreaterThan(a!.y + 2);
    expect(stamp!.y + stamp!.height).toBeLessThan(a!.y + a!.height - 2);
    expect(stamp!.x + stamp!.width).toBeLessThan(a!.x + a!.width - 2);
    expect(a!.width / a!.height).toBeCloseTo(1.5, 1);
  } finally {
    await app.context().setOffline(false);
  }
});

test("place and web links route through the native opener only on a tap", async ({ app }) => {
  await journal(app);
  await app.evaluate(() => {
    Object.defineProperty(navigator, "geolocation", {
      value: {
        watchPosition(done: (v: unknown) => void) {
          queueMicrotask(() =>
            done({ coords: { latitude: 1.251, longitude: 103.8, accuracy: 17 } }),
          );
          return 1;
        },
        clearWatch() {},
      },
    });
  });
  await attach(app, "Location");
  await expect(button(app, "Remove attachment")).toBeVisible();
  await send(app, "Tide table");
  await send(app, "https://example.org/forecast");
  await app.evaluate(() => {
    Object.defineProperty(window, "damaiNative", {
      value: {
        platform: "ios",
        openWeb: async (url: string) => {
          const o = document.createElement("output");
          o.className = "web-link";
          o.textContent = url;
          document.body.append(o);
          return !url.includes("example.org");
        },
      },
    });
  });
  const links = app.locator("output.web-link");
  await expect(links).toHaveCount(0);
  await app.getByRole("link", { name: "Open in Apple Maps" }).click();
  await expect(links.first()).toContainText("https://maps.apple.com/?ll=1.251%2C103.8");
  await app.getByRole("link", { name: "https://example.org/forecast" }).click();
  await expect(links).toHaveCount(2);
  await expect(app.getByText("Unable to open this link.")).toBeVisible();
});

test.describe("touch Journal", () => {
  test.use({ viewport: { width: 375, height: 790 }, hasTouch: true, isMobile: true });
  test("a focused composer never moves an attachment tap, Back preserves drafts and the search pull fires only on release", async ({
    app,
  }) => {
    await journal(app);
    await input(app).fill("A quiet day");
    const add = button(app, "Add to Journal");
    const area = await add.boundingBox();
    await add.tap();
    await expect(button(app, "Document")).toBeVisible();
    expect((await add.boundingBox())?.y).toBe(area?.y);
    await button(app, "Add to Journal").tap();
    await expect(button(app, "Document")).not.toBeVisible();
    await button(app, "Send message").tap();
    await expect(rows(app)).toHaveCount(1);
    await expect(button(app, "Search Journal")).toHaveCount(0);
    const header = app.locator("[data-journal] header");
    const pull = (phase: string, y = 0) =>
      header.evaluate(
        (node, { phase, y }) => {
          const ev = new Event(phase, { bubbles: true, cancelable: true });
          Object.defineProperty(ev, "touches", {
            value: phase === "touchend" ? [] : [{ clientX: 18, clientY: y }],
          });
          node.dispatchEvent(ev);
        },
        { phase, y },
      );
    await pull("touchstart", 16);
    await pull("touchmove", 98);
    await pull("touchmove", 32);
    await pull("touchend");
    await expect(app.getByRole("search")).toHaveCount(0);
    await pull("touchstart", 16);
    await pull("touchmove", 100);
    await expect(app.getByRole("search")).toHaveCount(0);
    await pull("touchend");
    await expect(app.getByRole("textbox", { name: "Search journal entries" })).toBeFocused();
    await button(app, "Close search").tap();
    await expect(input(app)).toBeEditable();
    await input(app).fill("Still here");
    await app.evaluate(() => window.dispatchEvent(new Event("damai:back", { cancelable: true })));
    await expect(input(app)).toHaveValue("Still here");
    await destination(app, "Notes").tap();
    await expect(editor(app)).toBeVisible();
    await journal(app);
    await expect(input(app)).toHaveValue("Still here");
  });
});

test("saving a document after undoing changes retires the auto-saved draft", async ({ app }) => {
  await journal(app);
  await create(app, "Breakwater", "Watching the water.");
  await button(app, "Open Breakwater").click();
  const drafts = () =>
    app.evaluate(
      () =>
        new Promise<string[]>((resolve, reject) => {
          const req = indexedDB.open("damai.personal.journal.1");
          req.onerror = () => reject(req.error);
          req.onsuccess = () => {
            const db = req.result;
            const q = db.transaction("drafts").objectStore("drafts").getAll();
            q.onsuccess = () => resolve(q.result.map((x) => x.title));
            q.onerror = () => reject(q.error);
            db.close();
          };
        }),
    );
  await title(app).fill("Changes");
  await expect.poll(drafts).toEqual(["Changes"]);
  await title(app).fill("Breakwater");
  await key(app, "Mod+s");
  await expect(button(app, "Save")).not.toBeVisible();
  await expect.poll(drafts).toEqual([]);
  await button(app, "Back to Journal").click();
  await button(app, "Open Breakwater").click();
  await expect(title(app)).toHaveValue("Breakwater");
  await expect(button(app, "Save")).not.toBeVisible();
});

for (const damage of ["missing", "corrupt", "preview-only"] as const) {
  test(`a ${damage} private photo keeps the caption and the rest of its unsent album`, async ({
    app,
  }) => {
    await app.setViewportSize({ width: 375, height: 744 });
    await journal(app);
    const colors = await app.evaluate(() =>
      ["#217f70", "#82afd7"].map((color) => {
        const canvas = document.createElement("canvas");
        canvas.width = 84;
        canvas.height = 48;
        const ctx = canvas.getContext("2d")!;
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, 84, 48);
        return canvas.toDataURL().split(",")[1];
      }),
    );
    const files = ["First.png", "Second.png", "Third.png"].map((name, i) => ({
      name,
      mimeType: "image/png",
      buffer: Buffer.from(colors[i % 2], "base64"),
    }));
    const [chooser] = await Promise.all([app.waitForEvent("filechooser"), attach(app, "Photos")]);
    await chooser.setFiles(files);
    await expect(button(app, "Remove photo")).toHaveCount(3);
    await input(app).fill("On the last ferry");
    const snapshot = (breakFile?: typeof damage) =>
      app.evaluate(async (problem) => {
        const store = await new Promise<IDBDatabase>((resolve, reject) => {
          const req = indexedDB.open("damai.personal.journal.1");
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => reject(req.error);
        });
        try {
          const tx = store.transaction(
            ["drafts", "files", "missing", "outbox", "heads"],
            problem ? "readwrite" : "readonly",
          );
          const draft = tx.objectStore("drafts").get("message:new"),
            files = tx.objectStore("files");
          const needs = tx.objectStore("missing").count(),
            pending = tx.objectStore("outbox").count(),
            heads = tx.objectStore("heads").count();
          draft.onsuccess = () => {
            const entry = draft.result?.attachment?.photos?.[1];
            if (!problem || !entry || draft.result.text !== "On the last ferry") return;
            const key = "draft:message:new:";
            if (problem !== "corrupt") {
              if (problem === "missing") files.delete(key + entry.file.digest);
              files.delete(key + entry.preview.digest);
            } else {
              files.put(new ArrayBuffer(entry.file.size), key + entry.file.digest);
            }
          };
          await new Promise<void>((resolve, reject) => {
            tx.oncomplete = () => resolve();
            tx.onabort = () => reject(tx.error);
          });
          return [draft.result?.text, needs.result, pending.result, heads.result];
        } finally {
          store.close();
        }
      }, breakFile);
    await expect.poll(() => snapshot(damage)).toEqual(["On the last ferry", 0, 0, 0]);
    await app.reload();
    await journal(app);
    if (damage === "corrupt") await button(app, "Send message").click();
    await expect(
      app.getByText(damage === "preview-only" ? "Preview unavailable" : "File unavailable", {
        exact: true,
      }),
    ).toBeVisible();
    await expect(app.getByText("Second.png", { exact: true })).toBeVisible();
    await expect(button(app, "Send message")).toHaveCount(0);
    await input(app).fill("Last ferry to the island");
    await expect.poll(() => snapshot()).toEqual(["Last ferry to the island", 0, 0, 0]);
    if (damage === "preview-only") {
      const [download] = await Promise.all([
        app.waitForEvent("download", { timeout: 4800 }),
        button(app, "Save original photo").click(),
      ]);
      expect(download.suggestedFilename()).toBe("Second.png");
      const source = await download.createReadStream();
      const buffer: Buffer[] = [];
      for await (const chunk of source) buffer.push(Buffer.from(chunk));
      expect(Buffer.concat(buffer)).toEqual(files[1].buffer);
      await button(app, "Rebuild photo preview").click();
    } else {
      await button(app, "Retry attachment").click();
      await expect(app.getByText(/Still unavailable/)).toBeVisible();
    }
    if (damage === "missing") {
      await app.reload();
      await journal(app);
      await expect(input(app)).toHaveValue("Last ferry to the island");
      const pick = async (index: number) => {
        const [choice] = await Promise.all([
          app.waitForEvent("filechooser", { timeout: 5000 }),
          button(app, "Choose original…").click(),
        ]);
        await choice.setFiles(files[index]);
      };
      await pick(0);
      await expect(app.getByText(/same original file/)).toBeVisible();
      await expect(button(app, "Send message")).toHaveCount(0);
      await pick(1);
    } else if (damage === "corrupt") await button(app, "Remove unavailable photo").click();
    await expect(button(app, "Remove photo")).toHaveCount(damage === "corrupt" ? 2 : 3);
    expect(await snapshot()).toEqual(["Last ferry to the island", 0, 0, 0]);
    await app.reload();
    await journal(app);
    await expect(input(app)).toHaveValue("Last ferry to the island");
    await button(app, "Send message").click();
    await expect(rows(app)).toHaveCount(1);
    await expect(rows(app).first()).toContainText("Last ferry to the island");
    await expect(button(app, "View First.png")).toBeEnabled();
    await expect(button(app, "View Third.png")).toBeEnabled();
    await expect(button(app, "View Second.png")).toHaveCount(damage === "corrupt" ? 0 : 1);
  });
}

for (const kind of ["message", "document"] as const) {
  test(`finishing a delayed album send leaves a newer ${kind} editing session alone`, async ({
    app,
    context,
  }) => {
    await journal(app);
    await send(app, "Crossing");
    await stageJetty(app);
    await input(app).fill("Day one");
    await expect
      .poll(() =>
        app.evaluate(
          () =>
            new Promise((resolve, reject) => {
              const req = indexedDB.open("damai.personal.journal.1");
              req.onsuccess = () => {
                const db = req.result;
                const q = db.transaction("drafts").objectStore("drafts").get("message:new");
                q.onsuccess = () => {
                  resolve(q.result?.text);
                  db.close();
                };
                q.onerror = () => reject(q.error);
              };
            }),
        ),
      )
      .toBe("Day one");
    await app.reload();
    await journal(app);
    await expect(button(app, "Remove photo")).toBeVisible();
    const peer = await context.newPage();
    await peer.goto("/");
    await journal(peer);
    await app.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle);
      crypto.subtle.digest = async (...args) => {
        crypto.subtle.digest = digest;
        document.body.dataset.sending = "blocked";
        await new Promise<void>((resolve) =>
          window.addEventListener("release-photo", () => resolve(), { once: true }),
        );
        return digest(...args);
      };
    });
    await button(app, "Send message").click();
    await expect(app.locator("body")).toHaveAttribute("data-sending", "blocked");
    const field = kind === "message" ? editing : title;
    for (const page of [app, peer]) {
      if (kind === "message") await track(page);
      else await button(page, "New document").click();
      await expect(field(page)).toBeEditable();
    }
    await field(peer).fill("Their draft");
    if (kind === "message") await key(peer, "Escape");
    else await parkDocument(peer);
    await expect(field(peer)).not.toBeVisible();
    await field(app).fill("Still writing");
    await expect(app.getByText(/another window/).first()).toBeVisible();
    await app.evaluate(() => window.dispatchEvent(new Event("release-photo")));
    await expect(button(peer, "View Jetty.png")).toBeVisible();
    await expect(
      app.locator("[data-composer] textarea[aria-label='Journal message']"),
    ).not.toHaveAttribute("readonly", "");
    await expect(field(app)).toHaveValue("Still writing", { timeout: 1850 });
    await expect(field(app)).toBeFocused();
    await peer.close();
  });
}

async function holdRead(app: Page, store: "heads" | "drafts", id: string, skip = 0) {
  await app.evaluate(
    ({ store, id, skip }) => {
      const get = IDBObjectStore.prototype.get;
      IDBObjectStore.prototype.get = function (key) {
        const req = get.call(this, key);
        if (this.name === store && key === id && skip-- === 0) {
          IDBObjectStore.prototype.get = get;
          const listen = req.addEventListener.bind(req);
          req.addEventListener = (
            type: string,
            listener: EventListenerOrEventListenerObject | null,
            options?: boolean | AddEventListenerOptions,
          ) => {
            if (!listener) return;
            if (type !== "success") return listen(type, listener, options);
            listen(
              type,
              (event) => {
                document.body.dataset.lookup = "held";
                window.addEventListener(
                  "finish-lookup",
                  () => {
                    if (typeof listener === "function") listener.call(req, event);
                    else listener.handleEvent(event);
                  },
                  { once: true },
                );
              },
              options,
            );
          };
        }
        return req;
      };
    },
    { store, id, skip },
  );
}
async function releaseRead(app: Page) {
  await app.evaluate(async () => {
    window.dispatchEvent(new Event("finish-lookup"));
    await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
  });
}

test("a delayed day jump never replaces the next filter", async ({ app }) => {
  await journal(app);
  await send(app, "The tide is turning");
  const id = await rows(app).first().getAttribute("data-message");
  await button(app, "Jump to date").click();
  const grid = app.getByRole("region", { name: "Jump to date" });
  const date = grid.locator("button[data-day]:has(span)").first();
  await expect(date).toBeVisible();
  // Choose the day, then hold its fresh anchor during the bounded read around it.
  await holdRead(app, "heads", id!, 1);
  await date.click();
  await expect(app.locator("body")).toHaveAttribute("data-lookup", "held");
  await browse(app, "Photos");
  await releaseRead(app);
  await expect(app.getByText("No photos yet")).toBeVisible({ timeout: 1600 });
  await expect(rows(app)).toHaveCount(0);
});

test("a pending document read keeps the recorder and location picker inactive", async ({ app }) => {
  await journal(app);
  await create(app, "Landing", "A misty morning.");
  const id = await rows(app).first().getAttribute("data-message");
  await holdRead(app, "drafts", "document:" + id);
  await button(app, "Open Landing").click();
  await expect(app.locator("body")).toHaveAttribute("data-lookup", "held");
  await expect(button(app, "Record voice message")).toBeDisabled();
  await expect(button(app, "Add to Journal")).toBeDisabled();
  await releaseRead(app);
  await expect(doc(app)).toBeEditable();
  await button(app, "Back to Journal").click();
  await expect(button(app, "Record voice message")).toBeEnabled();
  await expect(button(app, "Add to Journal")).toBeEnabled();
});

test("opening a new document cancels a pending lookup without replacing unsaved work", async ({
  app,
  context,
}) => {
  await journal(app);
  await create(app, "Landing", "The tide is turning.");
  await browse(app, "Documents");
  const id = await rows(app).first().getAttribute("data-message");
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await holdRead(app, "drafts", "document:" + id);
  await button(app, "Open Landing").click();
  await expect(app.locator("body")).toHaveAttribute("data-lookup", "held");
  for (const page of [app, peer]) {
    await button(page, "New document").click();
    await expect(doc(page)).toBeEditable();
  }
  await title(peer).fill("Another window");
  await parkDocument(peer);
  await expect(doc(peer)).not.toBeVisible();
  await title(app).fill("Keep this title");
  await expect(app.getByText(/another window/).first()).toBeVisible();
  await releaseRead(app);
  await expect(title(app)).toHaveValue("Keep this title", { timeout: 1500 });
  await browse(app, "Photos");
  await expect(title(app)).toHaveValue("Keep this title", { timeout: 1500 });
  await peer.close();
});

test("journal navigation saves a document before browsing or searching", async ({ app }) => {
  await journal(app);
  await button(app, "New document").click();
  await expect(doc(app)).toBeEditable();
  await title(app).fill("Morning");
  await doc(app).click();
  await app.keyboard.insertText("The numbered steps");
  await browse(app, "Photos");
  await expect(doc(app)).not.toBeVisible({ timeout: 1800 });
  await expect(app.getByText("No photos yet")).toBeVisible();
  await browse(app, "Documents");
  await button(app, "Open Morning").click();
  await expect(title(app)).toHaveValue("Morning");
  await expect(doc(app)).toContainText("The numbered steps");
  await button(app, "Search Journal").click();
  await expect(app.getByRole("search")).toBeVisible({ timeout: 1600 });
  await expect(doc(app)).not.toBeVisible();
});

test("finishing an entry lookup rechecks the draft that would be replaced", async ({
  app,
  context,
}) => {
  await journal(app);
  await send(app, "Earlier");
  await send(app, "Later");
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  await track(app);
  await track(peer);
  const id = await rows(app).last().getAttribute("data-message");
  await holdRead(app, "drafts", "message:" + id);
  await rows(app).last().getByRole("button", { name: "Entry actions" }).click();
  await button(app, "Edit").click();
  await expect(app.locator("body")).toHaveAttribute("data-lookup", "held");
  await editing(peer).fill("Peer still editing");
  await key(peer, "Escape");
  await expect(editing(peer)).not.toBeVisible();
  await editing(app).fill("Unpersisted keystroke");
  await expect(app.getByRole("alert").first()).toContainText("another window");
  await releaseRead(app);
  await expect(editing(app)).toHaveValue("Unpersisted keystroke", { timeout: 1400 });
  await button(app, "Save edit").click();
  await expect(rows(app).first()).toContainText("Unpersisted keystroke", { timeout: 1900 });
  await peer.close();
});

test("a stale private album offers to copy its caption without replacing the new owner", async ({
  app,
  context,
}) => {
  await journal(app);
  await stageJetty(app);
  await expect
    .poll(() =>
      app.evaluate(
        async () =>
          new Promise<boolean>((resolve, reject) => {
            const r = indexedDB.open("damai.personal.journal.1");
            r.onsuccess = () => {
              const db = r.result,
                t = db.transaction(["drafts", "files"], "readwrite"),
                get = t.objectStore("drafts").get("message:new");
              get.onsuccess = () => {
                const file = get.result?.attachment?.photos?.[0]?.file;
                if (file) t.objectStore("files").delete("draft:message:new:" + file.digest);
              };
              t.oncomplete = () => {
                db.close();
                resolve(!!get.result?.attachment);
              };
              t.onabort = () => reject(t.error);
            };
          }),
      ),
    )
    .toBe(true);
  await app.reload();
  await journal(app);
  const peer = await context.newPage();
  await peer.goto("/");
  await journal(peer);
  for (const p of [app, peer]) await expect(button(p, "Remove unavailable photo")).toBeVisible();
  await input(peer).fill("Their caption");
  await button(peer, "Remove unavailable photo").click();
  await expect(button(peer, "Send message")).toBeVisible();
  await input(app).fill("My caption");
  await expect(button(app, "Copy caption and open latest")).toBeVisible();
  await app.evaluate(() =>
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: async (text: string) => {
          if (!document.body.dataset.allow) throw new Error("Access denied");
          document.body.dataset.copied = text;
        },
      },
    }),
  );
  await button(app, "Copy caption and open latest").click();
  await expect(app.getByText(/Copy the caption manually/)).toBeVisible();
  await expect(input(app)).toHaveValue("My caption");
  await app.evaluate(() => {
    document.body.dataset.allow = "true";
  });
  await button(app, "Copy caption and open latest").click();
  await expect(input(app)).toHaveValue("Their caption");
  await expect(app.locator("body")).toHaveAttribute("data-copied", "My caption");
  await expect(rows(app)).toHaveCount(0);
  await peer.reload();
  await journal(peer);
  await expect(input(peer)).toHaveValue("Their caption");
  await peer.close();
});

test("new documents need content, never Send, and keep the editor focused across autosave", async ({
  app,
}) => {
  await journal(app);
  await button(app, "New document").click();
  await expect(title(app)).toBeFocused();
  await expect(button(app, "Send")).toHaveCount(0);
  await title(app).fill("  ");
  await button(app, "Back to Journal").click();
  await expect(input(app)).toBeEditable();
  await expect(rows(app)).toHaveCount(0);
  await button(app, "New document").click();
  await title(app).press("Enter");
  await app.keyboard.insertText("One");
  await expect(button(app, "Document history")).toBeVisible();
  await expect(doc(app)).toBeFocused();
  await app.keyboard.insertText(" two");
  await button(app, "Back to Journal").click();
  await expect(rows(app)).toHaveCount(1);
  await expect(button(app, "Open Untitled")).toContainText("One two");
  await button(app, "New document").click();
  await title(app).fill("Just a title");
  await button(app, "Back to Journal").click();
  await expect(rows(app)).toHaveCount(2);
  await app.reload();
  await journal(app);
  await button(app, "Open Just a title").click();
  await expect(doc(app).locator(".cm-placeholder")).toBeVisible();
  await button(app, "Back to Journal").click();
  await button(app, "Open Untitled").click();
  await expect(doc(app)).toHaveText("One two");
});

test("a second edit during a new document checkpoint keeps the latest text and only one root", async ({
  app,
}) => {
  await journal(app);
  await button(app, "New document").click();
  await title(app).fill("Listening");
  await title(app).press("Enter");
  const gate = await app.evaluateHandle(() => {
    const digest = crypto.subtle.digest.bind(crypto.subtle);
    let resume: (() => void) | undefined;
    crypto.subtle.digest = async (...args) => {
      crypto.subtle.digest = digest;
      await new Promise<void>((r) => {
        resume = r;
      });
      return digest(...args);
    };
    return { held: () => !!resume, release: () => resume!() };
  });
  await app.keyboard.insertText("First");
  await expect.poll(() => gate.evaluate((g) => g.held())).toBe(true);
  await expect(doc(app)).toBeFocused();
  await app.keyboard.insertText(" and second");
  await button(app, "Back to Journal").click();
  await gate.evaluate((g) => g.release());
  await expect(button(app, "Open Listening")).toContainText("First and second");
  await expect(rows(app)).toHaveCount(1);
  await button(app, "New document").click();
  await expect(title(app)).toHaveValue("");
});

test("expanding a mobile composer cannot publish its private document draft", async ({ app }) => {
  await journal(app);
  await button(app, "New document").click();
  await app.setViewportSize({ width: 390, height: 800 });
  await expect(button(app, "Send")).toBeVisible();
  await title(app).fill("Still private");
  await doc(app).click();
  await app.keyboard.insertText("Not finished");
  await app.setViewportSize({ width: 1190, height: 800 });
  await expect(button(app, "Save")).toBeVisible();
  await button(app, "Back to Journal").click();
  await expect(input(app)).toBeEditable();
  await expect(rows(app)).toHaveCount(0);
  await button(app, "New document").click();
  await expect(doc(app)).toHaveText("Not finished");
  await button(app, "Save").click();
  await expect(button(app, "Open Still private")).toBeVisible();
});

test("leaving Files or changing folders cancels a pending document lookup", async ({ app }) => {
  await journal(app);
  await create(app, "Landing", "A misty morning.");
  const id = await rows(app).first().getAttribute("data-message");
  await browse(app, "Files");
  for (const action of ["Daily", "Close files"]) {
    await app.evaluate(() => delete document.body.dataset.lookup);
    await holdRead(app, "drafts", "document:" + id);
    await button(app, "Open Landing").click();
    await expect(app.locator("body")).toHaveAttribute("data-lookup", "held");
    await button(app, action).click();
    await releaseRead(app);
    await expect(doc(app)).toHaveCount(0);
    if (action === "Daily") {
      await expect(button(app, "Daily")).toHaveAttribute("aria-pressed", "true");
      await button(app, "Documents").click();
    } else await expect(input(app)).toBeEditable();
  }
});
