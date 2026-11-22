import {
  expect,
  test,
  waitForSheet,
  waitForSheetToRest,
} from "./helpers/fixtures";

// Design ideas → Reviews, "Rate as you finish": five stars in halves, a
// line kept from the book's highlights, and a few words.
test.use({
  viewport: { width: 390, height: 844 },
  isMobile: true,
  hasTouch: true,
});

test("a tap rates in halves, a highlight is kept, and Save says the rating", async ({
  page,
}) => {
  await page.goto("/debug/ideas/reviews?view=finish");
  const stars = page.getByRole("slider", { name: /^Your rating of / });
  await expect(stars).toHaveAttribute("aria-valuetext", "Not rated");
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(save).toBeDisabled();
  // Nothing to write until there is a rating.
  const words = page.getByRole("textbox", { name: "Your review" });
  await expect(words).not.toBeInViewport();

  const box = (await stars.boundingBox())!;
  const star = box.width / 5;
  // The right half of the fourth star, then the left half of the third.
  await page.touchscreen.tap(box.x + star * 3.75, box.y + box.height / 2);
  await expect(stars).toHaveAttribute("aria-valuetext", "4 out of 5 stars");
  await expect(page.getByText("Really liked it")).toBeVisible();
  await page.touchscreen.tap(box.x + star * 2.25, box.y + box.height / 2);
  await expect(stars).toHaveAttribute("aria-valuetext", "2½ out of 5 stars");
  await stars.press("ArrowRight");
  await expect(stars).toHaveAttribute("aria-valuetext", "3 out of 5 stars");

  // One highlight at a time is kept, and a second tap lets it go.
  const mad = page.getByRole("button", { name: /mad here/ });
  const curious = page.getByRole("button", { name: /Curiouser/ });
  await mad.tap();
  await expect(mad).toHaveAttribute("aria-pressed", "true");
  await curious.tap();
  await expect(curious).toHaveAttribute("aria-pressed", "true");
  await expect(mad).toHaveAttribute("aria-pressed", "false");
  await curious.tap();
  await expect(curious).toHaveAttribute("aria-pressed", "false");

  // The field's focus ring is drawn whole: it is inside the field.
  await words.focus();
  const ring = await words.evaluate(
    (field) => getComputedStyle(field).boxShadow,
  );
  expect(ring).toContain("inset");

  // The sheet grew to hold the cards and the field; tap once it rests.
  await waitForSheetToRest(await waitForSheet(page, "Rate this book"));
  await save.tap();
  await expect(page.getByText("Rated 3 stars.")).toBeVisible();
});
