import { expect } from "@playwright/test";
import { button, test } from "./steps";
import {
  create,
  editing,
  input,
  journal,
  rows,
  send,
  stageJetty,
  destination,
  track,
  browse,
} from "./journal-steps";

test("reply preserves a staged photo and caption, follows across filters and quotes the original version", async ({
  app,
}) => {
  await journal(app);
  const original = "An early crossing";
  const caption = "The view from the landing";
  await send(app, original);
  await input(app).fill(caption);
  await stageJetty(app);
  const actions = rows(app).first().getByRole("button", { name: "Entry actions" });
  await actions.click();
  await button(app, "Reply").click();
  await expect(input(app)).toBeFocused();
  await expect(input(app)).toHaveValue(caption);
  const preview = app.locator("[data-composer]").getByRole("status");
  await expect(preview).toContainText(original);
  await button(app, "Cancel reply").click();
  await expect(preview).toHaveCount(0);
  await expect(button(app, "Remove photo")).toBeVisible();
  await expect(input(app)).toHaveValue(caption);
  await actions.click();
  await button(app, "Reply").click();
  await expect(preview).toContainText(original);
  await destination(app, "Notes").click();
  await app.reload();
  await journal(app);
  await expect(preview).toContainText(original);
  await expect(input(app)).toHaveValue(caption);
  await expect(button(app, "Remove photo")).toBeVisible();
  await button(app, "Send message").click();
  await expect(preview).toHaveCount(0);
  const quote = button(app, "Go to original entry");
  await expect(quote).toHaveText(original);
  await expect(rows(app).last()).toContainText(caption);
  await browse(app, "Photos");
  await expect(rows(app)).toHaveCount(1);
  await quote.click();
  await expect(rows(app)).toHaveCount(2);
  await expect(rows(app).first()).toBeInViewport();
  await track(app);
  await editing(app).fill("An afternoon crossing");
  await button(app, "Save edit").click();
  await expect(rows(app).first()).toContainText("An afternoon crossing");
  await expect(quote).toHaveText(original);
  await send(app, "A separate thought");
  await expect(quote).toHaveCount(1);
});

test("reply from Documents resumes the parked message and never changes an active edit", async ({
  app,
}) => {
  await journal(app);
  await send(app, "First");
  await input(app).fill("Parked draft");
  await create(app, "Tide tables", "Readings from the pier.");
  await browse(app, "Documents");
  await expect(rows(app)).toHaveCount(1);
  await button(app, "Entry actions").click();
  await button(app, "Reply").click();
  await expect(input(app)).toBeFocused();
  await expect(input(app)).toHaveValue("Parked draft");
  await expect(app.locator("[data-composer]")).toContainText("Tide tables");
  await expect(rows(app)).toHaveCount(2);
  await track(app);
  await editing(app).fill("Changed first message");
  await rows(app).last().getByRole("button", { name: "Entry actions" }).click();
  await expect(button(app, "Edit document")).toBeVisible();
  await expect(button(app, "Reply")).toHaveCount(0);
  await button(app, "Close").click();
  await expect(editing(app)).toHaveValue("Changed first message");
  await button(app, "Save edit").click();
  await expect(input(app)).toHaveValue("Parked draft");
  await expect(app.locator("[data-composer]")).toContainText("Tide tables");
  await input(app).press("Escape");
  await expect(button(app, "Cancel reply")).toHaveCount(0);
  await expect(input(app)).toHaveValue("Parked draft");
});
