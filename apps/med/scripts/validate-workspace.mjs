// Exercise the default window before opening the full Git and vault workspace.
// Reload with a real URL so the hosts, cookies and browser history stay in play.
export async function openClassic(page, path = "/") {
  await page.getByRole("button", { name: "Open command palette", exact: true }).waitFor();
  if (path.startsWith("/review/") || path.startsWith("/r/")) {
    await page.locator('button[aria-label="Review"][aria-pressed="true"]').waitFor();
  }
  await page.goto(new URL(path + "?view=classic", page.url()).href);
}
