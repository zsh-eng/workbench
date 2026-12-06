/**
 * The paywall-preview rule of every reader of article text: `wb arctic`
 * (scripts/text.ts, with server/extractor.ts) and this app's background
 * fetch (src/fetch-text.ts). Text under 400 words from a site on the phone's
 * Unwall list, or from a page marked `isAccessibleForFree: false`, is the
 * publisher's teaser, not the article. No Node or DOM here, so all of them
 * load it.
 */

/** Unwall shows the publisher's teaser when it cannot open a page: 200–250 words. */
export const UNWALL_MIN_WORDS = 400;

let domains: Promise<string[]> | undefined;

/** As the phone routes links (Sources/ArticleBrowser.swift): a host on its Unwall list. */
export async function onUnwallList(url: string) {
  // Loaded on demand: the list is 27 kB.
  domains ??= import("../../Resources/unwall-domains.json").then(
    (list) => list.default,
  );
  const list = await domains;
  const host = new URL(url).hostname.toLowerCase();
  return list.some((domain) => host === domain || host.endsWith(`.${domain}`));
}

/** Paywalled news sites mark their articles `isAccessibleForFree: false` in JSON-LD. */
export function notFree(data: unknown): boolean {
  if (Array.isArray(data)) return data.some(notFree);
  if (!data || typeof data !== "object") return false;
  const item = data as Record<string, unknown>;
  const free = item.isAccessibleForFree;
  return (
    free === false ||
    (typeof free === "string" && free.toLowerCase() === "false") ||
    notFree(item["@graph"]) ||
    notFree(item.hasPart)
  );
}

/** Whether text of this length, from a listed or not-free page, is only its teaser. */
export const isTeaser = (paywalled: boolean, words: number) =>
  paywalled && words < UNWALL_MIN_WORDS;
