// An actual unpacked build in a throwaway Chromium profile. No additional
// publisher permissions, no real account and no changes to the default browser.
import { chromium } from "playwright";
import { api, web, stack } from "./local.mjs";
const test = process.argv.includes("--smoke");
const { folder, close } = await stack(undefined, { temporary: true });
let browser;
try {
  browser = await chromium.launchPersistentContext("", {
    channel: "chromium",
    headless: test,
    viewport: null,
    args: ["--disable-extensions-except=" + folder, "--load-extension=" + folder],
  });
  const shelf = browser.pages()[0];
  const worker =
    browser.serviceWorkers()[0] ??
    (await browser.waitForEvent("serviceworker", { timeout: 12000 }));
  const response = await browser.request.post(api + "/api/auth/sign-up/email", {
    headers: { Origin: web },
    data: {
      name: "Arctic preview",
      email: crypto.randomUUID() + "@example.test",
      password: crypto.randomUUID(),
    },
  });
  if (!response.ok()) throw Error("Could not start the local test account.");
  await shelf.goto(web + "/shelf");
  await shelf.locator(".shelf-main").waitFor();
  await worker.evaluate(async () => {
    const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["connect.js"] });
  });
  await shelf.getByText("Connected to Arctic", { exact: true }).waitFor({ timeout: 15000 });
  const commands = await worker.evaluate(() => chrome.commands.getAll());
  const shortcut = commands.find((c) => c.name === "_execute_action")?.shortcut;
  console.log("Arctic connected. Save from Extensions → Arctic", shortcut ? "or " + shortcut : "");
  console.log("Close the preview browser to discard the test account, saves and notes.");
  if (!test) {
    const paper = await browser.newPage();
    await paper
      .goto(
        "https://www.theguardian.com/environment/2025/feb/03/greenland-ice-sheet-cracking-study",
        {
          waitUntil: "commit",
        },
      )
      .catch(() => console.log("Open any public article in the second tab."));
    await browser.waitForEvent("close", { timeout: 0 });
  }
} finally {
  await browser?.close().catch(() => {});
  await close();
}
