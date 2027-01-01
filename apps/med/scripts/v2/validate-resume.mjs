import { randomUUID } from "node:crypto";
import { readFile, writeFile, utimes } from "node:fs/promises";
import { dirname, join } from "node:path";

// An older transcript from a local CLI, missing from Recent and never opened
// in Med. Everything here lives inside the disposable world.
export async function resumeThreads({ page, world, check, dialog, count, out, row }) {
  const source = world.sessions.glossary;
  const id = randomUUID();
  const path = join(dirname(source.path), id + ".jsonl");
  const title = "Check the autumn crossing";
  const copy = (await readFile(source.path, "utf8"))
    .replaceAll(source.id, id)
    .replace("Add a short glossary to the README", "Verify the autumn sailing window");
  await writeFile(
    path,
    copy +
      "\n" +
      JSON.stringify({ type: "custom-title", customTitle: title, sessionId: id }) +
      "\n",
  );
  const then = new Date(Date.now() - 45 * 86_400_000);
  await utimes(path, then, then);
  const key = (name) => page.keyboard.press(name);
  const field = dialog.getByRole("combobox");
  const option = dialog.getByRole("option").filter({ hasText: title });
  // A single result sits against both bottom corners. Measure the actual
  // border boxes so a padding, border or theme change cannot break the fit.
  const checkCorners = async (size) => {
    await dialog.getByRole("option").nth(1).waitFor({ state: "hidden", timeout: 4000 });
    const aligned = await option.evaluate((row) => {
      const shell = row.closest('[role="dialog"]');
      const a = shell.getBoundingClientRect();
      const b = row.getBoundingClientRect();
      const outer = getComputedStyle(shell);
      const inner = getComputedStyle(row);
      const left =
        parseFloat(outer.borderBottomLeftRadius) - parseFloat(inner.borderBottomLeftRadius);
      const right =
        parseFloat(outer.borderBottomRightRadius) - parseFloat(inner.borderBottomRightRadius);
      const near = (x, y) => Math.abs(x - y) < 0.1;
      return (
        near(b.left - a.left, left) &&
        near(a.right - b.right, right) &&
        near(a.bottom - b.bottom, left) &&
        near(a.bottom - b.bottom, right)
      );
    });
    check(`${size} result and palette share their bottom corner centers`, aligned);
  };
  const finds = () => count((r) => r.path === "/api/sessions/find");
  const adopts = () => count((r) => r.path === "/api/sessions/adopt");
  const enter = async () => {
    await key("Meta+k");
    await field.fill("resume thread");
    await key("Tab");
    await dialog.getByRole("combobox", { name: "Resume thread" }).waitFor({ timeout: 4000 });
  };
  check("the ordinary thread list doesn't scan all transcripts", finds() === 0);
  await enter();
  await option.waitFor({ timeout: 8000 });
  check(
    "an older session shows project, agent and activity",
    /Claude Code.*tide.*1 mo ago/s.test(await option.innerText()),
  );
  await field.fill("autumn");
  await checkCorners("Desktop");
  await page.screenshot({ path: join(out, "resume-desktop.png"), scale: "css" });
  await field.fill("nothing matches these words");
  await dialog.getByText("No local sessions match", { exact: false }).waitFor({ timeout: 4000 });
  await field.fill("");
  await key("Backspace");
  check("Backspace returns to commands", (await field.getAttribute("aria-label")) === "Commands");
  await key("Escape");
  check("searching and dismissing never keeps a session", adopts() === 0);
  await enter();
  await field.fill("claude tide autumn");
  await option.waitFor({ timeout: 4000 });
  await key("Enter");
  await page
    .getByRole("listbox", { name: "Threads" })
    .getByText(title)
    .first()
    .waitFor({ timeout: 6000 });
  const text = page.getByText("Verify the autumn sailing window", { exact: false }).first();
  await text.waitFor({ timeout: 5000 });
  check("Enter keeps the selected thread once", adopts() === 1);
  await row("Forgiving station search").click();
  await text.waitFor({ state: "hidden", timeout: 5000 });
  await page.setViewportSize({ width: 375, height: 740 });
  await enter();
  await field.fill("autumn");
  await option.waitFor({ timeout: 4000 });
  await checkCorners("Phone");
  await page.screenshot({ path: join(out, "resume-phone.png"), scale: "css" });
  check(
    "the phone palette fits",
    await dialog.evaluate((node) => node.getBoundingClientRect().right <= innerWidth),
  );
  await option.click();
  await dialog.waitFor({ state: "hidden" });
  await text.waitFor({ timeout: 6000 });
  check(
    "the phone reuses the same tab",
    adopts() === 1 && count((r) => r.path === "/api/threads/claude-" + id + "/open") === 1,
  );
  // This fixture uses the demo world's fake Claude, which never contacts a provider.
  await page.setViewportSize({ width: 1180, height: 800 });
  await row("Forgiving station search").click();
  await page.getByText("Accents still fail", { exact: false }).first().waitFor({ timeout: 5000 });
  const fork = page.getByRole("button", { name: "Fork from here" }).last();
  await fork.scrollIntoViewIfNeeded({ timeout: 4000 });
  await fork.hover();
  await page.screenshot({ path: join(out, "fork.png"), scale: "css" });
  const [response] = await Promise.all([
    page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === "/api/sessions/claude-" + world.sessions.search.id + "/fork",
      { timeout: 6000 },
    ),
    fork.click({ timeout: 4000 }),
  ]);
  check(
    "a saved Claude reply forks at its transcript message",
    response.ok() && Boolean(response.request().postDataJSON().at),
  );
  const forked = await response.json();
  await row(forked.title).waitFor({ timeout: 6000 });
  check(
    "the fork has a distinct tab",
    forked.id !== "claude-" + world.sessions.search.id &&
      (await row("Forgiving station search").isVisible()),
  );
  check(
    "resuming and forking never send a message",
    count((r) => r.method === "POST" && r.path.endsWith("/messages")) === 0,
  );
}
