// Exercise the real renderer, serializer, rasterizer and ClipboardItem. Only
// the last write goes to an in-page clipboard, never the user's clipboard.
export async function diagrams({ page, world, origin, check }) {
  const session = world.glossarySession;
  const now = Date.now();
  const source = "flowchart LR\n A[Harbour] --> B[Island] --> C[Home]";
  const fence = "```";
  session.user(now - 3000, "Show the route");
  session.assistant(
    now - 1000,
    [
      {
        type: "text",
        text: ["The afternoon crossing", fence + "mermaid", source, fence].join("\n"),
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
  await button(figure, "Turn the diagram").click();
  await open.focus();
  const top = async () => (await figure.boundingBox()).y;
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
  const close = button(dialog, "Close");
  const rect = await close.boundingBox();
  check(
    "close still fits after narrowing",
    rect.x >= 0 && rect.x + rect.width <= 320 && rect.y >= 0 && rect.y + rect.height <= 480,
    JSON.stringify(rect),
  );
  await close.click({ timeout: 2000 });
  check("touch-size view closes the diagram", !(await dialog.isVisible()));
}
