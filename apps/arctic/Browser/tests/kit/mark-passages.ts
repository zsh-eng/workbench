import { expect, type BrowserContext } from "@playwright/test";

// Mark three excerpts through the reader in a fresh private preview.
export default async function ({
  context,
  baseURL,
}: {
  context: BrowserContext;
  baseURL: string;
}) {
  const page = await context.newPage();
  for (const index of [1, 0]) {
    await page.goto(baseURL + "/library.html");
    await page.locator(".shelf-row .shelf-link").nth(index).tap();
    await page.locator(".prose p").first().waitFor();
    for (const colour of index ? ["blue"] : ["sage", "rose"]) {
      await page.locator(".prose").evaluate((el, colour) => {
        const all = Array.from(el.querySelectorAll("p")).filter(
          (p) =>
            p.childNodes.length === 1 &&
            p.firstChild instanceof Text &&
            p.textContent.length > 130 &&
            p.textContent.length < 400,
        );
        const candidates = all.flatMap((p) =>
          Array.from(
            new Intl.Segmenter("en", { granularity: "sentence" }).segment(
              p.textContent,
            ),
          )
            .filter((s) => s.segment.length > 48 && s.segment.length < 136)
            .map((s) => ({ p, s })),
        );
        // Start after a short introductory clause, so the sentence and
        // paragraph controls each reveal more of the source.
        const lead = candidates.findIndex(({ s }) =>
          /^[^,]{8,32}, .{45,}/.test(s.segment),
        );
        if (colour !== "blue" && (lead < 0 || lead + 1 >= candidates.length))
          throw Error(
            "Choose a first article with a short introductory clause and another sentence.",
          );
        const { p, s } =
          candidates[
            colour === "blue" ? 0 : colour === "rose" ? lead + 1 : lead
          ]!;
        p.scrollIntoView({ block: "center" });
        const node = p.firstChild!;
        const r = document.createRange();
        r.setStart(
          node,
          s.index + (colour === "sage" ? s.segment.indexOf(", ") + 2 : 0),
        );
        r.setEnd(node, s.index + s.segment.trimEnd().length);
        getSelection()!.removeAllRanges();
        getSelection()!.addRange(r);
      }, colour);
      await page
        .getByRole("button", { name: "Highlight " + colour, exact: true })
        .tap();
      await expect(
        page.locator('.arctic-ink[style*="--hl-ink-' + colour + '"]').first(),
      ).toBeAttached();
    }
  }
  await page.close();
}
