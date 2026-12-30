import type { Page } from "@playwright/test";
// Agent-kit --before fixture. Use only in a clean test profile on loopback.
export default async function setup({ page, baseURL }: { page: Page; baseURL: string }) {
  const target = new URL(baseURL);
  if (!["127.0.0.1", "localhost", "[::1]"].includes(target.hostname))
    throw Error("Use a local test build.");
  await page.goto(baseURL + "/");
  await page.locator(".cm-content").first().waitFor();
  await page.locator("#pick-files").evaluate((node) => {
    const inbox = new DataTransfer();
    for (let i = 1; i <= 4096; i++) {
      const title = "Sounding " + i;
      inbox.items.add(
        new File(
          [
            "# " +
              title +
              "\n\nA recording from the north shore. Wind from the sea, and a distant gull.\n",
          ],
          title + ".md",
          { type: "text/markdown", lastModified: 1700000000000 + i },
        ),
      );
    }
    (node as HTMLInputElement).files = inbox.files;
    node.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('[aria-live="polite"]')).some((n) =>
        (n.textContent ?? "").replace(/[^0-9a-z]/gi, "").includes("4096filesimported"),
      ),
    null,
    { timeout: 25000 },
  );
  await page.waitForFunction(() => document.querySelector("[role=tree]")!.scrollHeight > 110000);
}
