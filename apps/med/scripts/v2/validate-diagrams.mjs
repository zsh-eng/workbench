import { writeFile } from "node:fs/promises";
import { join } from "node:path";
// Exercise the real renderer, serializer, rasterizer and ClipboardItem. Only
// the last write goes to an in-page clipboard, never the user's clipboard.
export async function diagrams({ page, world, origin, check, openNotes, row }) {
  const session = world.glossarySession;
  const now = Date.now();
  const source = "flowchart LR\n A[Harbour] --> B[Island] --> C[Home]";
  const fence = "```";
  for (let n = 0; n < 220; n++) {
    session.user(now - 5000 + 2 * n, "Check the morning crossing at station " + n);
    session.assistant(
      now - 5000 + 2 * n + 1,
      [
        {
          type: "text",
          text: "High water is at **07:20** local time. The chart lists a height of 4.0 m above chart datum.\n\nUse local time throughout the tide tables.",
        },
      ],
      "end_turn",
    );
  }
  session.user(now - 3000, "Show the route");
  session.assistant(
    now - 1000,
    [
      {
        type: "text",
        text: [
          "The afternoon crossing",
          "\nBoard at the pier. Check the tide before departure.\n".repeat(20),
          "See `src/tides.ts:13-17` for the forecast.\n",
          fence + "mermaid",
          source,
          fence,
        ].join("\n"),
      },
    ],
    "end_turn",
  );
  await session.save();
  const response = await page.request.post(origin + "/api/threads/claude-" + session.id + "/open", {
    data: {},
  });
  const { thread } = await response.json();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(text) {
          this.text = text;
        },
        async write([item]) {
          if (this.deny) throw new DOMException("denied", "NotAllowedError");
          const blob = await item.getType("image/png");
          const bitmap = await createImageBitmap(blob);
          const { width, height } = bitmap;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          const data = new Uint32Array(ctx.getImageData(0, 0, width, height).data.buffer);
          this.png = {
            width,
            height,
            type: blob.type,
            painted: data.some((pixel) => pixel !== data[0]),
          };
        },
      },
    });
  });
  await page.locator('[data-sidebar-row="' + thread.id + '"]').click();
  const button = (node, name) => node.getByRole("button", { name, exact: true });
  const menu = page.getByRole("menu");
  const item = (name) => menu.getByRole("menuitem", { name });
  const figure = page.locator('[data-slot="mermaid-diagram"]:visible').last();
  const diagram = figure.getByRole("img", { name: "Mermaid diagram" });
  const open = button(figure, "Show the diagram full screen");
  const dialog = page.getByRole("dialog", { name: "Diagram", exact: true });
  const large = dialog.locator(".med-md-diagram-large > svg");
  await diagram.waitFor({ timeout: 5000 });
  const viewport = page.locator('[data-slot="thread-scroll-viewport"]:visible');
  const gap = () =>
    viewport.evaluate(async (el) => {
      for (let n = 0; n < 5; n++) await new Promise(requestAnimationFrame);
      return Math.round(el.scrollHeight - el.clientHeight - el.scrollTop);
    });
  check("a late diagram finishes the original jump to latest", (await gap()) <= 1);
  const threadURL = origin + "/review/" + encodeURIComponent(thread.id);
  const sizeBefore = page.viewportSize();
  await page.setViewportSize({ width: sizeBefore.width, height: sizeBefore.height - 110 });
  check("shortening the window keeps the last line visible", (await gap()) <= 1);
  await page.setViewportSize(sizeBefore);
  await diagram.click({ button: "right" });
  await item("Copy text").click();
  check(
    "right-click copies Mermaid source without the fence",
    (await page.evaluate(() => navigator.clipboard.text)) === source,
  );
  await button(figure, "Copy diagram").click();
  await item("Copy as SVG").click();
  await page.waitForFunction(() => navigator.clipboard.text.includes("<svg"));
  check(
    "the standalone SVG includes labels",
    await page.evaluate(() => navigator.clipboard.text.includes("Harbour")),
  );
  const top = async () => (await figure.boundingBox()).y;
  await gap();
  const prior = await top();
  const firstHeight = (await figure.boundingBox()).height;
  await button(figure, "Turn the diagram").click();
  await gap();
  const turned = await top();
  const nextHeight = (await figure.boundingBox()).height;
  check(
    "turning the diagram keeps it under the pointer",
    nextHeight > firstHeight && Math.abs(prior - turned) <= 1,
    JSON.stringify({ prior, turned, firstHeight, nextHeight }),
  );
  await open.focus();
  const before = await top();
  await page.keyboard.press("Enter");
  await large.waitFor({ timeout: 3000 });
  check(
    "the diagram opens over the transcript",
    (await dialog.boundingBox()).width > page.viewportSize().width * 0.9,
  );
  await button(dialog, "Copy diagram").click();
  await menu.waitFor();
  await page.keyboard.press("i");
  await page.waitForFunction(() => navigator.clipboard.png, null, { timeout: 3000 });
  const png = await page.evaluate(() => navigator.clipboard.png);
  check(
    "Copy as image produces a painted PNG in the lightbox",
    png.type === "image/png" && png.height > png.width && png.painted,
    JSON.stringify(png),
  );
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  check(
    "Escape restores keyboard focus",
    await open.evaluate((node) => document.activeElement === node),
  );
  check("Escape keeps the reading position", Math.abs(before - (await top())) < 1);
  await page.keyboard.press("Enter");
  await large.waitFor();
  const size = await large.boundingBox();
  await button(dialog, "Zoom in").click();
  await page.waitForFunction(
    (width) => {
      const svg = document.querySelector(".med-md-diagram-large > svg");
      return svg && svg.getBoundingClientRect().width > width;
    },
    size.width,
    { timeout: 2000 },
  );
  check("the lightbox zooms the drawing", true);
  await button(dialog, "Copy diagram").click();
  await menu.waitFor();
  await page.keyboard.press("Escape");
  check("Escape dismisses the menu first", await dialog.isVisible());
  await page.evaluate(() => (navigator.clipboard.deny = true));
  await button(dialog, "Copy diagram").click();
  await item("Copy as image").click();
  await dialog.getByText("Copying needs clipboard access").waitFor({ timeout: 2000 });
  check("a blocked clipboard reports why", true);
  await page.setViewportSize({ width: 320, height: 480 });
  const bounds = await dialog.getByText("Copying needs clipboard access").boundingBox();
  check(
    "clipboard feedback fits on two lines or fewer",
    bounds.height < 44 && bounds.x >= 0,
    JSON.stringify(bounds),
  );
  const close = button(dialog, "Close");
  const rect = await close.boundingBox();
  check(
    "close still fits after narrowing",
    rect.x >= 0 && rect.x + rect.width <= 320 && rect.y >= 0 && rect.y + rect.height <= 480,
    JSON.stringify(rect),
  );
  await close.click({ timeout: 2000 });
  check("touch-size view closes the diagram", !(await dialog.isVisible()));

  // A phone has no hover. Send touch events through Chromium with a
  // coarse pointer instead of relying on clicks in a resized window.
  const client = await page.context().newCDPSession(page);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: true });
  const tap = async (locator) => {
    await locator.scrollIntoViewIfNeeded();
    const r = await locator.boundingBox();
    await client.send("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: r.x + r.width / 2, y: r.y + r.height / 2 }],
    });
    await client.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  };
  const coarse = await page.evaluate(() => matchMedia("(pointer: coarse)").matches);
  const hit = await open.boundingBox();
  check(
    "touch controls are visible before a tap",
    coarse &&
      hit.width >= 40 &&
      hit.height >= 40 &&
      (await open.evaluate((el) => getComputedStyle(el.parentElement).opacity === "1")),
    JSON.stringify(hit),
  );
  await tap(open);
  await large.waitFor({ timeout: 2500 });
  const plus = button(dialog, "Zoom in");
  const zoom = await plus.boundingBox();
  check("a thumb can reach zoom", zoom.width >= 38 && zoom.height >= 38, JSON.stringify(zoom));
  const initial = await large.boundingBox();
  await tap(plus);
  await page.waitForFunction(
    (width) =>
      document.querySelector(".med-md-diagram-large > svg").getBoundingClientRect().width > width,
    initial.width,
    { timeout: 2000 },
  );
  await tap(close);
  await dialog.waitFor({ state: "hidden", timeout: 3000 });
  check("tap opens, zooms and dismisses the lightbox", true);
  await client.send("Emulation.setTouchEmulationEnabled", { enabled: false });
  await client.detach();
  await page.setViewportSize({ width: 1080, height: 720 });

  // The same reader also sits inside a note with its own Find shortcuts.
  await writeFile(
    join(world.home, "notes", "Harbour list.md"),
    [
      "# Routes",
      fence + "mermaid",
      source,
      fence,
      "",
      fence + "mermaid",
      "nonsense diagram",
      fence,
    ].join("\n"),
  );
  await openNotes();
  const notes = page.getByRole("combobox", { name: "Notes" });
  await notes.fill("Harbour list");
  await notes.press("Enter");
  const note = page.locator('[data-slot="note-view"]');
  await button(note, "Show the diagram full screen").click({ timeout: 4000 });
  await large.waitFor();
  await page.keyboard.press("Meta+f");
  check(
    "lightbox owns focus above the note",
    !(await note.locator('[data-slot="document-find"]').count()) && (await dialog.isVisible()),
  );
  await page.keyboard.press("Escape");
  await button(note, "Copy source").click({ timeout: 3000 });
  check(
    "an invalid diagram retains its copyable source",
    await page.evaluate(() => navigator.clipboard.text === "nonsense diagram"),
  );

  // A direct link starts the paged transcript, inbox, file lookup and
  // diagram renderer together. Fractional row heights round on mobile.
  await row("Daylight saving times").click();
  await page
    .getByText(/One choice for you/)
    .first()
    .waitFor();
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(threadURL);
  await page
    .locator('[data-slot="thread-file"]')
    .filter({ hasText: "src/tides.ts" })
    .first()
    .waitFor({ timeout: 5000 });
  await diagram.waitFor({ timeout: 5000 });
  const missing = await gap();
  check(
    "a direct link lands at the latest diagram in a paged thread",
    missing <= 1,
    String(missing),
  );
  await page.setViewportSize(sizeBefore);
}
