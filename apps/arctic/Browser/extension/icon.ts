// Regenerate the PNG when the shelf silhouette changes.
// Run under the heavy lock with the app's Playwright Chromium installed.
import { chromium } from "playwright";
import { horizon } from "../src/typography/ArcticMark";
const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 128, height: 128 } });
  await page.setContent(
    `<svg style="position:fixed;inset:0" viewBox="0 0 36 36"><rect width="36" height="36" fill="#f3f8fc" rx="9"/><path fill="#285f81" transform="translate(3.6 5.8) scale(.8)" d="${horizon}"/></svg>`,
  );
  await page.screenshot({ path: import.meta.dir + "/icon.png", omitBackground: true });
} finally {
  await browser.close();
}
