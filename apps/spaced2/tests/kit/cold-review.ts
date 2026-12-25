import type { Page } from "playwright";
import firstCard from "./review-first-card.ts";

// Keep the seeded collection, but force a network load of the production
// assets on each reload. Chromium's network settings apply to the page
// target. This measures the first card, not service worker installation.
const configured = new WeakSet<Page>();
export default async function coldReview({ page }: { page: Page }) {
  if (!configured.has(page)) {
    const session = await page.context().newCDPSession(page);
    await session.send("Network.enable");
    await session.send("Network.setBypassServiceWorker", { bypass: true });
    await session.send("Network.setCacheDisabled", { cacheDisabled: true });
    await session.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 80,
      downloadThroughput: 5_000_000 / 8,
      uploadThroughput: 1_000_000 / 8,
    });
    configured.add(page);
  }
  return firstCard({ page });
}
