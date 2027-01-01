import { DOMParser, parseHTML } from "linkedom";
import { articleId, canonicalURL } from "@workbench/arctic-links";
import {
  publisherFor,
  type Publisher,
  type Issue,
  type Story,
} from "../src/magazines/model";
import {
  ArticleText,
  readThroughUnwall,
  UNWALL_MIN_WORDS,
  clean,
} from "./text";
import { chromium, type Browser } from "playwright";
import { fromHTML } from "../server/extractor";

const templates = {
  asterisk: [
    "https://asteriskmag.com/",
    "main h2.title a",
    ".article-item",
    ".author",
    "img[src*='/media/pages/issues/']",
  ],
  works: [
    "https://worksinprogress.co/",
    ".single-issue-grid article a[href*='/issue/']",
    "article",
    ".author-link",
    ".single-issue-grid img",
  ],
  newyorker: [
    "https://www.newyorker.com/feed/magazine/rss",
    'a[class*="SummaryItemHedLink"]',
    ".summary-item",
    ".byline__name",
    "img[src*='/master/']",
  ],
  atlantic: [
    "https://www.theatlantic.com/magazine/",
    "article h3 a",
    "article",
    "[class*=authorLink]",
    "img[src*='/media/img/issues/']",
  ],
} as const;
const plain = (s?: string | null) => s?.trim().replace(/\s+/g, " ") ?? "";

async function page(url: string) {
  const res = await fetch(url, {
    signal: AbortSignal.timeout(20000),
    headers: { "User-Agent": "ArcticReader/1.0" },
  });
  if (!res.ok || publisherFor(res.url) !== publisherFor(url))
    throw Error("Could not load contents (HTTP " + res.status + ")");
  return res.text();
}

// Only follow numbered editions linked by the publication. Preserve leading
// zeroes in paths, since they are also part of the canonical article URL.
export async function publicationArchive(
  pub: "asterisk" | "works",
  load = page,
) {
  const base = templates[pub][0];
  const works = pub === "works";
  const index = parseHTML(await load(works ? base : base + "issues")).document;
  const selector = works ? "a[href]" : ".issues-list h2 a[href]";
  const pattern = works ? /^\/issue-\d{1,4}\/?$/ : /^\/issues\/\d{1,4}\/?$/;
  const urls = new Set<string>();
  for (const a of index.querySelectorAll(selector)) {
    const href = a.getAttribute("href")!;
    if (!URL.canParse(href, base)) continue;
    const url = new URL(href, base);
    if (url.origin + "/" === base && pattern.test(url.pathname))
      urls.add(
        url.origin + url.pathname.replace(/\/$/, "") + (works ? "/" : ""),
      );
  }
  if (!urls.size) throw Error("No numbered editions in the archive");
  const issues: Issue[] = [];
  const errors: string[] = [];
  for (const url of urls) {
    try {
      const issue = await readIssue(pub, url, load);
      if (issue.url !== url) throw Error("Mismatched edition");
      issues.push(issue);
    } catch (e) {
      errors.push(url + ": " + (e instanceof Error ? e.message : String(e)));
    }
  }
  return { issues, errors };
}

// RSS discovers a new edition. The publisher's contents control ordering.
// The other three publishers can be read without any feed at all.
export async function latest(pub: Publisher, load = page): Promise<Issue> {
  return readIssue(pub, templates[pub][0], load);
}

