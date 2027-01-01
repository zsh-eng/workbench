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
        await reopen();
        hits.length = 0;
        const again = await shelf();
        expect(hits).toEqual([]);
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
