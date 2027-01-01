/**
 * Pre-extraction Defuddle templates and post-extraction DOM cleanup shared by
 * Arctic Web, native Arctic's WebView extractor (`apps/arctic/Web/reader.js`),
 * and the CLI/server extractors. Uses only standard DOM methods so it runs in
 * browsers, WebKit, and linkedom alike.
 */
import { firstSrcURL, isBodyAvatarOrChromeImage, sameImageURL } from "./media";

export type PreparedDefuddle = {
  contentSelector?: string;
  metadata?: {
    title?: string;
    author?: string;
    description?: string;
    published?: string;
  };
};

export type ArticleHints = {
  title?: string;
  subtitle?: string;
  author?: string;
};

const SUBSTACK_INJECTED_ATTR = "data-arctic-substack-post";

function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return "";
  }
}

function normalizedText(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

/** Extracts Substack post JSON from `script#preloads-json` or `window._preloads`. */
function extractSubstackPreload(doc: Document): {
  title?: string;
  subtitle?: string;
  post_date?: string;
  body_html?: string;
  publishedBylines?: { name?: string }[];
} | null {
  const preloadsJson = doc.querySelector("script#preloads-json");
  if (preloadsJson?.textContent) {
    try {
      const data = JSON.parse(preloadsJson.textContent) as {
        post?: Record<string, unknown>;
        feedData?: { initialPost?: { post?: Record<string, unknown> } };
      };
      const post = (data?.post ?? data?.feedData?.initialPost?.post) as
        | {
            title?: string;
            subtitle?: string;
            post_date?: string;
            body_html?: string;
            publishedBylines?: { name?: string }[];
          }
        | undefined;
      if (post?.body_html) return post;
    } catch {
      /* Ignore malformed JSON. */
    }
  }
  for (const script of [...doc.querySelectorAll("script")]) {
    const text = script.textContent ?? "";
    if (!text.includes("window._preloads") || !text.includes("body_html")) continue;
    const marker = 'JSON.parse("';
    const idx = text.indexOf(marker);
    if (idx < 0) continue;
    let i = idx + marker.length;
    while (i < text.length) {
      if (text[i] === "\\") i += 2;
      else if (text[i] === '"') break;
      else i++;
    }
    try {
      const inner = JSON.parse(`"${text.slice(idx + marker.length, i)}"`) as string;
      const data = JSON.parse(inner) as {
        post?: Record<string, unknown>;
        feedData?: { initialPost?: { post?: Record<string, unknown> } };
      };
      const post = (data?.post ?? data?.feedData?.initialPost?.post) as
        | {
            title?: string;
            subtitle?: string;
            post_date?: string;
            body_html?: string;
            publishedBylines?: { name?: string }[];
          }
        | undefined;
      if (post?.body_html) return post;
    } catch {
      /* Ignore malformed preload scripts. */
    }
  }
  return null;
}

function isSubstackDocument(doc: Document): boolean {
  if (doc.querySelector("script#preloads-json")) return true;
  if (
    doc.querySelector(
      'meta[content*="substack.com"], meta[content*="substackcdn.com"], link[href*="substackcdn.com"]',
    )
  )
    return true;
  if (doc.querySelector("div.body.markup") && doc.querySelector("div.available-content"))
    return true;
  return false;
}

function isBeehiivDocument(doc: Document, host: string): boolean {
  if (host === "beehiiv.com" || host.endsWith(".beehiiv.com")) return true;
  return Boolean(
    doc.querySelector(
      '#content-blocks, meta[content*="media.beehiiv.com"], link[href*="media.beehiiv.com"]',
    ),
  );
}

/**
 * Prepares a publisher DOM before Defuddle runs:
 * - Activates Substack post extraction on custom domains (Defuddle's built-in
 *   registry only matches `substack.com`).
 * - Targets `#content-blocks` on Beehiiv publications.
 * - Removes interactive copy buttons, skip-figure links, audio chrome, and
 *   streaming SSR shells while CSS classes and ARIA attributes are still intact.
 */
export function prepareDocumentForDefuddle(doc: Document, url: string): PreparedDefuddle {
  const host = hostOf(url);

  // Remove interactive copy buttons, skip-figure links, and TTS chrome while
  // classes/attributes are still present.
  for (const el of [
    ...doc.querySelectorAll(
      'button[aria-label*="Copy" i], .copy-button, a[href*="tts-listen-button"]',
    ),
  ])
    el.remove();

  // Defuddle drops sponsored links entirely. New Yorker reviews link book
  // titles this way, so preserve the words in prose without the referral.
  if (host === "newyorker.com" || host.endsWith(".newyorker.com")) {
    for (const link of [...doc.querySelectorAll('article p a[rel~="sponsored"]')])
      link.replaceWith(...link.childNodes);
  }

  // X.com React SSR streaming shells (fallback when extracting X DOM directly).
  if (host === "x.com" || host === "twitter.com") {
    for (const el of [
      ...doc.querySelectorAll(
        '[hidden][id^="S:"], #loading-x-anim-svgs, [aria-label="Loading post"], [data-engagement-action]',
      ),
    ])
      el.remove();
  }

  // Antithesis inline co-author bio cards carry author classes before tidyArticle strips classes.
  if (host === "antithesis.com" || host.endsWith(".antithesis.com")) {
    for (const el of [...doc.querySelectorAll('[class*="author" i]')]) {
      const text = (el.textContent ?? "").trim();
      if (el.querySelector("img") && text.length > 0 && text.length < 160) el.remove();
    }
  }

  // Substack custom domains: Defuddle's built-in SubstackExtractor only runs on
  // `substack.com`, leaving 50+ custom domains to generic `<article>` extraction.
  if (host !== "substack.com" && !host.endsWith(".substack.com") && isSubstackDocument(doc)) {
    const post = extractSubstackPreload(doc);
    if (post?.body_html && doc.body) {
      let wrapper = doc.querySelector(`[${SUBSTACK_INJECTED_ATTR}]`);
      if (!wrapper) {
        wrapper = doc.createElement("div");
        wrapper.setAttribute(SUBSTACK_INJECTED_ATTR, "");
        wrapper.innerHTML = post.body_html;
        doc.body.appendChild(wrapper);
      }
      return {
        contentSelector: `[${SUBSTACK_INJECTED_ATTR}]`,
        metadata: {
          title: post.title || undefined,
          author: post.publishedBylines?.[0]?.name || undefined,
          description: post.subtitle || undefined,
          published: post.post_date || undefined,
        },
      };
    }
    const bodyMarkup = doc.querySelector("div.body.markup");
    if (bodyMarkup && (bodyMarkup.textContent ?? "").trim().length >= 200) {
      return {
        contentSelector: "div.body.markup",
        metadata: post
          ? {
              title: post.title || undefined,
              author: post.publishedBylines?.[0]?.name || undefined,
              description: post.subtitle || undefined,
              published: post.post_date || undefined,
            }
          : undefined,
      };
    }
  }

  // Beehiiv: `#content-blocks` isolates the post body cleanly, skipping the
  // header avatar/byline/date/read-time chrome and the trailing Keep Reading grid.
  if (isBeehiivDocument(doc, host)) {
    const blocks = doc.querySelector("#content-blocks");
    if (blocks && (blocks.textContent ?? "").trim().length >= 200) {
      return { contentSelector: "#content-blocks" };
    }
  }

  return {};
}

/**
 * Unwraps archive/Unwall proxies and repairs double-host URLs like
 * `https://www.nytimes.com/www.nytimes.com/2026/...`.
 */
export function repairArticleURL(raw: string, sourceURL: string): string {
  let value = firstSrcURL(raw);
  if (!value) return value;
  try {
    let url = new URL(value, sourceURL);
    // Unwall asset proxy: https://api.unwall.app/asset?url=https%3A%2F%2F...
    if (url.hostname.toLowerCase() === "api.unwall.app" && url.pathname === "/asset") {
      const inner = url.searchParams.get("url");
      if (inner) url = new URL(inner, sourceURL);
    }
    // Unwall page link: https://unwall.app/www.nytimes.com/... or /https://...
    if (url.hostname.toLowerCase() === "unwall.app") {
      const tail = url.pathname.replace(/^\/+/, "");
      if (/^https?:\/\//i.test(tail)) {
        url = new URL(`${tail}${url.search}${url.hash}`);
      } else if (/^[a-z0-9.-]+\.[a-z]{2,}\//i.test(tail)) {
        url = new URL(`https://${tail}${url.search}${url.hash}`);
      }
    }
    // archive.li/o/<id>/https://... or archive.vn/o/<id>/...
    if (/^archive\.(?:li|vn|is|ph|today|md)$/i.test(url.hostname)) {
      const match = /^\/o\/[^/]+\/(https?:\/\/.+)$/i.exec(url.pathname + url.search);
      if (match) url = new URL(match[1]!);
    }
    // Double-host path: https://www.nytimes.com/www.nytimes.com/path -> https://www.nytimes.com/path
    const hostPrefix = `/${url.hostname.toLowerCase()}/`;
    if (url.pathname.toLowerCase().startsWith(hostPrefix)) {
      url.pathname = url.pathname.slice(hostPrefix.length - 1);
    }
    return url.href;
  } catch {
    return value;
  }
}

function removeIfEmpty(el: Element | null) {
  let current = el;
  while (
    current &&
    (current.tagName === "PICTURE" ||
      current.tagName === "FIGURE" ||
      current.tagName === "DIV" ||
      current.tagName === "P")
  ) {
    if (
      current.querySelector("img, video, audio, pre, code, table, math, hr") ||
      (current.textContent ?? "").trim()
    )
      break;
    const parent = current.parentElement;
    current.remove();
    current = parent;
  }
}

const JUNK_ALT_CAPTION =
  /^(?:unnamed(?:\.[a-z0-9]+)?|image(?:\.[a-z0-9]+)?|\d+\.(?:png|jpe?g|webp|avif|gif|svg)|[A-Z]{2,10}-\d+\s+image\s+\d+|.+\.(?:png|jpe?g|webp|avif|gif|svg)|[^<>]+>\s*[^<>]+>\s*.+)$/i;

const DATE_LINE_RE =
  /^(?:(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,2},?\s+\d{4}|\d{1,2}\s+(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec)[a-z]*\.?\s+\d{4}|\d{4}-\d{2}-\d{2})$/i;

const CODE_LANG_HEADERS = new Set([
  "javascript",
  "typescript",
  "python",
  "plain text",
  "plaintext",
  "text",
  "json",
  "bash",
  "shell",
  "sh",
  "zsh",
  "yaml",
  "yml",
  "toml",
  "sql",
  "html",
  "css",
  "rust",
  "go",
  "c",
  "c++",
  "cpp",
  "swift",
  "java",
  "kotlin",
  "ruby",
  "php",
  "diff",
  "markdown",
  "xml",
  "http",
]);

function stripWordJoiners(root: Element) {
  const walk = (node: Node) => {
    if (node.nodeType === 3) {
      if (node.textContent?.includes("\u2060"))
        node.textContent = node.textContent.replaceAll("\u2060", "");
      return;
    }
    if (node.nodeType === 1) {
      const tag = (node as Element).tagName;
      if (tag === "PRE" || tag === "CODE") return;
      for (const child of [...node.childNodes]) walk(child);
    }
  };
  walk(root);
}

function dedupeAdjacentImages(root: Element) {
  // PlanetScale and similar blogs emit `<picture><img src="X"></picture> <img src="X" alt="...">`.
  for (const picture of [...root.querySelectorAll("picture")]) {
    const picImg = picture.querySelector("img");
    const next = picture.nextElementSibling;
    if (!picImg || !next || next.tagName !== "IMG") continue;
    const srcA = picImg.getAttribute("src") ?? "";
    const srcB = next.getAttribute("src") ?? "";
    if (!srcA) {
      picture.remove();
      continue;
    }
    if (srcB && (srcA === srcB || sameImageURL(srcA, srcB))) {
      // Keep the sibling `<img>` when it has richer metadata (alt/dimensions).
      const nextScore = (next.getAttribute("alt") ? 2 : 0) + (next.getAttribute("width") ? 1 : 0);
      const picScore =
        (picImg.getAttribute("alt") ? 2 : 0) + (picImg.getAttribute("width") ? 1 : 0);
      if (nextScore >= picScore) picture.remove();
      else next.remove();
    }
  }
}

function cleanBeehiiv(root: Element, meta?: ArticleHints) {
  // Remove leading Beehiiv header chrome only when a real byline+read-time
  // cluster is present (read-time + author link or date within the first 8 children).
  const children = [...root.children];
  const head = children.slice(0, 9);
  const readTimeIndex = head.findIndex((el) =>
    /^\d+\s+min\s+read$/i.test((el.textContent ?? "").trim()),
  );
  const hasAuthorOrDate = head.some((el, idx) => {
    if (idx > Math.max(readTimeIndex, 0) + 1) return false;
    const text = (el.textContent ?? "").trim();
    return Boolean(el.querySelector('a[href*="/authors/"]')) || DATE_LINE_RE.test(text);
  });
  if (readTimeIndex >= 0 && hasAuthorOrDate) {
    const isMetaPiece = (el: Element) => {
      const text = (el.textContent ?? "").trim();
      if (el.tagName === "IMG") return true;
      if (el.querySelector('a[href*="/authors/"]')) return true;
      if (DATE_LINE_RE.test(text)) return true;
      if (text === "•" || text === "·") return true;
      if (/^\d+\s+min\s+read$/i.test(text)) return true;
      if (meta?.author && normalizedText(text) === normalizedText(meta.author)) return true;
      return false;
    };
    const toRemove: Element[] = [];
    for (let i = 0; i <= readTimeIndex; i++) {
      const el = head[i]!;
      const text = (el.textContent ?? "").trim();
      if (isMetaPiece(el)) {
        toRemove.push(el);
      } else if (
        i === 0 &&
        meta?.subtitle &&
        normalizedText(text) === normalizedText(meta.subtitle)
      ) {
        toRemove.push(el);
      }
    }
    for (const el of toRemove) el.remove();
  }
  // Trailing Beehiiv "Keep Reading / View more" archive card.
  for (const heading of [...root.querySelectorAll("h3")]) {
    if ((heading.textContent ?? "").trim().toLowerCase() !== "keep reading") continue;
    const box = heading.parentElement;
    if (box && box !== root && box.querySelector('a[href$="/archive"]')) box.remove();
  }
}

function cleanSubstack(root: Element, meta?: ArticleHints) {
  // Leading `<h3 dir="auto">` repeating subtitle or literal "...".
  const firstHeading = root.querySelector("h3");
  if (firstHeading) {
    const text = (firstHeading.textContent ?? "").trim();
    const firstElements = [...root.children].slice(0, 3);
    const isNearStart =
      firstElements.includes(firstHeading) ||
      firstElements.some(
        (el) => el.contains(firstHeading) && el.firstElementChild === firstHeading,
      );
    if (
      isNearStart &&
      (text === "..." ||
        text === "…" ||
        (meta?.subtitle && normalizedText(text) === normalizedText(meta.subtitle)))
    ) {
      firstHeading.remove();
    }
  }
  // Leading voiceover / Listen / audio player chrome.
  for (const p of [...root.querySelectorAll("p")].slice(0, 8)) {
    const text = (p.textContent ?? "").trim();
    if (
      /^article voiceover$/i.test(text) ||
      /^-?\d+:\d{2}$/.test(text) ||
      Boolean(p.querySelector('a[href*="tts-listen-button"]'))
    ) {
      p.remove();
    }
  }
  for (const audio of [...root.querySelectorAll('audio[src*="/api/v1/audio/"]')]) {
    audio.remove();
  }
  // Trailing Substack paywall gate.
  for (const h2 of [...root.querySelectorAll("h2")]) {
    if (/^keep reading with a \d+-day free trial$/i.test((h2.textContent ?? "").trim())) {
      const next = h2.nextElementSibling;
      if (next?.tagName === "P" && /subscribe to /i.test(next.textContent ?? "")) next.remove();
      h2.remove();
    }
  }
}

function cleanOpenAI(root: Element) {
  // Remove `<h2>Keep reading</h2>` and everything after it.
  for (const h2 of [...root.querySelectorAll("h2")]) {
    if ((h2.textContent ?? "").trim().toLowerCase() === "keep reading") {
      let cur: Element | null = h2;
      while (cur) {
        const next: Element | null = cur.nextElementSibling;
        cur.remove();
        cur = next;
      }
      break;
    }
  }
  // Remove trailing alignment canary string.
  for (const p of [...root.querySelectorAll("p")].slice(-4)) {
    if (
      /to ensure that this document does not enter the training corpora/i.test(p.textContent ?? "")
    ) {
      const prev = p.previousElementSibling;
      if (prev?.tagName === "HR") prev.remove();
      p.remove();
    }
  }
  // Remove standalone `<h4>JavaScript</h4>` labels immediately preceding code blocks.
  for (const h4 of [...root.querySelectorAll("h4")]) {
    const label = (h4.textContent ?? "").trim().toLowerCase();
    if (!CODE_LANG_HEADERS.has(label)) continue;
    const next = h4.nextElementSibling;
    if (next && (next.tagName === "PRE" || Boolean(next.querySelector("pre")))) h4.remove();
  }
}

function cleanAnthropicOrClaude(root: Element) {
  for (const a of [...root.querySelectorAll("a")]) {
    if ((a.textContent ?? "").trim().toLowerCase() === "skip figure") {
      const parent = a.parentElement;
      a.remove();
      removeIfEmpty(parent);
    }
  }
  for (const p of [...root.querySelectorAll("p")].slice(0, 4)) {
    const text = (p.textContent ?? "").trim();
    if (/^(?:read the paper|read in pdf)$/i.test(text)) p.remove();
  }
  // Strip leaked `Copy` button text inside `<li><code>...</code>Copy</li>`.
  for (const li of [...root.querySelectorAll("li")]) {
    const code = li.querySelector("code");
    if (!code) continue;
    const last = li.lastChild;
    if (last && last.nodeType === 3 && last.textContent?.trim() === "Copy") last.textContent = "";
  }
}

function cleanNewsSites(root: Element, host: string, meta?: ArticleHints) {
  // NYT Opinion footer.
  if (host === "nytimes.com" || host.endsWith(".nytimes.com")) {
    for (const p of [...root.querySelectorAll("p")].slice(-5)) {
      const text = (p.textContent ?? "").trim();
      if (
        /the times is committed to publishing a diversity of letters/i.test(text) ||
        /follow (?:the )?new york times opinion section on/i.test(text)
      )
        p.remove();
    }
  }

  // FT newsletter / social promos.
  if (host === "ft.com" || host.endsWith(".ft.com")) {
    for (const p of [...root.querySelectorAll("p")]) {
      const text = (p.textContent ?? "").trim();
      if (
        /^(?:stay informed with free updates|simply sign up to the .+ myft digest|unlock the editor[’']s digest for free|roula khalaf, editor of the ft|find out about our latest stories first)/i.test(
          text,
        )
      )
        p.remove();
    }
  }

  // WSJ Dow Jones copyright, Write-to line, and duplicate alt-echo `<figcaption>`.
  if (host === "wsj.com" || host.endsWith(".wsj.com")) {
    for (const p of [...root.querySelectorAll("p")].slice(-6)) {
      const text = (p.textContent ?? "").trim();
      if (/^copyright ©\d{4} dow jones/i.test(text) || /^write to .+ at \S+@wsj\.com/i.test(text))
        p.remove();
    }
    for (const fig of [...root.querySelectorAll("figure")]) {
      const next = fig.nextElementSibling;
      if (next?.tagName !== "FIGCAPTION") continue;
      const inner = fig.querySelector("figcaption");
      const imgAlt = fig.querySelector("img")?.getAttribute("alt")?.trim();
      if (inner && imgAlt && (inner.textContent ?? "").trim() === imgAlt) {
        inner.textContent = next.textContent;
        next.remove();
      } else if (!inner) {
        fig.appendChild(next);
      }
    }
  }

  // The Economist: Listen box, fake data:image/gif video, drop-cap `<small>` space.
  if (host === "economist.com" || host.endsWith(".economist.com")) {
    for (const fig of [...root.querySelectorAll("figure")]) {
      if (
        !fig.querySelector("img, video, audio") &&
        /^listen to this story$/i.test((fig.textContent ?? "").trim())
      ) {
        const parent = fig.parentElement;
        fig.remove();
        removeIfEmpty(parent);
      }
    }
    for (const video of [...root.querySelectorAll("video")]) {
      const source = video.querySelector("source");
      const src = video.getAttribute("src") ?? source?.getAttribute("src") ?? "";
      if (src.startsWith("data:image/gif")) {
        const fig = video.closest("figure");
        if (fig) fig.remove();
        else video.remove();
      }
    }
    for (const small of [...root.querySelectorAll("p > small")]) {
      const prev = small.previousSibling;
      if (prev && prev.nodeType === 3 && prev.textContent) {
        // Collapse `W <small>ho can` -> `W<small>ho can` and `pro- <small>AI` -> `pro-<small>AI`.
        if (/^[A-Z]\s+$/.test(prev.textContent) || /-\s+$/.test(prev.textContent))
          prev.textContent = prev.textContent.replace(/\s+$/, "");
      }
      const next = small.nextSibling;
      if (next && next.nodeType === 3 && next.textContent) {
        // Collapse `<small>GPU</small> s` -> `<small>GPU</small>s`, `<small>AI</small> -powered` -> `<small>AI</small>-powered`.
        if (/^\s+(?:s|ism|-)/.test(next.textContent))
          next.textContent = next.textContent.replace(/^\s+/, "");
      }
    }
  }

  // The Atlantic: Listen widget, newsletter/print notes, Bookshop affiliate card.
  if (host === "theatlantic.com" || host.endsWith(".theatlantic.com")) {
    for (const p of [...root.querySelectorAll("p")]) {
      const text = (p.textContent ?? "").trim();
      if (
        /^listen[−-]1\.0x\+$/i.test(text) ||
        /featured in the one story to read today newsletter/i.test(text) ||
        /^this article appears in the .+ print edition\b/i.test(text)
      )
        p.remove();
    }
    for (const link of [...root.querySelectorAll('a[href*="bookshop.org"]')]) {
      const card = link.closest("div");
      if (card && card !== root && (card.textContent ?? "").length < 300) card.remove();
    }
  }

  // CNA: Advertisement, AI audio notice, CNA Games, Source line, related <h6> cards.
  if (host === "channelnewsasia.com" || host.endsWith(".channelnewsasia.com")) {
    for (const p of [...root.querySelectorAll("p")]) {
      const text = (p.textContent ?? "").trim();
      if (
        /^(?:advertisement|cna games|this audio is generated by an ai tool\.|source:\s*cna\/.*)$/i.test(
          text,
        )
      )
        p.remove();
    }
    for (const h6 of [...root.querySelectorAll("h6")]) {
      const prev = h6.previousElementSibling;
      if (
        prev?.tagName === "DIV" &&
        prev.querySelector('img[src*="c_fill,g_center,h_598,w_747"]')
      ) {
        prev.remove();
        h6.remove();
      }
    }
  }

  // The Guardian: age banner.
  if (host === "theguardian.com" || host.endsWith(".theguardian.com")) {
    for (const p of [...root.querySelectorAll("p")].slice(0, 4)) {
      if (
        /^this article is more than \d+ (?:month|year)s? old$/i.test((p.textContent ?? "").trim())
      )
        p.remove();
    }
  }

  // Wired: print-issue subscribe & letter-to-editor footers.
  if (host === "wired.com" || host.endsWith(".wired.com")) {
    for (const p of [...root.querySelectorAll("p")].slice(-5)) {
      const text = (p.textContent ?? "").trim();
      if (
        /^this article appears in the .+ issue\.\s*subscribe now\.?$/i.test(text) ||
        /submit a letter to the editor at/i.test(text)
      )
        p.remove();
    }
  }

  // Reuters: ", opens new tab" & "Purchase Licensing Rights" UI text.
  if (host === "reuters.com" || host.endsWith(".reuters.com")) {
    for (const el of [...root.querySelectorAll("figcaption, a")]) {
      if (el.textContent && /opens new tab/i.test(el.textContent)) {
        el.textContent = el.textContent
          .replace(/\s*Purchase Licensing Rights,\s*opens new tab/gi, "")
          .replace(/,\s*opens new tab/gi, "")
          .trim();
      }
    }
  }

  // Works in Progress: leading `<h2>` repeating subtitle.
  if ((host === "worksinprogress.co" || host.endsWith(".worksinprogress.co")) && meta?.subtitle) {
    const firstH2 = root.querySelector("h2");
    if (firstH2 && normalizedText(firstH2.textContent ?? "") === normalizedText(meta.subtitle))
      firstH2.remove();
  }
}

function cleanTechBlogs(root: Element, host: string, meta?: ArticleHints) {
  // Earendil decorative RFC email header block.
  if (host === "earendil.com" || host.endsWith(".earendil.com")) {
    for (const p of [...root.querySelectorAll("p")].slice(0, 6)) {
      const text = (p.textContent ?? "").trim();
      if (/^(?:date:|from:.*earendil|to:\s*you|subject:)/i.test(text)) p.remove();
    }
  }

  // Armin Ronacher markdown footer.
  if (host === "lucumr.pocoo.org") {
    for (const p of [...root.querySelectorAll("p")].slice(-3)) {
      if (/^copy as\s*\/\s*view\s+markdown$/i.test((p.textContent ?? "").trim())) p.remove();
    }
  }

  // Mitchell Hashimoto duplicate leading author + title `<h2>`s.
  if (host === "mitchellh.com") {
    const h2s = [...root.querySelectorAll("h2")].slice(0, 2);
    if (
      h2s.length >= 1 &&
      (h2s[0]!.textContent ?? "").trim().toLowerCase() === "mitchell hashimoto"
    ) {
      h2s[0]!.remove();
      if (
        h2s[1] &&
        meta?.title &&
        normalizedText(h2s[1].textContent ?? "") === normalizedText(meta.title)
      )
        h2s[1].remove();
    }
  }

  // Notion blog topic kicker.
  if (host === "notion.com" || host.endsWith(".notion.com")) {
    const firstP = root.querySelector("p");
    if (
      firstP &&
      /^published in\b/i.test((firstP.textContent ?? "").trim()) &&
      firstP.querySelector('a[href*="/blog/topic/"]')
    )
      firstP.remove();
  }

  // Karri Saarinen colophon.
  if (host === "karrisaarinen.com") {
    for (const p of [...root.querySelectorAll("p")].slice(-3)) {
      if (/^written and built from linear$/i.test((p.textContent ?? "").trim())) p.remove();
    }
  }

  // X.com SSR shell leftovers in already-saved copies.
  if (host === "x.com" || host === "twitter.com") {
    for (const el of [
      ...root.querySelectorAll(
        '[hidden][id^="S:"], #loading-x-anim-svgs, [aria-label="Loading post"]',
      ),
    ])
      el.remove();
  }
}

/**
 * Cleans extracted article HTML in place: repairs broken proxy/double-host URLs,
 * strips author avatars and tiny UI chrome images, deduplicates adjacent image
 * pairs, removes empty figures/TOC shells, and trims site-specific boilerplate.
 */
export function cleanExtractedArticle(root: Element, sourceURL: string, meta?: ArticleHints) {
  const host = hostOf(sourceURL);
  const rawHTML = root.innerHTML;
  const isBeehiiv =
    host === "beehiiv.com" ||
    host.endsWith(".beehiiv.com") ||
    rawHTML.includes("media.beehiiv.com");
  const isSubstack =
    host === "substack.com" ||
    host.endsWith(".substack.com") ||
    rawHTML.includes("substackcdn.com") ||
    rawHTML.includes("substack-post-media");

  // 1. Repair links & image URLs before avatar/dedup checks.
  for (const el of [...root.querySelectorAll("[href], [src], [poster]")]) {
    for (const attr of ["href", "src", "poster"]) {
      const value = el.getAttribute(attr);
      if (!value || value.startsWith("#")) continue;
      if (attr === "src" && value.startsWith("data:")) continue;
      const repaired = repairArticleURL(value, sourceURL);
      if (repaired !== value) el.setAttribute(attr, repaired);
    }
  }

  // 2. Remove broken Wikipedia `/wiki/File:` image src entries, empty imgs, and avatars/UI icons.
  for (const img of [...root.querySelectorAll("img")]) {
    const src = img.getAttribute("src") ?? "";
    const width = Number(img.getAttribute("width")) || 0;
    const height = Number(img.getAttribute("height")) || 0;
    const alt = img.getAttribute("alt") ?? "";
    const brokenWikiFile =
      (host === "wikipedia.org" || host.endsWith(".wikipedia.org")) && /\/wiki\/File:/i.test(src);
    if (
      !src ||
      brokenWikiFile ||
      isBodyAvatarOrChromeImage({
        src,
        alt,
        width,
        height,
        author: meta?.author,
      })
    ) {
      const parent = img.parentElement;
      img.remove();
      removeIfEmpty(parent);
    }
  }

  // 3. Deduplicate adjacent `<picture><img>` + `<img>` pairs (PlanetScale).
  dedupeAdjacentImages(root);

  // 4. Remove synthesized `<figcaption>` repeating raw filename / Jira key / breadcrumb alt.
  for (const fig of [...root.querySelectorAll("figure")]) {
    const caption = fig.querySelector("figcaption");
    const img = fig.querySelector("img");
    if (!caption || !img) continue;
    const captionText = (caption.textContent ?? "").trim();
    const altText = (img.getAttribute("alt") ?? "").trim();
    if (captionText && altText && captionText === altText && JUNK_ALT_CAPTION.test(captionText))
      caption.remove();
  }

  // 5. Site-specific cleanup (safe on both fresh extractions and already-saved copies).
  if (isBeehiiv) cleanBeehiiv(root, meta);
  if (isSubstack) cleanSubstack(root, meta);
  if (host === "openai.com" || host.endsWith(".openai.com")) cleanOpenAI(root);
  if (
    host === "anthropic.com" ||
    host.endsWith(".anthropic.com") ||
    host === "claude.com" ||
    host.endsWith(".claude.com")
  )
    cleanAnthropicOrClaude(root);
  cleanNewsSites(root, host, meta);
  cleanTechBlogs(root, host, meta);

  // 6. Strip invisible Word Joiner characters (`\u2060`).
  stripWordJoiners(root);

  // 7. Remove empty `<details>` TOC shells, empty `<video>`, empty `<figure>`, and empty `<p>`.
  for (const details of [...root.querySelectorAll("details")]) {
    const summary = details.querySelector("summary");
    if (
      summary &&
      details.children.length === 1 &&
      /^table of contents$/i.test((summary.textContent ?? "").trim())
    )
      details.remove();
  }
  for (const video of [...root.querySelectorAll("video")]) {
    if (!video.getAttribute("src") && !video.querySelector("source[src]")) {
      const parent = video.parentElement;
      video.remove();
      removeIfEmpty(parent);
    }
  }
  for (const fig of [...root.querySelectorAll("figure")]) {
    if (
      !fig.querySelector("img, video, audio, pre, code, table, math") &&
      !(fig.textContent ?? "").trim()
    ) {
      const parent = fig.parentElement;
      fig.remove();
      removeIfEmpty(parent);
    }
  }
  for (const p of [...root.querySelectorAll("p")]) {
    if (
      !p.querySelector("img, video, audio, pre, code, table, math, br, hr") &&
      !(p.textContent ?? "").trim()
    )
      p.remove();
  }
}
