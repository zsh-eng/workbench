import type { BrowserContext, Page } from "@playwright/test";
import signedOut from "./signed-out";

/** Use with book-imprint to compare a pocket edition, square and landscape. */
export default async function bindingSamples(kit: { page: Page; context: BrowserContext }) {
  await signedOut(kit);
  await kit.page.goto("/");
  await kit.page.evaluate(async () => {
    const service = "/src/lib/book-service.ts";
    const samples = "/src/features/design/screens/frame/books.ts";
    const arrivals = "/src/features/design/screens/frame/arrivals.ts";
    const { addBookFromFile } = await import(service);
    const { sampleEpub, SAMPLE_TEXTS } = await import(samples);
    const { coverPng } = await import(arrivals);
    for (const [id, title, author, width, paper] of [
      ["walden", "Walden", "Henry David Thoreau", 150, "#3e5138"],
      ["middlemarch", "Middlemarch", "George Eliot", 300, "#8c3222"],
      ["moby", "Moby-Dick", "Herman Melville", 420, "#172c48"],
    ] as const) {
      const text = SAMPLE_TEXTS.find((item: { id: string }) => item.id === id);
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="300">
        <rect width="100%" height="100%" fill="${paper}"/>
        <rect x="10" y="10" width="${width - 20}" height="280" stroke="#f9d599" fill="none"/>
        <g font-family="Georgia, serif" fill="#f9d599" text-anchor="middle">
          <text x="50%" y="56" font-size="24">¶</text>
          <text x="50%" y="136" font-size="${width / 7}">${title}</text>
          <text x="50%" y="246" font-size="${width / 18}">${author}</text>
        </g></svg>`;
      const png = await coverPng("data:image/svg+xml," + encodeURIComponent(svg));
      const epub = sampleEpub(text, { title, author }, png);
      await addBookFromFile(new File([epub], id + ".epub", { type: epub.type }));
    }
  });
}
