import type { Annotation } from "./annotations";

// Both library views sort articles by their latest matching mark and
// keep passages in the order they occur in the article.
export function groupHighlights<A extends { url: string; title: string }>(
  annotations: Annotation[],
  articles: A[],
  search: string,
) {
  const byURL = new Map(articles.map((a) => [a.url, a]));
  const groups = new Map<string, Annotation[]>();
  for (const item of annotations) {
    if (search) {
      const title = byURL.get(item.articleURL)?.title ?? "";
      const text = [item.quote?.exact, item.note, title, item.articleURL].join(
        "\n",
      );
      if (!text.toLowerCase().includes(search)) continue;
    }
    const group = groups.get(item.articleURL);
    if (group) group.push(item);
    else groups.set(item.articleURL, [item]);
  }
  return [...groups]
    .map(([url, items]) => ({
      url,
      article: byURL.get(url),
      items: items.sort(
        (a, b) => (a.quote?.start ?? -1) - (b.quote?.start ?? -1),
      ),
      latest: Math.max(...items.map((item) => item.updatedAt)),
    }))
    .sort((a, b) => b.latest - a.latest);
}
