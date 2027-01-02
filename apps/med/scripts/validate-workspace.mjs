// Exercise the default window before opening the full Git and vault workspace.
// Reload with a real URL so the hosts, cookies and browser history stay in play.
export async function openClassic(page, path = "/") {
  await page.locator('[data-slot="med-v2-app"]').waitFor();
  if (path.startsWith("/review/") || path.startsWith("/r/")) {
    await page.locator('[role="tab"][data-kind="review"][aria-selected="true"]').waitFor();
  }
  await page.goto(new URL(path + "?view=classic", page.url()).href);
}
