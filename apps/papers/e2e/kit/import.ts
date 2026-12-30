import type { Page } from "@playwright/test";
import { samplePDF } from "../sample";

export default async function seed({ page, baseURL }: { page: Page; baseURL: string }) {
  if (!["localhost", "127.0.0.1"].includes(new URL(baseURL).hostname))
    throw Error("Choose a loopback preview.");
  await page.goto(baseURL);
  await page.locator(".lib-head").waitFor();
  await page.locator("#file-input").setInputFiles(
    process.env.PAPERS_KIT_INPUT || {
      name: "Observations.pdf",
      mimeType: "application/pdf",
      buffer: samplePDF(),
    },
    { timeout: 60000 },
  );
  await page.locator(".paper-link").first().waitFor({ timeout: 50000 });
}
