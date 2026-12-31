import { expect } from "@playwright/test";
import { addNote, editor, holdPublication, field, focus, key, open, panes, test } from "./steps";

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

for (const replaced of [false, true]) {
  const title = replaced
    ? "a new passage cannot reuse the queued text pick"
    : "the text palette follows a moved passage as the index catches up";
  test(title, async ({ app }) => {
    await addNote(app, "Soundings", "brackish water");
    await key(app, "Mod+p");
    await key(app, "Tab");
    await field(app).fill("brackish");
    await expect(app.getByRole("option")).toHaveCount(1);
    await key(app, "Escape");

    const updated = replaced ? "brackish lake" : "🌊\n\nbrackish water";
    const held = await app.evaluateHandle((updated) => {
      const post = Worker.prototype.postMessage;
      let save: (() => void) | undefined, refresh: (() => void) | undefined;
      let written = false;
      Worker.prototype.postMessage = function (message, ...args) {
        const send = () => Reflect.apply(post, this, [message, ...args]);
        if (message.base && message.text === updated) save = send;
        else if (written && message.type === "search" && message.query === "brackish")
          refresh = send;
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
    }, updated);
    await editor(app).focus();
    await key(app, "Mod+a");
    await app.keyboard.insertText(updated);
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
    if (replaced) {
      await expect(target).toContainText("lake");
      await expect(field(app)).toBeFocused();
      await expect(editor(app).locator(".dm-pulse")).toHaveCount(0);
    } else await expect(editor(app).locator(".dm-pulse")).toHaveText("brackish");
  });
}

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

for (const [before, count, direction, file] of [
  ["path:silence", 1, "ArrowDown", "Field recordings"],
  ["path:ideas/", 2, "ArrowUp", "Notes from the jetty"],
] as const) {
  test(`Quick open resolves ${direction} then Enter against the incoming rows`, async ({ app }) => {
    await key(app, "Mod+p");
    const input = field(app);
    const rows = app.getByRole("option");
    const list = app.getByRole("listbox", { name: "Results" });
    await input.fill(before);
    await expect(rows).toHaveCount(count);
    await expect(list).toHaveAttribute("aria-busy", "false");

    // Three Coast notes, in sample recency order: Silence, Field recordings, Jetty.
    const query = "path:coast/ -path:weather";
    const gate = await app.evaluateHandle((query) => {
      const post = Worker.prototype.postMessage;
      const paused: (() => void)[] = [];
      Worker.prototype.postMessage = function (message, ...args) {
        const send = () => Reflect.apply(post, this, [message, ...args]);
        if (message.type === "search" && message.query === query) paused.push(send);
        else send();
      };
      return {
        waiting: () => paused.length > 0,
        resume: () => {
          Worker.prototype.postMessage = post;
          paused.forEach((send) => send());
        },
      };
    }, query);
    await input.fill(query);
    await expect.poll(() => gate.evaluate((job) => job.waiting())).toBe(true);
    await key(app, direction);
    await key(app, "Enter");
    await expect(input).toBeFocused();
    await expect(rows).toHaveCount(count);
    await expect(input).not.toHaveAttribute("aria-activedescendant");
    await gate.evaluate((job) => job.resume());
    await expect(focus(app)).toHaveAttribute("aria-label", `Coast/${file}.md`);
    await expect(editor(app)).toBeFocused();
  });
}

test("Enter and footer actions reveal a clipped choice before activating it", async ({ app }) => {
  await app.setViewportSize({ width: 1024, height: 380 });
  await key(app, "Mod+k");
  const list = app.getByRole("listbox", { name: "Results" });
  const selected = list.getByRole("option", { selected: true });
  await expect(selected).toContainText("Quick open");
  await list.evaluate((box) => {
    const row = box.querySelector("[aria-selected=true]")!.getBoundingClientRect();
    box.scrollTop += row.bottom - box.getBoundingClientRect().top - 1;
  });
  await app.keyboard.down("Enter");
  await expect(selected).toBeInViewport({ ratio: 1 });
  await app.keyboard.down("Enter");
  await app.keyboard.up("Enter");
  await expect(field(app)).toHaveAccessibleName("Commands");
  await expect(field(app)).toBeFocused();
  await key(app, "Enter");
  await expect(field(app)).toHaveAccessibleName("Quick open");

  // The row is inside the scrollport, but partially behind the sticky Recent heading.
  await list.evaluate((box) => (box.scrollTop = 14));
  expect(await list.evaluate((box) => box.scrollTop)).toBe(14);
  const beside = app.getByRole("button", { name: /^Open beside/ });
  await beside.click();
  await expect(field(app)).toBeFocused();
  expect(await list.evaluate((box) => box.scrollTop)).toBe(0);
  await expect(panes(app)).toHaveCount(1);
  await beside.click();
  await expect(panes(app)).toHaveCount(2);
});

for (const timing of ["before", "between", "after"] as const) {
  test(
    timing === "between"
      ? "ArrowDown before an unpublished response selects the incoming second row"
      : `a save keeps Open beside pressed ${timing} the first search response`,
    async ({ app }) => {
      const query = timing === "between" ? "path:coast/ -path:weather" : "path:field";
      const gate = await holdPublication(app, "Revision checkpoint", query);
      await key(app, "Mod+p");
      await field(app).fill(query);
      await expect.poll(() => gate.evaluate((job) => job.searching())).toBe(true);
      if (timing === "between") await key(app, "ArrowDown");
      if (timing === "before") await key(app, "Mod+Enter");
      await gate.evaluate((job) => job.respond());
      await expect(app.getByRole("option", { selected: true })).toContainText("Field recordings");
      if (timing !== "before") await key(app, "Mod+Enter");
      await expect(field(app)).toBeFocused();
      await expect(panes(app)).toHaveCount(1);
      await gate.evaluate((job) => job.resume());
      await expect(panes(app)).toHaveCount(2);
      await expect(focus(app)).toHaveAttribute("aria-label", "Coast/Field recordings.md");
      await expect(editor(app)).toBeFocused();
    },
  );
}
