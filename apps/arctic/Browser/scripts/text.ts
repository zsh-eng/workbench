/**
 * The text of one article, for `wb arctic save` and `wb arctic text`: the
 * same Defuddle extraction as `scripts/copies.ts --extract`
 * (server/extractor.ts), and with `unwall`, the phone's Unwall route for the
 * sites on its list, as `copies.ts --unwall` reads them. The text is cleaned
 * and counted as `scripts/upload.ts` does; the caller then applies the
 * Article text page's rules (`copyProblem`) against the account's copy.
 */
import { parseHTML } from "linkedom";
import { chromium, type Browser } from "playwright";
import {
  linkTitle,
  normalizePublishedDate,
  readPreview,
  type LinkPreview,
} from "@workbench/arctic-links";
import { Extractor, fromHTML } from "../server/extractor";
import { CHALLENGE, PDF, X_SIGN_IN } from "../server/fetch";
import { cleanByline, tidyArticle } from "../src/content";
import { isTeaser, onUnwallList, UNWALL_MIN_WORDS } from "../src/paywall";

// The paywall rule is shared with the app's background fetch (src/paywall.ts).
export { onUnwallList, UNWALL_MIN_WORDS };

const UNWALL_GLOBAL_STRIP_PARAMS = new Set([
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
]);

const UNWALL_HOST_STRIP_PARAMS: readonly [domain: string, params: Set<string>][] =
  [
    ["nytimes.com", new Set(["unlocked_article_code", "smid"])],
    ["wsj.com", new Set(["mod", "st", "reflink"])],
  ];

/**
 * Removes share, gift, and tracking query parameters before sending a link to
 * unwall.app. NYT gift/share parameters (such as `unlocked_article_code`) cause
 * Unwall's own URL parser to stall instead of loading the archived article.
 */
export function unwallTargetUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    const hostParams = UNWALL_HOST_STRIP_PARAMS.find(
      ([domain]) => host === domain || host.endsWith(`.${domain}`),
    )?.[1];
    for (const key of [...parsed.searchParams.keys()]) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith("utm_") ||
        UNWALL_GLOBAL_STRIP_PARAMS.has(lower) ||
        hostParams?.has(lower)
      ) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    return parsed.href;
  } catch {
    return url;
  }
}

/**
 * The page through unwall.app, as the phone opens a listed site: the HTML of
 * the frame with the most words, without its scripts, after up to 15 s.
 */
export async function readThroughUnwall(browser: Browser, url: string) {
  const page = await browser.newPage();
  try {
    await page.goto(`https://unwall.app/${unwallTargetUrl(url)}`, {
      waitUntil: "domcontentloaded",
      timeout: 45_000,
    });
    // The article arrives in a frame; wait up to 15 s for one with text.
    let best = { words: 0, html: "" };
    for (let tries = 0; tries < 15 && best.words < UNWALL_MIN_WORDS; tries++) {
      await page.waitForTimeout(1000);
      for (const frame of page.frames().slice(1)) {
        const words = await frame
          .evaluate(
            () =>
              (document.body?.innerText ?? "").split(/\s+/).filter(Boolean)
                .length,
          )
          .catch(() => 0);
        // Unwall's frame carries its own scripts; extract from a copy without them.
        if (words > best.words)
          best = {
            words,
            html: await frame.evaluate(() => {
              const copy = document.documentElement.cloneNode(true) as Element;
              copy
                .querySelectorAll("script,style,noscript,template")
                .forEach((element) => element.remove());
              return copy.outerHTML;
            }),
          };
      }
      if (best.words < UNWALL_MIN_WORDS) {
        const unavailable = await page
          .evaluate(() =>
            /couldn['’]t open this page|isn['’]t available in unwall/i.test(
              document.body?.innerText ?? "",
            ),
          )
          .catch(() => false);
        if (unavailable) break;
      }
    }
    return best.html;
  } finally {
    await page.close();
  }
}

