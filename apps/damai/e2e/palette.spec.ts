import { expect } from "@playwright/test";
import { addNote, editor, field, focus, key, open, panes, test } from "./steps";

test("switching modes preserves the query, keyboard target and footer position", async ({
  app,
}) => {
  await app.emulateMedia({ reducedMotion: "reduce" });
  await key(app, "Mod+p");
  const palette = app.getByRole("dialog");
  const input = field(app);
  const selected = app.getByRole("option", { selected: true });
  const footer = palette.locator("footer");
  const y = () => footer.evaluate((node) => node.getBoundingClientRect().top);
  await expect(selected).toContainText("The shape of silence");
  const initial = await y();
  await input.fill("field");
  await expect(selected.locator("mark").first()).toHaveText("Field");
  for (const name of ["Search", "Commands", "Quick open"]) {
    await key(app, "Tab");
    await expect(palette.getByRole("button", { name, exact: true })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(input).toBeFocused();
    await expect(input).toHaveValue("field");
    await expect.poll(y).toBe(initial);
  }
  await expect(selected).toContainText("Field recordings");
  await key(app, "Mod+Enter");
  await expect(panes(app)).toHaveCount(2);
  await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
});

test("narrow text search keeps the hit visible and seeks to the original Unicode span", async ({
  app,
}) => {
  await addNote(
    app,
    "Orchard",
    [
      "# Orchard",
      "",
      "- [ ] " + "pear trees ".repeat(7) + "🍐 in a bowl of crème brûlée",
      "",
      "## Later heading",
    ].join("\n"),
  );
  await app.setViewportSize({ width: 320, height: 568 });
  await key(app, "Mod+Shift+f");
  await field(app).fill("creme");
  const result = app.getByRole("option", { selected: true });
  await expect(result).toContainText("bowl of crème brûlée");
  await expect(result).not.toContainText("Later heading");
  await expect(result).toContainText("L3");
  const hit = result.locator("mark");
  await expect(hit).toHaveText("crème");
  await expect(hit).toBeInViewport({ ratio: 1 });
  await key(app, "Enter");
  await expect(editor(app).locator(".dm-pulse")).toHaveText("crème");
});

test("filtering headings reads one current draft and retires obsolete choices", async ({ app }) => {
  await addNote(app, "Shoals", "# Shoals\n\n## Water\n\n## Wind");
  await key(app, "Mod+Alt+o");
  await expect(app.getByRole("option", { name: /Water/ })).toBeVisible();
  await key(app, "Escape");
  const held = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let save: (() => void) | undefined;
    let parse: (() => void) | undefined;
    let reads = 0;
    Worker.prototype.postMessage = function (message, ...args) {
      if (message.base && message.text?.startsWith("## Drift")) {
        save = () => post.call(this, message);
      } else if (message.type === "draftHeadings" && ++reads === 1) {
        parse = () => post.call(this, message);
      } else Reflect.apply(post, this, [message, ...args]);
    };
    return {
      saving: () => !!save,
      parsing: () => !!parse,
      verify: () => parse!(),
      resume: () => {
        Worker.prototype.postMessage = post;
        save!();
        return reads;
      },
    };
  });
  await editor(app).focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("## Drift\n\n");
  await expect.poll(() => held.evaluate((job) => job.saving())).toBe(true);
  await key(app, "Mod+Alt+o");
  await expect.poll(() => held.evaluate((job) => job.parsing())).toBe(true);
  await field(app).fill("Water");
  await key(app, "Enter");
  await field(app).fill("Drift");
  await held.evaluate((job) => job.verify());
  await expect(app.getByRole("option")).toHaveText(/Drift/);
  await expect(field(app)).toBeFocused();
  await key(app, "Enter");
  await expect(editor(app).locator(".dm-pulse")).toContainText("Drift");
  expect(await held.evaluate((job) => job.resume())).toBe(1);
});

test("the text palette never jumps to a superseded offset as the index catches up", async ({
  app,
}) => {
  await addNote(app, "Soundings", "brackish water");
  await key(app, "Mod+p");
  await key(app, "Tab");
  await field(app).fill("brackish");
  await expect(app.getByRole("option")).toHaveCount(1);
  await key(app, "Escape");

  const held = await app.evaluateHandle(() => {
    const post = Worker.prototype.postMessage;
    let save: (() => void) | undefined, refresh: (() => void) | undefined;
    let written = false;
    Worker.prototype.postMessage = function (message, ...args) {
      const send = () => Reflect.apply(post, this, [message, ...args]);
      if (message.base && message.text === "🌊\n\nbrackish water") save = send;
      else if (written && message.type === "search" && message.query === "brackish") refresh = send;
      else send();
    };
    return {
      saving: () => !!save,
      write: () => {
        written = true;
        save!();
      },
      waiting: () => !!refresh,
      resume: () => {
        Worker.prototype.postMessage = post;
        refresh!();
      },
    };
  });
  await editor(app).focus();
  await key(app, "Mod+a");
  await key(app, "ArrowLeft");
  await app.keyboard.insertText("🌊\n\n");
  await expect.poll(() => held.evaluate((job) => job.saving())).toBe(true);
  await key(app, "Mod+p");
  await key(app, "Tab");
  await field(app).fill("brackish");
  const target = app.getByRole("option");
  await expect(target).toContainText("brackish");
  await held.evaluate((job) => job.write());
  await expect.poll(() => held.evaluate((job) => job.waiting())).toBe(true);
  await expect(target).toContainText("brackish");
  await key(app, "Enter");
  await expect(field(app)).toBeFocused();
  await held.evaluate((job) => job.resume());
  await expect(editor(app).locator(".dm-pulse")).toHaveText("brackish");
});

test("a second window cannot replace the selected heading by reusing its offset", async ({
  app,
  context,
}) => {
  await addNote(app, "Breakwater", "# Coast\n\nThe previous title");
  const peer = await context.newPage();
  try {
    await peer.goto(app.url());
    await expect(editor(peer)).toBeVisible();
    await open(peer, "Breakwater");
    await app.bringToFront();
    await key(app, "Mod+Alt+o");
    const selected = app.getByRole("option", { selected: true });
    await expect(selected).toContainText("Coast");
    const gate = await app.evaluateHandle(() => {
      const post = Worker.prototype.postMessage;
      const paused: (() => void)[] = [];
      Worker.prototype.postMessage = function (message, ...args) {
        if (message.type === "metadata" || message.type === "draftHeadings")
          paused.push(() => post.call(this, message));
        else Reflect.apply(post, this, [message, ...args]);
      };
      return {
        waiting: () => paused.length > 0,
        resume: () => {
          Worker.prototype.postMessage = post;
          paused.forEach((send) => send());
        },
      };
    });
    await editor(peer).focus();
    await key(peer, "Mod+a");
    await key(peer, "ArrowLeft");
    await peer.keyboard.insertText("# Drift\n\n");
    await key(peer, "Mod+s");
    await app.bringToFront();
    await expect.poll(() => gate.evaluate((job) => job.waiting())).toBe(true);
    await expect(selected).toContainText("Coast");
    await field(app).focus();
    await key(app, "Enter");
    await gate.evaluate((job) => job.resume());
    await expect(selected).toContainText("Drift");
    await expect(field(app)).toBeFocused();
    await expect(editor(app).locator(".dm-pulse")).toHaveCount(0);
    await key(app, "ArrowDown");
    await key(app, "Enter");
    await expect(editor(app).locator(".dm-pulse")).toContainText("Coast");
  } finally {
    await peer.close();
  }
});
