import type { Page } from "playwright";

/** Exercise the real download, thumbnail and live-query paths with local images. */
export async function download(page: Page, i: number) {
  await page.evaluate(async (i) => {
    const path = "/src/lib/images/db.ts";
    const { downloadImageLocally } = await import(path);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="200">
      <rect width="200" height="200" fill="hsl(${175 + i * 19},45%,42%)"/>
      <text x="100" y="125" font-size="72" font-family="sans-serif" text-anchor="middle" fill="white">${i}</text>
    </svg>`;
    await downloadImageLocally(
      "data:image/svg+xml," + encodeURIComponent(svg),
      "Sample " + i,
    );
  }, i);
}

export default async function images({ page }: { page: Page }) {
  await page.getByPlaceholder("Search images...").waitFor();
  for (let i = 1; i <= 3; i++) await download(page, i);
  await page.waitForTimeout(600);
  await page.reload();
  await page.getByAltText("Sample 1").waitFor();
  for (let i = 4; i <= 9; i++) {
    await page.waitForTimeout(340);
    await download(page, i);
  }
  await page.waitForTimeout(800);
}
