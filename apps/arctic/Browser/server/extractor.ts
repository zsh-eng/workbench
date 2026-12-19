import { DefuddleClass, type DefuddleResponse } from "defuddle/node";
import {
  fxTwitterEndpoint,
  isChallengePage,
  isChallengeText,
  isNotATitle,
  isXSignIn,
  normalizePublishedDate,
  readFxTwitterPreview,
  readPreview,
  xArticleURL,
  type LinkPreview,
} from "@workbench/arctic-links";
import { prepareDocumentForDefuddle } from "@workbench/arctic-links/templates";
import { parseHTML } from "linkedom";
import { chromium, type Browser, type BrowserContext } from "playwright";
import { createRequire } from "node:module";
import { readFile } from "node:fs/promises";
import { notFree } from "../src/paywall";
import {
  CHALLENGE,
  DownloadError,
  fetchPage,
  MAX_BYTES,
  PDF,
  X_SIGN_IN,
  type PageResponse,
} from "./fetch";

export type ExtractedArticle = {
  url: string;
  title: string;
  description: string;
  author: string;
  published?: string;
  image?: string;
  html: string;
  wordCount: number;
  /** The page says it is not free to read (schema.org `isAccessibleForFree`). */
  paywalled: boolean;
  method: "http" | "browser";
  downloadedAt: number;
};
const bundle = readFile(
  createRequire(import.meta.url).resolve("defuddle"),
  "utf8",
);
function textOf(content: string) {
  return (
    parseHTML(`<html><body>${content}</body></html>`).document.body
      .textContent ?? ""
  );
}
function usable(result: DefuddleResponse) {
  const text = textOf(result.content).trim();
  return (
    text.length >= 200 && !isNotATitle(result.title) && !isChallengeText(text)
  );
}
export function fromHTML(html: string, url: string) {
  const { document } = parseHTML(html);
  Object.defineProperty(document, "URL", { value: url });
  Object.defineProperty(document, "styleSheets", { value: [] });
  // Defuddle's supported linkedom adapter uses the same non-layout fallback.
  Object.defineProperty(document.defaultView, "getComputedStyle", {
    value: () => ({ display: "" }),
    configurable: true,
  });
  const prepared = prepareDocumentForDefuddle(
    document as unknown as Document,
    url,
  );
  const result = new DefuddleClass(document as unknown as Document, {
    url,
    useAsync: false,
    ...(prepared.contentSelector
      ? { contentSelector: prepared.contentSelector }
      : {}),
  }).parse();
  if (prepared.metadata) {
    result.title ||= prepared.metadata.title ?? "";
    result.author ||= prepared.metadata.author ?? "";
    result.description ||= prepared.metadata.description ?? "";
    result.published ||= prepared.metadata.published ?? "";
  }
  return result;
}
export async function fromXPayload(payloadText: string, url: string) {
  const { document } = parseHTML("<!doctype html><html><body></body></html>");
  Object.defineProperty(document, "URL", { value: url });
  Object.defineProperty(document, "styleSheets", { value: [] });
  Object.defineProperty(document.defaultView, "getComputedStyle", {
    value: () => ({ display: "" }),
    configurable: true,
  });
  return new DefuddleClass(document as unknown as Document, {
    url,
    useAsync: true,
    fetch: (async () =>
      new Response(payloadText, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch,
  }).parseAsync();
}
function article(
  result: DefuddleResponse,
  url: string,
  method: "http" | "browser",
): ExtractedArticle {
  if (result.content.length > MAX_BYTES)
    throw new DownloadError("The extracted article is too large.");
  return {
    url,
    title: result.title.slice(0, 1000),
    description: result.description.slice(0, 4000),
    author: result.author.slice(0, 500),
    published: normalizePublishedDate(result.published),
    image: result.image || undefined,
    html: result.content,
    wordCount: result.wordCount,
    paywalled: notFree(result.schemaOrgData),
    method,
    downloadedAt: Date.now(),
  };
}

const isHTML = (response: PageResponse) =>
  /text\/html|application\/xhtml\+xml/i.test(
    response.headers["content-type"] ?? "",
  );

/**
 * A fetched page's HTML, in the charset named by its header or `<meta>` tag,
 * falling back from UTF-8 to `windows-1252` when invalid byte sequences appear.
 */
function pageText(response: PageResponse) {
  const headerCharset = response.headers["content-type"]?.match(
    /charset=["']?([^;\s"']+)/i,
  )?.[1];
  const sniff = response.body.subarray(0, 2048).toString("latin1");
  const metaCharset =
    /<meta[^>]+charset\s*=\s*["']?\s*([\w.:-]+)/i.exec(sniff)?.[1];
  const explicit = headerCharset ?? metaCharset;
  if (explicit) {
    try {
      return new TextDecoder(explicit).decode(response.body);
    } catch {
      /* Fall back to UTF-8 below. */
    }
  }
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(response.body);
  } catch {
    try {
      return new TextDecoder("windows-1252").decode(response.body);
    } catch {
      return new TextDecoder("utf-8").decode(response.body);
    }
  }
}

export class Extractor {
  private browser?: Promise<Browser>;
  private idle?: ReturnType<typeof setTimeout>;
  private tail: Promise<void> = Promise.resolve();
  private closed = false;
  /** `testOrigin` may be a local address; `fetcher` replaces the network. */
  constructor(
    private testOrigin?: string,
    private fetcher = fetchPage,
  ) {}
  /**
   * The publisher's page for a link, as far as a direct request goes. It
   * stops at a bot check, which is not passed, and at X's sign-in. A post
   * that carries an X Article gives way to the Article's own page, when
   * that page opens.
   */
  private async publisherPage(url: string): Promise<PageResponse> {
    const response = await this.fetcher(
      url,
      AbortSignal.timeout(8000),
      this.testOrigin,
    );
    if (isXSignIn(response.url)) throw new DownloadError(X_SIGN_IN);
    if (!isHTML(response)) return response;
    const html = pageText(response);
    if (isChallengePage(html)) throw new DownloadError(CHALLENGE);
    const article = xArticleURL(html, response.url);
    if (!article) return response;
    const page = await this.publisherPage(article).catch(() => undefined);
    return page && page.status >= 200 && page.status < 300 ? page : response;
  }
  /**
   * Fetches FxTwitter JSON for an explicit X post/Article URL. Returns
   * undefined when the URL is not eligible or FxTwitter cannot answer, so the
   * normal HTML fetch path remains a fallback.
   */
  private async fxTwitter(
    url: string,
  ): Promise<{ raw: string; data: { code?: unknown; tweet?: { article?: unknown; text?: unknown } } } | undefined> {
    const endpoint = fxTwitterEndpoint(url);
    if (!endpoint) return undefined;
    try {
      const response = await this.fetcher(
        endpoint,
        AbortSignal.timeout(8000),
        this.testOrigin,
      );
      if (response.status !== 200) return undefined;
      const raw = response.body.toString("utf8");
      const data = JSON.parse(raw) as {
        code?: unknown;
        tweet?: { article?: unknown; text?: unknown };
      };
      return data?.code === 200 && data.tweet ? { raw, data } : undefined;
    } catch {
      return undefined;
    }
  }
  /**
   * The link's preview (`readPreview`: title, description, image and icon)
   * from its HTML alone: no extraction and no browser. Rejects a page that
   * is not HTML or does not answer 2xx.
   */
  async preview(url: string): Promise<LinkPreview> {
    const fx = await this.fxTwitter(url);
    if (fx) {
      const preview = readFxTwitterPreview(fx.data, url);
      if (preview) return preview;
    }
    const response = await this.publisherPage(url);
    if (response.status < 200 || response.status >= 300)
      throw new DownloadError(`The publisher returned HTTP ${response.status}.`);
    const type = response.headers["content-type"] ?? "";
    if (type && !/text\/html|application\/xhtml\+xml/i.test(type))
      throw new DownloadError("This link is not a web page.");
    return readPreview(pageText(response), response.url);
  }
  /**
   * The article. `onPage` receives the HTML that a direct fetch returned
   * (2xx, HTML), before extraction, so a caller can read the link's preview
   * from it even when the article itself cannot be extracted.
   */
  async extract(
    url: string,
    onPage?: (page: { html: string; url: string; preview?: LinkPreview }) => void,
  ): Promise<ExtractedArticle> {
    const fx = await this.fxTwitter(url);
    if (fx) {
      const preview = readFxTwitterPreview(fx.data, url);
      if (preview) onPage?.({ html: "", url, preview });
      try {
        const result = await fromXPayload(fx.raw, url);
        const text = textOf(result.content).trim();
        if (
          (fx.data.tweet?.article && text.length >= 20) ||
          usable(result)
        )
          return article(result, url, "http");
      } catch {
        /* Fall back to publisher page extraction below. */
      }
    }
    let response: PageResponse | undefined;
    try {
      response = await this.publisherPage(url);
    } catch (error) {
      if (error instanceof DownloadError) throw error;
    }
    if (response && response.status >= 200 && response.status < 300) {
      const type = response.headers["content-type"] ?? "";
      if (/application\/pdf/i.test(type)) throw new DownloadError(PDF);
      if (!isHTML(response))
        throw new DownloadError("This link does not contain an HTML article.");
      const html = pageText(response);
      onPage?.({ html, url: response.url });
      try {
        const result = fromHTML(html, response.url);
        if (usable(result)) return article(result, response.url, "http");
      } catch {
        /* Render sites whose initial HTML cannot be extracted. */
      }
    } else if (response && [401, 404, 410, 429].includes(response.status)) {
      throw new DownloadError(
        `The publisher returned HTTP ${response.status}. Open the original article to check access.`,
      );
    }
    // Only one rendered page at a time. Concurrent callers share the warm browser.
    const previous = this.tail;
    let release!: () => void;
    this.tail = new Promise((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await this.render(response?.url ?? url, response);
    } finally {
      release();
    }
  }
  private async render(
    url: string,
    initial?: PageResponse,
  ): Promise<ExtractedArticle> {
    if (this.closed)
      throw new DownloadError("The download service is stopping.", 503);
    clearTimeout(this.idle);
    this.browser ??= chromium
      .launch({
        headless: true,
        args: ["--force-webrtc-ip-handling-policy=disable_non_proxied_udp"],
      })
      .catch((error) => {
        this.browser = undefined;
        throw error;
      });
    let context: BrowserContext | undefined;
    try {
      const browser = await this.browser;
      context = await browser.newContext({
        serviceWorkers: "block",
        acceptDownloads: false,
        bypassCSP: true,
      });
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 15000);
      controller.signal.addEventListener(
        "abort",
        () => void context?.close().catch(() => {}),
        {
          once: true,
        },
      );
      try {
        let requests = 0;
        await context.routeWebSocket("**/*", (socket) => socket.close());
        await context.route("**/*", async (route) => {
          const request = route.request();
          if (
            controller.signal.aborted ||
            ++requests > 80 ||
            request.method() !== "GET" ||
            ["image", "media", "font", "stylesheet"].includes(
              request.resourceType(),
            )
          ) {
            await route.abort().catch(() => {});
            return;
          }
          try {
            const response =
              initial && request.isNavigationRequest() && request.url() === url
                ? initial
                : await this.fetcher(
                    request.url(),
                    controller.signal,
                    this.testOrigin,
                  );
            initial = undefined;
            await route.fulfill({
              status: response.status,
              headers: response.headers,
              body: response.body,
            });
          } catch {
            await route.abort().catch(() => {});
          }
        });
        const page = await context.newPage();
        context.on("page", (popup) => {
          if (popup !== page) void popup.close();
        });
        await page.goto(url, { waitUntil: "domcontentloaded", timeout: 12000 });
        await page.addScriptTag({ content: await bundle });
        // Stop at article readiness, never networkidle or full image/media load.
        const deadline = Date.now() + 6000;
        do {
          const result = await page.evaluate(() => {
            const Extract = (
              window as unknown as {
                Defuddle: new (
                  document: Document,
                  options: unknown,
                ) => { parse: () => DefuddleResponse };
              }
            ).Defuddle;
            return new Extract(document.cloneNode(true) as Document, {
              url: location.href,
              useAsync: false,
            }).parse();
          });
          if (usable(result)) return article(result, page.url(), "browser");
          await new Promise((resolve) => setTimeout(resolve, 250));
        } while (Date.now() < deadline && !controller.signal.aborted);
        throw new DownloadError(
          "No readable article text was found. Open the original to check access.",
        );
      } finally {
        clearTimeout(timeout);
        controller.abort();
      }
    } catch (error) {
      if (error instanceof DownloadError) throw error;
      if (String(error).includes("Executable doesn't exist"))
        throw new DownloadError(
          "The browser helper is not installed. Run bun run browser:install in apps/arctic/Browser.",
          503,
        );
      throw new DownloadError(
        "The publisher could not be loaded. Try again or open the original.",
      );
    } finally {
      await context?.close().catch(() => {});
      this.idle = setTimeout(() => void this.closeBrowser(), 30000);
      this.idle.unref?.();
    }
  }
  private async closeBrowser() {
    const browser = this.browser;
    this.browser = undefined;
    await (await browser?.catch(() => undefined))?.close();
  }
  async close() {
    this.closed = true;
    clearTimeout(this.idle);
    await this.closeBrowser();
  }
}
