import { test, expect } from "@playwright/test";
import { article, addText, paragraphs, phone, signUp } from "./phone";

const anchor = "The ice edge";
const story = article("https://example.com/sea", {
  title: "Along the waterline",
});
const capture = process.env.RESUME_CAPTURE;
if (capture)
  test.use({ video: { mode: "on", size: { width: 1240, height: 844 } } });
for (const width of [390, 1240]) {
  test.describe("Delayed image at " + width, () => {
    const viewport = { width, height: 844 };
    test.use({
      viewport,
    });
    for (const variant of ["legacy", "known", "error", "input", "jump"]) {
      test("resume " + variant, async ({ page, context, browserName }) => {
        if (width === 390 || variant === "known")
          await page.emulateMedia({ reducedMotion: "reduce" });
        await signUp(context);
        let release!: () => void;
        const gate = new Promise<void>((done) => {
          release = done;
          setTimeout(done, 12000);
        });
        await context.route("https://images.example/ice", async (route) => {
          await gate;
          if (variant === "error") return route.abort();
          await route.fulfill({
            contentType: "image/svg+xml",
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="900" height="400"><rect width="900" height="400" fill="#a6c4ce"/><path fill="#33607a" d="M0 220H900V400H0Z"/><path fill="#e3f3f6" d="M0 230L380 62L750 205L900 140V230ZM0 300L380 266L750 295L400 312Z"/></svg>',
          });
        });
        await phone(context.request).push(story.records);
        await addText(
          context.request,
          story,
          paragraphs(8) +
            '<figure><img alt="Sea ice" ' +
            (variant === "known" ? 'width="900" height="400"' : "") +
            ' src="https://images.example/ice"></figure><h2>' +
            anchor +
            "</h2>" +
            "<p>We heard it before we saw it. A low, steady crackle carried across the water like the sound of rain on a tin roof.</p><p>By noon we had reached the last band of sea ice. Our wake split the surface into two long strips of blue.</p><h2>Notes from the crossing</h2>" +
            paragraphs(18),
        );
        await phone(context.request, "arctic-reading").push([
          {
            key: "session/position/" + story.id + "/iphone",
            value: JSON.stringify({
              index: 9,
              anchor,
              fraction: 0,
              progress: 0.3,
              savedAt: Date.now(),
            }),
          },
        ]);
        await page.goto("/");
        await page.locator(".shelf-resume").first().click();
        const heading = page.locator(".study-sheet h2").first();
        const top = () =>
          heading.evaluate((node) => node.getBoundingClientRect().top);
        await expect
          .poll(async () => Math.abs((await top()) - 64))
          .toBeLessThan(2);
        const image = page.locator(".study-sheet .prose img");
        const reserved = (await image.boundingBox())!.height;
        if (variant === "input") {
          await page.keyboard.press("PageDown");
          await expect.poll(top).toBeLessThan(-200);
        }
        if (variant === "jump") await page.evaluate(() => scrollBy(0, 420));
        if (capture) await page.waitForTimeout(1550);
        await page.exposeFunction("releaseImage", release);
        const samples = await heading.evaluate(async (node) => {
          const image = document.querySelector<HTMLImageElement>(
            ".study-sheet .prose img",
          )!;
          const y = () => node.getBoundingClientRect().top;
          const samples = [y()];
          await (
            window as unknown as { releaseImage: () => Promise<void> }
          ).releaseImage();
          let complete = 0;
          while (complete < 4) {
            await new Promise(requestAnimationFrame);
            samples.push(y());
            if (image.complete) complete++;
          }
          return samples;
        });
        const before = samples[0];
        const after = samples[samples.length - 1];
        const drift = Math.max(...samples) - Math.min(...samples);
        await expect(image).not.toHaveClass(/pending-figure/);
        const loaded = (await image.boundingBox())!.height;
        if (capture)
          console.log(
            JSON.stringify({
              browserName,
              width,
              variant,
              reserved,
              loaded,
              before,
              after,
              drift,
            }),
          );
        if (variant === "legacy") {
          // Allow the real 400ms checkpoint debounce to fire. Neither the
          // persisted records nor the outbox should contain a browser edit.
          await page.waitForTimeout(550);
          const { origins } = await context.storageState({ indexedDB: true });
          // Playwright's storageState return type omits the optional stores.
          type Store = {
            name: string;
            records: { value?: { key?: string } }[];
          };
          const keys = (origins as { indexedDB?: { stores: Store[] }[] }[])
            .flatMap((o) => o.indexedDB ?? [])
            .flatMap((db) => db.stores)
            .filter((s) => s.name === "outbox" || s.name === "records")
            .flatMap((s) => s.records.map((r) => r.value?.key))
            .filter((k) => k?.startsWith("session/position/"));
          expect(keys).toEqual(["session/position/" + story.id + "/iphone"]);
        }
        if (capture) {
          await page.waitForTimeout(variant === "legacy" ? 1200 : 1750);
          const video = page.video()!;
          await page.close();
          await video.saveAs(
            capture + "-" + browserName + "-" + width + "-" + variant + ".webm",
          );
        }
        if (variant === "input" || variant === "jump")
          expect(after).toBeLessThan(-120);
        else expect(drift).toBeLessThan(2);
        if (variant === "known")
          expect(Math.abs(loaded - reserved)).toBeLessThan(2);
        else expect(reserved).toBeGreaterThan(100);
        if (variant === "error") expect(loaded).toBeLessThan(80);
      });
    }
  });
}