export type Reading = {
  /** The page's title (`linkTitle`), or "" when there is no page to read. */
  title: string;
  /** Cleaned HTML, as upload.ts cleans a file, and its words. */
  html?: string;
  words?: number;
  byline?: string;
  published?: string;
  /** Why there is no text worth keeping, such as "PDF" or "paywall preview". */
  problem?: string;
  /** The link's preview, from the publisher's HTML, whether or not it has text. */
  preview?: LinkPreview;
};

/** Cleans an extracted article and counts its words, as upload.ts does. */
export function clean(
  content: string,
  url: string,
  meta?: { title?: string; subtitle?: string; author?: string },
) {
  const { document } = parseHTML(
    `<!doctype html><html><body>${content}</body></html>`,
  );
  tidyArticle(document.body, url, meta);
  return {
    html: document.body.innerHTML.trim(),
    words: (document.body.textContent ?? "").split(/\s+/).filter(Boolean)
      .length,
  };
}

/** A short reason from the extractor's message. */
function reason(error: unknown, listed: boolean) {
  const message = error instanceof Error ? error.message : String(error);
  if (message === PDF) return "PDF";
  if (message === CHALLENGE) return "browser check";
  if (message === X_SIGN_IN) return "X asks to sign in";
  const status = /returned HTTP (\d+)/.exec(message)?.[1];
  if (status) return listed ? `paywall (HTTP ${status})` : `HTTP ${status}`;
  if (/No readable article text/.test(message))
    return listed ? "paywall preview" : "no article text";
  if (/does not contain an HTML article/.test(message)) return "not a web page";
  if (/browser helper is not installed/.test(message))
    return "Chromium is missing: run bun run --cwd apps/arctic/Browser browser:install";
  return message.replace(/\.$/, "");
}

/**
 * Reads articles one at a time and keeps one extractor and, with `unwall`,
 * one browser for Unwall. Close it when done.
 */
export class ArticleText {
  private extractor: Extractor;
  private unwall: boolean;
  private browser?: Promise<Browser>;
  /** `extractor` may allow a local test origin. */
  constructor(options: { unwall?: boolean; extractor?: Extractor } = {}) {
    this.extractor = options.extractor ?? new Extractor();
    this.unwall = options.unwall ?? false;
  }

  async read(url: string): Promise<Reading> {
    const listed = await onUnwallList(url);
    let title = "";
    let paywalled = listed;
    let best: Omit<Reading, "title"> | undefined;
    let problem: string | undefined;
    let preview: LinkPreview | undefined;
    try {
      const page = await this.extractor.extract(url, (fetched) => {
        preview = fetched.preview ?? readPreview(fetched.html, fetched.url);
      });
      title = page.title;
      paywalled ||= page.paywalled;
      best = {
        ...clean(page.html, url, {
          title: page.title,
          subtitle: page.description || preview?.subtitle,
          author: page.author,
        }),
        byline: cleanByline(page.author),
        published: normalizePublishedDate(page.published),
      };
    } catch (error) {
      problem = reason(error, listed);
    }
    if (this.unwall && listed && (best?.words ?? 0) < UNWALL_MIN_WORDS) {
      try {
        this.browser ??= chromium.launch();
        const page = fromHTML(
          (await readThroughUnwall(await this.browser, url)) || "<html></html>",
          url,
        );
        const copy = clean(page.content, url, {
          title: page.title || title,
          subtitle: page.description || preview?.subtitle,
          author: page.author,
        });
        if (copy.words >= UNWALL_MIN_WORDS) {
          best = {
            ...copy,
            byline: cleanByline(page.author),
            published: normalizePublishedDate(page.published),
          };
          title ||= page.title;
        }
      } catch {
        /* Unwall could not open the page; keep what the publisher showed. */
      }
    }
    title = linkTitle(title);
    if (!best) return { title, preview, problem: problem ?? "no article text" };
    // A paywalled site's short text is its teaser, not the article.
    if (isTeaser(paywalled, best.words!))
      return { title, preview, words: best.words, problem: "paywall preview" };
    return { title, preview, ...best };
  }

  /** Only the link's preview, from its HTML: no extraction and no browser. */
  preview(url: string) {
    return this.extractor.preview(url);
  }

  async close() {
    try {
      await this.extractor.close();
    } finally {
      await (await this.browser?.catch(() => undefined))?.close();
    }
  }
}
