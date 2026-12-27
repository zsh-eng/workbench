import type { BrowserContext, Page } from "@playwright/test";
import { mockApi } from "../helpers/mock-api";

export async function deviceHistory(page: Page, now = Date.now()) {
  await page.addInitScript(() => {
    localStorage.setItem("reader-debug-enabled-v1", "false");
    Object.defineProperty(navigator, "userAgent", {
      value: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X)",
    });
  });
  const ago = (days: number) => new Date(now - days * 86400000).toISOString();
  const devices = [
    {
      clientId: "pc",
      os: "Windows",
      browser: "Edge",
      deviceType: "desktop",
      lastActiveAt: ago(36),
    },
    {
      clientId: "android",
      os: "Android",
      browser: "Chrome",
      deviceType: "mobile",
      lastActiveAt: ago(18),
    },
    {
      clientId: "mac",
      os: "macOS",
      browser: "Chrome",
      deviceType: "desktop",
      lastActiveAt: ago(3 / 24),
    },
    {
      clientId: "ipad",
      os: "iOS",
      browser: "Mobile Safari",
      deviceType: "tablet",
      lastActiveAt: ago(1),
    },
    {
      clientId: "safari",
      os: "macOS",
      browser: "Safari",
      deviceType: "desktop",
      lastActiveAt: ago(68),
    },
    {
      clientId: "phone",
      os: "iOS",
      browser: "Mobile Safari",
      deviceType: "mobile",
      lastActiveAt: ago(131),
    },
    {
      clientId: "linux",
      os: "Linux",
      browser: "Firefox",
      deviceType: "desktop",
      lastActiveAt: ago(230),
    },
  ];
  await page.route("**/api/devices", (route) =>
    route.fulfill({
      json: {
        devices: [
          ...devices,
          {
            clientId: route.request().headers()["x-device-id"],
            os: "iOS",
            browser: "Mobile Safari",
            deviceType: "mobile",
            lastActiveAt: ago(0),
          },
        ],
      },
    }),
  );
  await page.route("**/api/sessions", (route) =>
    route.fulfill({
      json: {
        sessions: [
          {
            id: "B",
            browser: { name: "Chrome", version: "139" },
            os: { name: "macOS", version: "15.6" },
            deviceType: "desktop",
            createdAt: ago(4),
            updatedAt: ago(3 / 24),
            isCurrent: false,
          },
          {
            id: "A",
            browser: { name: "Safari", version: "18.5" },
            os: { name: "iOS", version: "18.5" },
            deviceType: "mobile",
            createdAt: ago(3),
            updatedAt: ago(0),
            isCurrent: true,
          },
          {
            id: "C",
            browser: { name: "Safari", version: "18.4" },
            os: { name: "iPadOS", version: "18.4" },
            deviceType: "tablet",
            createdAt: ago(6),
            updatedAt: ago(1),
            isCurrent: false,
          },
        ],
      },
    }),
  );
  return devices;
}

export default async function devices({ page, context }: { page: Page; context: BrowserContext }) {
  await mockApi(context, true);
  await deviceHistory(page);
}
