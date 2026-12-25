import type { Page } from "@playwright/test";
import bookArrival from "./book-arrival";

// Hold the actual texture request, leaving the import and canvas code untouched.
export async function holdJacket(page: Page) {
  let release!: () => void;
  const blocked = new Promise<void>((resolve) => {
    release = resolve;
  });
  await page.route("**/cloth.webp", async (route) => {
    await blocked;
    await route.continue();
  });
  return release;
}

export default async function slowArrival({ page }: { page: Page }) {
  const release = await holdJacket(page);
  const arrival = bookArrival({ page });
  try {
    await page.locator('[data-arrival-sheet="waiting"]').waitFor({ timeout: 5000 });
    await page.waitForTimeout(1100);
  } finally {
    release();
  }
  await arrival;
}
