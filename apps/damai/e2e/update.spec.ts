import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { addNote, editor, key, open } from "./steps";

// The actual generated precache and two distinct worker scripts. Browser
// request interception cannot reliably see a service worker update fetch.
async function releases(baseURL: string) {
  const worker = await readFile("dist/sw.js", "utf8");
  let version = 1;
  const activated: string[] = [];
  const server = createServer((req, res) => {
    const path = req.url ?? "/";
    if (path.startsWith("/activated/")) {
      activated.push(path);
      res.end("ok");
    } else if (path === "/sw.js") {
      res.setHeader("Cache-Control", "no-store");
      res.setHeader("Content-Type", "text/javascript");
      res.end(
        worker +
          '\nself.addEventListener("activate", e => e.waitUntil(fetch("/activated/' +
          version +
          '")));\n',
      );
    } else if (!path.startsWith("/") || path.startsWith("//") || path.includes("\\")) {
      res.writeHead(404).end();
    } else {
      // Serve the same built assets as the rest of the suite on a private origin.
      void fetch(baseURL + path)
        .then(async (response) => {
          const bytes = Buffer.from(await response.arrayBuffer());
          res.writeHead(response.status, {
            "Content-Type": response.headers.get("content-type") ?? "application/octet-stream",
          });
          res.end(bytes);
        })
        .catch(() => res.writeHead(500).end());
    }
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return {
    url: "http://127.0.0.1:" + (server.address() as AddressInfo).port,
    publish() {
      version++;
    },
    activated,
    close() {
      server.close();
      server.closeAllConnections();
    },
  };
}

test("an update waits for both windows, including a live composition, then opens the saved note", async ({
  baseURL,
  page,
  context,
}) => {
  const site = await releases(baseURL!);
  const second = await context.newPage();
  try {
    await page.goto(site.url);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
    });
    expect((await page.reload())?.fromServiceWorker()).toBe(true);
    await expect(editor(page)).toBeVisible();
    await second.goto(site.url);
    await expect(editor(second)).toBeVisible();
    await addNote(second, "Seashells", "Tide");
    await editor(second).dispatchEvent("compositionstart");
    site.publish();
    await page.evaluate(async () => {
      await (await navigator.serviceWorker.ready).update();
    });
    await expect
      .poll(() => page.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting))
      .toBe(true);
    await expect(page.getByText(/Update ready/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Update", exact: true })).toHaveCount(0);
    await page.close();
    await expect(editor(second)).toBeFocused();
    expect(await second.evaluate(async () => !!(await navigator.serviceWorker.ready).waiting)).toBe(
      true,
    );
    expect(site.activated).toEqual(["/activated/1"]);
    await editor(second).dispatchEvent("compositionend");
    await second.keyboard.insertText(" pools");
    await key(second, "Mod+s");
    await expect(editor(second)).toHaveText("Tide pools");
    await second.close();
    await expect.poll(() => site.activated).toEqual(["/activated/1", "/activated/2"]);
    const fresh = await context.newPage();
    expect((await fresh.goto(site.url))?.fromServiceWorker()).toBe(true);
    await expect(editor(fresh)).toBeVisible();
    await open(fresh, "Seashells");
    await expect(editor(fresh)).toHaveText("Tide pools");
  } finally {
    site.close();
  }
});
