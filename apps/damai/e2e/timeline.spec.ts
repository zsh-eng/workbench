import { expect } from "@playwright/test";
import { button, editor, key, run, test } from "./steps";

test("time travel displays actual Loro changes and leaves the live note and undo stack untouched", async ({
  app,
}) => {
  const first = "Water at the jetty",
    latest = "Salt in the air";
  for (const text of [first, latest]) {
    await editor(app).click();
    await key(app, "Mod+a");
    await app.keyboard.insertText(text);
    await key(app, "Mod+s");
    await expect(editor(app)).toHaveText(text);
    await app.waitForTimeout(220);
  }
  await run(app, "Version history");
  const sheet = app.getByRole("dialog", { name: "Version history" });
  const list = sheet.getByRole("listbox", { name: "Versions" });
  const rows = list.getByRole("option");
  const preview = sheet.locator(".cm-content");
  await expect(list).toBeVisible();
  await expect(list).toBeFocused();
  await expect(rows.nth(2)).toBeVisible();
  await expect(preview).toHaveText(latest);
  await expect(rows.first()).toHaveAttribute("aria-selected", "true");
  await expect(rows.first()).toHaveAccessibleName(/\d{1,2}:\d\d(:\d\d)?.*\d{4}/);
  const left = await preview.boundingBox(),
    right = await list.boundingBox();
  expect(left!.x + left!.width).toBeLessThanOrEqual(right!.x);
  await expect(sheet.getByRole("button", { name: /restore/i })).toHaveCount(0);
  await expect(preview).toHaveAttribute("contenteditable", "false");
  await list.press("ArrowDown");
  await expect(preview).toHaveText(first);
  await expect(button(app, "Restore version")).toBeEnabled();
  await expect(editor(app)).toHaveText(latest);
  const desktop = app.viewportSize()!;
  await app.setViewportSize({ width: 390, height: 844 });
  await expect(sheet.getByRole("slider")).toBeVisible();
  await expect(preview).toHaveText(first);
  await app.setViewportSize(desktop);
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true");
  await expect(preview).toHaveText(first);
  await list.press("End");
  await expect(preview).toContainText("The shape of silence");
  await list.press("Home");
  await expect(preview).toHaveText(latest);
  await list.press("ArrowDown");
  await expect(preview).toHaveText(first);
  await key(app, "Escape");
  await expect(sheet).toHaveCount(0);
  await expect(editor(app)).toHaveText(latest);
  await editor(app).click();
  await key(app, "Mod+z");
  await expect(editor(app)).toHaveText(first);
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  test("a native history dial replaces the controls without exposing note text or modifying an open note", async ({
    app,
  }) => {
    const initial = await editor(app).innerText();
    await app.evaluate(() => {
      const messages: unknown[] = [];
      Object.assign(window, {
        historyMessages: messages,
        damaiNative: { platform: "ios", setBindings: async () => {}, haptic: async () => {} },
      });
      Object.defineProperty(window, "webkit", {
        configurable: true,
        value: {
          messageHandlers: {
            damaiHistory: {
              postMessage: async (state: unknown) => {
                messages.push(state);
                return true;
              },
            },
          },
        },
      });
      window.dispatchEvent(new CustomEvent("damai:command", { detail: { id: "note.history" } }));
    });
    const sheet = app.getByRole("dialog", { name: "Version history" });
    const preview = sheet.locator(".cm-content");
    const read = () =>
      app.evaluate(
        () =>
          (
            window as unknown as {
              historyMessages: { op: string; session: string; index: number; stops: unknown[] }[];
            }
          ).historyMessages,
      );
    await expect.poll(async () => (await read()).length).toBe(1);
    const open = (await read())[0]!;
    expect(open.op).toBe("show");
    expect(open.index).toBe(11);
    expect(open.stops).toHaveLength(12);
    expect(Object.keys(open.stops[0] as object).sort()).toEqual(["caption", "magnitude", "title"]);
    await expect(app.getByRole("slider")).toHaveCount(0);
    await expect(preview).toHaveAttribute("contenteditable", "false");
    const send = (op: string, index: number, session = open.session) =>
      app.evaluate(
        (detail) => {
          window.dispatchEvent(new CustomEvent("damai:history", { detail }));
        },
        { op, index, session },
      );
    await send("seek", 3);
    await send("seek", 1);
    // Returning to a draft can overtake an older seek on the bridge.
    // Sample drafts must appear within dispatch, even before the next frame.
    expect(
      await preview.evaluate((node, session) => {
        for (const [index, sequence] of [
          [0, 3],
          [1, 2],
          [2, 3],
        ]) {
          window.dispatchEvent(
            new CustomEvent("damai:history", { detail: { op: "seek", session, index, sequence } }),
          );
        }
        return node.textContent;
      }, open.session),
    ).toContain("Pool 3, falling tide");
    await expect(preview).toContainText("Pool 3, falling tide");
    await send("seek", 5, "wrong-session");
    await send("seek", 14);
    await send("close", 0, "wrong-session");
    await expect(preview).toContainText("Pool 3, falling tide");
    await send("close", 0);
    await expect(sheet).toHaveCount(0);
    expect((await read()).map((x) => x.op)).toEqual(["show", "close"]);
    expect(await editor(app).innerText()).toEqual(initial);
  });
  test("the first change near the end of a note is visible above the history dial", async ({
    app,
  }) => {
    const page = Array.from({ length: 140 }, (_, index) => "Observation " + index + ".");
    for (const text of ["Lemon trees", "Pine trees"]) {
      page[116] = text;
      await editor(app).tap({ position: { x: 38, y: 110 } });
      await key(app, "Mod+a");
      await app.keyboard.insertText(page.join("\n"));
      await key(app, "Mod+s");
      await app.waitForTimeout(220);
      await key(app, "Mod+Home");
      await expect(editor(app)).toContainText("Observation 0.");
    }
    await button(app, "Pane actions").tap();
    await app.getByRole("menuitem", { name: "Version history", exact: true }).tap();
    const sheet = app.getByRole("dialog", { name: "Version history" });
    await button(app, "Earlier version").tap();
    const change = sheet.getByText("Lemon trees", { exact: true });
    await expect(change).toBeVisible();
    await expect
      .poll(async () => {
        const rect = await change.boundingBox();
        const dial = await sheet.getByRole("slider").boundingBox();
        return !!rect && !!dial && rect.y > 50 && rect.y + rect.height < dial.y - 46;
      })
      .toBe(true);
  });
  test("the sample waveform scrubs through drafts without adding a revision", async ({ app }) => {
    const edit = editor(app);
    const before = await edit.innerText();
    const open = async () => {
      await button(app, "Pane actions").tap();
      await app.getByRole("menuitem", { name: "Version history", exact: true }).tap();
      await expect(app.getByRole("slider")).toHaveAttribute("aria-valuenow", "12");
    };
    await open();
    const sheet = app.getByRole("dialog", { name: "Version history" });
    const track = sheet.getByRole("slider"),
      preview = sheet.locator(".cm-content");
    const initial = await track.evaluate((el) => el.scrollLeft);
    expect(initial).toBeGreaterThan(100);
    await track.tap({ position: { x: 5, y: 28 } });
    await expect
      .poll(async () => Number(await track.getAttribute("aria-valuenow")))
      .toBeLessThan(12);
    await track.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await expect(track).toHaveAttribute("aria-valuenow", "1");
    await expect(preview).toContainText("Pool 3, falling tide");
    await expect(button(app, "Earlier version")).toBeDisabled();
    await button(app, "Later version").tap();
    await expect(track).toHaveAttribute("aria-valuetext", /\d{1,2}:\d{2}.*\d{4}.*Sample/);
    await expect.poll(() => track.evaluate((el) => el.scrollLeft)).toBe(25);
    await expect(preview).toContainText("eyes shut");
    await app.setViewportSize({ width: 320, height: 568 });
    expect(await sheet.evaluate((n) => n.scrollWidth - n.clientWidth)).toBeLessThanOrEqual(1);
    await button(app, "Close version history").tap();
    await expect(app.locator("dialog")).toHaveCount(0);
    expect(await edit.innerText()).toBe(before);
    await app.reload();
    await expect(edit).toBeVisible();
    await open();
    await expect(preview).toContainText("The shape of silence");
    await expect(track).not.toHaveAttribute("aria-valuetext", /Sample|Draft/);
  });
});
