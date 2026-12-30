// A review can change while a comment is still in the reader's hands.
// Change the next *read* of the demo's own patch without writing a review.
import { startOnLine } from "./validate-diff-comments.mjs";
export async function recovery({ page, check, row, requests, count }) {
  page.setDefaultTimeout(7000);
  const first = row("Forgiving station search");
  await first.click();
  await first.focus();
  await page.keyboard.press("Alt+1");
  const view = page.locator('[data-slot="review-file"] [data-slot="document-view"]');
  const file = view.locator('[data-slot="diff-file"]').first();
  const line = file.locator('[data-line][data-line-type="change-addition"]').first();
  await line.waitFor();
  const path = await file.getAttribute("data-diff-file");
  const target = requests.findLast(
    (r) => r.path.endsWith("/review") && r.path.includes("/targets/"),
  ).path;
  const review = target.split("/targets/")[0];
  const field = view.locator('[data-slot="comment-draft"] input');
  const discard = view.getByRole("button", { name: "Discard comment draft" });
  const submit = view.getByRole("button", { name: "Add the comment" });
  const message = "Check the ordering of these steps.";
  await startOnLine(file, line);
  await field.fill(message);
  const away = async () => {
    await row("Daylight saving times").click();
    await field.waitFor({ state: "detached" });
  };
  await away();
  await page.route("**" + target, async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    const patch = [
      "diff --git a/" + path + " b/" + path,
      "--- a/" + path,
      "+++ b/" + path,
      "@@ -900 +900 @@",
      "-before",
      "+after",
      "",
    ].join("\n");
    await route.fulfill({ response, json: { ...result, patch } });
  });
  await first.click();
  await file.locator('[data-line="900"]').first().waitFor();
  await field.waitFor();
  await field.press("Enter");
  check(
    "a draft on a missing hunk remains readable and cannot send",
    (await field.inputValue()) === message && (await submit.isDisabled()),
  );
  await away();
  await page.route("**" + review + "/file", async (route) => {
    const response = await route.fetch();
    const result = await response.json();
    await route.fulfill({
      response,
      json: {
        ...result,
        text: "# Shorter review\n\nNo changes here.\n",
        version: result.version + 1,
      },
    });
  });
  await first.click();
  await view.getByRole("heading", { name: "Shorter review" }).waitFor();
  await field.waitFor();
  check(
    "a removed file keeps its quote and comment",
    (await field.inputValue()) === message &&
      (await submit.isDisabled()) &&
      (await file.innerText()).includes(path),
  );
  await discard.click();
  check("discard works without Escape", (await field.count()) === 0);
  await page.unroute("**" + target);
  await page.unroute("**" + review + "/file");
  await away();
  await first.click();
  await line.waitFor();
  await startOnLine(file, line);
  await field.fill("A fresh comment");
  check("a new line accepts a fresh draft", await submit.isEnabled());
  await discard.click();
  check(
    "no comment was written",
    count((r) => r.method === "POST" && r.path.endsWith("/file")) === 0,
  );
}
