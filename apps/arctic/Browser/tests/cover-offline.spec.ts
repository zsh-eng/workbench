import { test, expect, chromium, webkit } from "@playwright/test";
import { createServer } from "node:http";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { signUp, article, addText, phone, paragraphs } from "./phone";

for (const browser of [chromium, webkit]) {
  test(
    "Continue reading keeps covers across " + browser.name() + " reopens",
    async ({ baseURL }) => {
      const hits: string[] = [];
      let broken = false;
      const artwork = new Map<string, Buffer>();
      const site = createServer((req, res) => {
        hits.push(req.url!);
        res.setHeader("Cache-Control", "no-cache");
        if (broken) {
          res.writeHead(404);
          res.end();
          return;
        }
        res.setHeader("Content-Type", "image/png");
        res.end(artwork.get(req.url!));
      });
      await new Promise<void>((r) => site.listen(0, "127.0.0.1", r));
      const address = site.address();
      if (!address || typeof address === "string")
        throw Error("Expected a TCP address");
      const origin = "http://127.0.0.1:" + address.port;
      const dir = mkdtempSync(join(tmpdir(), "arctic-covers-"));
      // Persistent WebKit in this runner also drops plain Cache API
      // entries. Reopen pages in one context there and restart Chromium.
      const engine = browser === webkit ? await webkit.launch() : undefined;
      const launch = () => {
        const options = {
          viewport: { width: 390, height: 844 },
          hasTouch: true,
          isMobile: true,
        };
        return engine
          ? engine.newContext(options)
          : chromium.launchPersistentContext(dir, options);
      };
      let ctx = await launch();
      async function reopen() {
        if (engine) {
          for (const page of ctx.pages()) await page.close();
        } else {
          await ctx.close();
          ctx = await launch();
        }
      }
      async function shelf(north = 1200) {
        const page = await ctx.newPage();
        await page.goto(baseURL + "/", { waitUntil: "domcontentloaded" });
        await expect(
          page.locator(".resume-strip img[data-loaded]"),
        ).toHaveCount(3, { timeout: 12000 });
        expect(
          await page
            .locator(".resume-strip img")
            .evaluateAll((images) =>
              images.map((i) => (i as HTMLImageElement).naturalWidth),
            ),
        ).toEqual([north, 1100, 1000]);
        return page;
      }
      try {
        const blank = await ctx.newPage();
        for (const [name, width] of Object.entries({
          north: 1200,
          south: 1100,
          west: 1000,
          replacement: 900,
        })) {
          const data = await blank.evaluate((w) => {
            const canvas = document.createElement("canvas");
            canvas.width = w;
            canvas.height = 630;
            return canvas.toDataURL();
          }, width);
          artwork.set("/" + name, Buffer.from(data.split(",")[1]!, "base64"));
        }
        await blank.close();
        await signUp(ctx);
        const list = ["north", "south", "west"].map((key, i) =>
          article("https://example.org/" + i, {
            title: key,
            image: origin + "/" + key,
          }),
        );
        await phone(ctx.request).push(list.flatMap((a) => a.records));
        for (const item of list)
          await addText(ctx.request, item, paragraphs(24));
        await phone(ctx.request, "arctic-reading").push(
          list.map((a, i) => ({
            key: "session/position/" + a.id + "/phone",
            value: JSON.stringify({
              savedAt: Date.now() - i * 1e4,
              anchor: "",
              fraction: 0,
              progress: 0.4,
              index: 1,
            }),
          })),
        );
        const first = await shelf();
        await expect
          .poll(
            () =>
              first.evaluate(
                async () =>
                  (await (await caches.open("arctic-covers-v1")).keys()).length,
              ),
            { timeout: 10000 },
          )
          .toBe(3);
        // Simulate a cover first seen as an Inbox preview.
        const saved = await first.evaluate(async () => {
          const cache = await caches.open("arctic-covers-v1");
          const key = (await cache.keys()).find((k) =>
            new URL(k.url).pathname.endsWith("west"),
          )!;
          const url = new URL(key.url);
          url.searchParams.set("kind", "preview");
          await cache.put(url, (await cache.match(key))!);
          await cache.delete(key);
          return url.searchParams.get("saved");
        });
        await reopen();
        hits.length = 0;
        const again = await shelf();
        expect(hits).toEqual([]);
        await expect
          .poll(() =>
            again.evaluate(async () => {
              const cache = await caches.open("arctic-covers-v1");
              const key = (await cache.keys()).find((k) =>
                new URL(k.url).pathname.endsWith("west"),
              )!;
              const params = new URL(key.url).searchParams;
              return [params.get("kind"), params.get("saved")];
            }),
          )
          .toEqual(["resume", saved]);
        // Age one entry. An opaque error must never evict a valid picture.
        await again.evaluate(async () => {
          const cache = await caches.open("arctic-covers-v1");
          const key = (await cache.keys()).find((key) =>
            new URL(key.url).pathname.endsWith("north"),
          )!;
          const cover = (await cache.match(key))!;
          await cache.delete(key);
          await cache.put(new URL("?saved=1", key.url), cover);
        });
        await reopen();
        broken = true;
        const stale = await shelf();
        expect(
          await stale.evaluate(async () =>
            (await (await caches.open("arctic-covers-v1")).keys()).some(
              (key) => new URL(key.url).searchParams.get("saved") === "1",
            ),
          ),
        ).toBe(true);
        await expect.poll(() => hits.length).toBe(1);
        await reopen();
        // A good replacement is for the next open, never swapped mid-read.
        broken = false;
        artwork.set("/north", artwork.get("/replacement")!);
        const refreshing = await shelf();
        await expect.poll(() => hits).toEqual(["/north", "/north"]);
        await expect
          .poll(() =>
            refreshing.evaluate(async () => {
              const cache = await caches.open("arctic-covers-v1");
              const key = (await cache.keys()).find((key) =>
                new URL(key.url).pathname.endsWith("north"),
              );
              return key
                ? Number(new URL(key.url).searchParams.get("saved"))
                : 0;
            }),
          )
          .toBeGreaterThan(1);
        await reopen();
        site.close();
        const offline = await shelf(900);
        await offline
          .getByRole("button", { name: "Settings", exact: true })
          .click();
        await offline
          .getByRole("button", { name: "Sign out", exact: true })
          .click();
        await expect
          .poll(() => offline.evaluate(() => caches.has("arctic-covers-v1")))
          .toBe(false);
      } finally {
        await ctx.close();
        await engine?.close();
        if (site.listening) site.close();
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );
}

test("archive releases large previews but keeps shared artwork, small previews, icons and issues", async ({
  page,
  context,
}) => {
  const server = createServer((req, res) => {
    const width = req.url === "/small" ? 360 : req.url === "/icon" ? 32 : 1024;
    res.setHeader("Content-Type", "image/svg+xml");
    res.setHeader("Cache-Control", "no-store");
    res.end(
      `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${width}"><rect width="100%" height="100%" fill="orange"/></svg>`,
    );
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const address = server.address();
    if (!address || typeof address === "string")
      throw Error("Expected TCP address");
    const origin = "http://127.0.0.1:" + address.port;
    await signUp(context);
    await page.setViewportSize({ width: 390, height: 844 });
    const remote = phone(context.request);
    const items = ["large", "small", "shared", "shared"].map((name, i) => {
      const item = article("https://asteriskmag.com/issues/01/story-" + i, {
        title: "Title " + i,
        image: origin + "/" + name,
      });
      const meta = item.records[0]!;
      meta.value = JSON.stringify({
        ...JSON.parse(meta.value),
        faviconURL: origin + "/icon",
      });
      return item;
    });
    await remote.push(items.flatMap((a) => a.records));
    const { id, url } = items[0]!;
    const issue = {
      id: "asterisk-01",
      publisher: "asterisk",
      edition: "First",
      url: "https://asteriskmag.com/issues/01",
      cover: origin + "/issue",
      stories: [{ id, url, title: "First" }],
    };
    await phone(context.request, "arctic-content").push([
      { key: "magazine/asterisk-01", value: JSON.stringify(issue) },
    ]);
    await page.goto("/");
    const keys = () =>
      page.evaluate(async () =>
        (await (await caches.open("arctic-covers-v1")).keys())
          .map((k) =>
            decodeURIComponent(new URL(k.url).pathname).split("/").pop(),
          )
          .sort((a, b) => a!.localeCompare(b!)),
      );
    await expect.poll(keys).toEqual(["icon", "large", "shared", "small"]);
    await page.locator(".shelf-tabs").getByLabel("Magazines").click();
    await expect
      .poll(keys)
      .toEqual(["icon", "issue", "large", "shared", "small"]);
    await remote.push(
      items.slice(0, 3).map((a) => {
        const row = a.records[1]!;
        return {
          ...row,
          value: JSON.stringify({ ...JSON.parse(row.value), archived: true }),
        };
      }),
    );
    await page.reload();
    await expect.poll(keys).toEqual(["icon", "issue", "shared", "small"]);
    server.close();
    await page.reload();
    await expect(page.locator(".issue-cover img")).toBeVisible();
    await page.locator(".shelf-tabs").getByLabel("Inbox").click();
    await expect(page.locator("img.shelf-favicon").first()).toBeVisible();
    await expect(
      page.locator(".shelf-thumb img[data-loaded]").first(),
    ).toBeVisible();
  } finally {
    if (server.listening) server.close();
  }
});
