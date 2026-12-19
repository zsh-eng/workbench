import { normalizePublishedDate } from "@workbench/arctic-links";
import { prepareDocumentForDefuddle } from "@workbench/arctic-links/templates";
import { notFree } from "./paywall";

/**
 * Reader text from a whole page, with the same Defuddle version as the phone
 * app. Loads on demand. `paywalled` is the page's own word that it is not
 * free to read (src/paywall.ts). When `xPayload` is supplied (FxTwitter JSON
 * from `/api/arctic/page`), Defuddle's async X renderer extracts the article.
 */
export async function extractPage(
  html: string,
  url: string,
  xPayload?: string,
) {
  const { default: Defuddle } = await import("defuddle");
  if (xPayload) {
    const doc = document.implementation.createHTMLDocument("");
    const result = await new Defuddle(doc, {
      url,
      useAsync: true,
      fetch: (async () =>
        new Response(xPayload, {
          status: 200,
          headers: { "Content-Type": "application/json" },
        })) as unknown as typeof fetch,
    }).parseAsync();
    return {
      body: result.content,
      byline: result.author || undefined,
      title: result.title,
      published: normalizePublishedDate(result.published),
      paywalled: false,
    };
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  const base = doc.createElement("base");
  base.href = url;
  doc.head.prepend(base);
  const prepared = prepareDocumentForDefuddle(doc, url);
  const result = new Defuddle(doc, {
    url,
    useAsync: false,
    ...(prepared.contentSelector
      ? { contentSelector: prepared.contentSelector }
      : {}),
  }).parse();
  return {
    body: result.content,
    byline: result.author || prepared.metadata?.author || undefined,
    title: result.title || prepared.metadata?.title || "",
    published: normalizePublishedDate(
      result.published || prepared.metadata?.published,
    ),
    paywalled: notFree(result.schemaOrgData),
  };
}