async function readIssue(
  pub: Publisher,
  start: string,
  load: typeof page,
): Promise<Issue> {
  const [home, selector, row, author, image] = templates[pub];
  let url = start;
  const source = await load(start);
  let d: Document =
    pub === "newyorker"
      ? (new DOMParser().parseFromString(
          source,
          "text/xml",
        ) as unknown as Document)
      : parseHTML(source).document;
  let number = "",
    edition = "";
  if (pub === "works") {
    const path =
      start !== home
        ? new URL(start).pathname
        : Array.from(d.querySelectorAll("a[href]"), (a) =>
            a.getAttribute("href")!,
          ).find((s) => /^\/(?:issue-)\d+\/$/.test(s));
    if (!path) throw Error("No issue link");
    number = path.split("-")[1]!.replace("/", "");
    url = new URL(path, home).href;
    if (start === home) d = parseHTML(await load(url)).document;
    edition = "Issue " + number;
    const heading = plain(
      d.querySelector("h1.issue-card__title-bar-text")?.textContent,
    );
    if (heading && heading !== edition) throw Error("Mismatched edition");
  } else if (pub === "newyorker") {
    const path = Array.from(
      d.querySelectorAll("item"),
      (i) =>
        plain(i.querySelector("link")?.textContent) ||
        plain(i.querySelector("guid")?.textContent),
    )
      .map(
        (link) =>
          link.match(
            /^https:\/\/www\.newyorker\.com\/magazine\/(\d{4}\/\d{2}\/\d{2})\//,
          )?.[1],
      )
      .find(Boolean);
    if (!path) throw Error("No dated magazine story");
    url = "https://www.newyorker.com/magazine/" + path;
    number = path.replaceAll("/", "-");
    edition =
      plain(d.querySelector("channel > title")?.textContent).replace(
        /^The New Yorker /,
        "",
      ) || number;
    d = parseHTML(await load(url)).document;
  } else if (pub === "asterisk") {
    const label = plain(d.querySelector("h1")?.textContent);
    number = label.match(/^\d+/)?.[0] ?? "";
    url = home + "issues/" + number;
    edition = "№ " + label.replace(": ", " · ");
  } else {
    edition = plain(d.querySelector("h1")?.textContent);
    const date = Date.parse("1 " + edition + " UTC");
    if (!Number.isFinite(date)) throw Error("Missing issue date");
    number = new Date(date).toISOString().slice(0, 7);
    url = home + "toc/" + number.replace("-", "/") + "/";
  }
  if (!number) throw Error("No issue number");
  const stories = new Map<string, Story>();
  for (const a of d.querySelectorAll(selector)) {
    const href = a.getAttribute("href");
    if (!href) continue;
    let u: URL;
    try {
      u = new URL(href, url);
    } catch {
      continue;
    }
    if (publisherFor(u.href) !== pub) continue;
    if (
      pub === "works"
        ? !/^\/issue\/[^/]+\/?$/.test(u.pathname)
        : pub === "atlantic"
          ? !u.pathname
              .replace("/archive/", "/")
              .startsWith("/magazine/" + number.replace("-", "/") + "/")
          : !u.pathname.startsWith(new URL(url).pathname + "/")
    )
      continue;
    const link = canonicalURL(u.href);
    const title = plain((a.querySelector("h3") ?? a).textContent);
    if (!link || !title || /^read more/i.test(title) || stories.has(link))
      continue;
    const authors = Array.from(
      a.closest(row)?.querySelectorAll(author) ?? [],
      (el) => plain(el.textContent).replace(/^By /, ""),
    ).filter(Boolean);
    stories.set(link, {
      id: await articleId(link),
      url: link,
      title,
      byline: [...new Set(authors)].join(" & ") || undefined,
    });
  }
  if (stories.size < 3 || stories.size > 100)
    throw Error("Unexpected contents length");
  const img = d.querySelector(image);
  const large =
    (pub === "asterisk" || pub === "works") &&
    img
      ?.getAttribute("srcset")
      ?.match(/(?:^|,\s*)(\S+)\s+6(?:00|40)w(?:,|$)/)?.[1];
  const src = large || img?.getAttribute("src");
  const cover = src ? new URL(src, url).href : undefined;
  return {
    publisher: pub,
    id: pub + "-" + number,
    edition,
    url,
    cover,
    stories: [...stories.values()],
  };
}

export class MagazineReader {
  private browser?: Browser;
  private direct = new ArticleText();
  async read(pub: Publisher, url: string) {
    if (publisherFor(url) !== pub) throw Error("Unknown story");
    if (pub === "atlantic" || pub === "newyorker") {
      try {
        this.browser ??= await chromium.launch();
        const raw = await readThroughUnwall(this.browser, url);
        if (raw) {
          const result = fromHTML(raw, url);
          const text = clean(result.content, url, {
            title: result.title,
            author: result.author,
            subtitle: result.description,
          });
          if (text.words >= UNWALL_MIN_WORDS)
            return {
              ...text,
              byline: result.author,
              published: result.published,
              via: "unwall",
            };
        }
      } catch {
        /* An unavailable Unwall frame still permits a publisher read. */
      }
    }
    return { ...(await this.direct.read(url)), via: "publisher" };
  }
  async close() {
    await this.browser?.close();
    await this.direct.close();
  }
}
