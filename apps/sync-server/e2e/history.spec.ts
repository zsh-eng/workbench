import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { waitForLibrary } from "./library";

const api = "http://localhost:" + (process.env.SHARED_API_PORT ?? "8792");
const reader = "http://localhost:" + (process.env.SHARED_APP_PORT ?? "5175");

test("wb seeds a Reader account once, both browsers cache it and deletion propagates", async ({
  page,
  context,
  browser,
}) => {
  const directory = mkdtempSync(join(tmpdir(), "reader-history-"));
  const headers = { Origin: reader };
  const credentials = {
    email: crypto.randomUUID() + "@example.test",
    password: "reader-history-test",
    name: "Journal",
  };
  const request = context.request;
  const other = await browser.newContext({ serviceWorkers: "block" });
  try {
    expect(
      (await request.post(api + "/api/auth/sign-up/email", { headers, data: credentials })).ok(),
    ).toBe(true);
    const grant = await (await request.post(api + "/api/cli/device", { data: {} })).json();
    expect(
      (
        await request.post(api + "/api/cli/approve", {
          headers: { Origin: api },
          data: { user_code: grant.user_code },
        })
      ).ok(),
    ).toBe(true);
    const { access_token } = await (
      await request.post(api + "/api/cli/token", { data: { device_code: grant.device_code } })
    ).json();
    expect(!!access_token).toBe(true);
    const wb = (...args: string[]) =>
      JSON.parse(
        execFileSync(
          "bun",
          [
            "../sync-backup/src/cli.ts",
            ...args,
            "--origin",
            api,
            "--data-dir",
            directory,
            "--json",
          ],
          { encoding: "utf8", env: { ...process.env, WORKBENCH_TOKEN: access_token } },
        ),
      );
    wb("sync", "--namespace", "reader", "--records-only");
    const path = join(directory, "history.json");
    const book = {
      id: "fixture",
      title: "The Harbour",
      author: "An Author",
      cover: null,
      libby: [],
      goodreads: { shelf: "read", dateRead: "2021-04-01", rating: 4, review: "Beautiful ending." },
    };
    // Exercise large cover-heavy uploads with synthetic data when requested.
    const extra = process.env.LARGE_HISTORY
      ? Array.from({ length: 540 }, (_, i) => ({
          ...book,
          id: "cover-" + i,
          title: "Other " + i,
          cover: "data:image/png;base64," + "A".repeat(42000),
          goodreads: {
            ...book.goodreads,
            shelf: "to-read",
            dateRead: null,
            rating: null,
            review: "",
          },
        }))
      : [];
    writeFileSync(path, JSON.stringify({ version: 1, books: [book, ...extra] }));
    const seed = (...flags: string[]) => wb("command", "reader.history", path, ...flags);
    expect(seed().status).toBe("preview");
    expect(seed("--apply").status).toBe("uploaded and verified");
    expect(seed("--apply").status).toBe("already verified");
    expect(
      (
        await other.request.post(api + "/api/auth/sign-in/email", { headers, data: credentials })
      ).ok(),
    ).toBe(true);
    const second = await other.newPage();
    for (const tab of [page, second]) {
      await tab.goto(reader);
      await waitForLibrary(tab, "reader");
      await tab.getByRole("link", { name: "Journal", exact: true }).click();
      await expect(tab.getByRole("button", { name: "View The Harbour" })).toBeVisible();
    }
    const persisted = () =>
      second.evaluate(async () => {
        const module = "/src/data/database.ts";
        const imports = (await import(module)).db.journalImports;
        const record = await imports.get("account");
        const revision = await imports.get("revision");
        return [record?.history?.books[0].title ?? null, revision?.fileId ?? null];
      });
    await other.setOffline(true);
    expect(await persisted()).toEqual(["The Harbour", expect.stringMatching(/^xxh64:/)]);
    await page.getByLabel("Sources", { exact: true }).selectOption("manage");
    await page.getByRole("button", { name: "Remove imported history" }).click();
    await page.getByRole("button", { name: "Remove history", exact: true }).click();
    await expect(page.getByRole("button", { name: "View The Harbour" })).toHaveCount(0);
    await second.getByRole("link", { name: "Library", exact: true }).click();
    await second.getByRole("link", { name: "Journal", exact: true }).click();
    await expect(second.getByRole("button", { name: "View The Harbour" })).toBeVisible();
    await other.setOffline(false);
    await second.reload();
    await waitForLibrary(second, "reader");
    await expect.poll(persisted).toEqual([null, null]);
    await expect(second.getByRole("button", { name: "View The Harbour" })).toHaveCount(0);
    await second.getByLabel("Sources", { exact: true }).selectOption("manage");
    await second.getByLabel("Import history").setInputFiles(path);
    await expect(second.getByRole("button", { name: "View The Harbour" })).toBeVisible();
    await page.reload();
    await waitForLibrary(page, "reader");
    await expect(page.getByRole("button", { name: "View The Harbour" })).toBeVisible();
  } finally {
    await other.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
