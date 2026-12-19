import {
  isBodyAvatarOrChromeImage,
  sameImageURL,
} from "@workbench/arctic-links";
import type { Article } from "./articles";
import { cleanArticle } from "./content";
import type { Session } from "./sync/session";

/**
 * An article's cleaned text. `withoutLead` is set when the text starts with
 * the article's cover image: it is the same text without that image.
 * `suppressCover` is set when the text opens immediately with a distinct
 * editorial hero image, so the OG cover is hidden without removing the body's
 * own image.
 */
export type Text =
  | {
      file: string;
      html: string;
      withoutLead?: string;
      suppressCover?: boolean;
    }
  | { file: string; error: string };

const pending = new Map<string, Promise<Text>>();
const settled = new Map<string, Text>();
// Cleaned texts are a few hundred kilobytes at most; two dozen cover a
// session of opening, returning, and prefetching what is on screen.
const KEEP = 24;
// The image objects stay referenced, so their decoded pictures stay in memory.
const images = new Map<
  string,
  { image: HTMLImageElement; decoded: Promise<void> }
>();

const keyOf = (article: Article) =>
  `${article.id} ${article.copy?.file} ${article.image ?? ""}`;

/** Reads and cleans the text once; the last few stay ready for Back and Forward. */
export function articleText(session: Session, article: Article) {
  const file = article.copy?.file;
  if (!file) return Promise.resolve(undefined);
  const key = keyOf(article);
  let work = pending.get(key);
  if (!work) {
    work = session.readFile(file).then(
      (html): Text => {
        const doc = new DOMParser().parseFromString(
          cleanArticle(html, article.url, {
            title: article.title,
            subtitle: article.subtitle,
            author: article.copy?.byline,
          }),
          "text/html",
        );
        const match = article.image
          ? leadImage(doc.body, article.image, article.copy?.byline)
          : null;
        if (!match) return { file, html: doc.body.innerHTML };
        match.image.setAttribute("data-lead", "");
        match.image.removeAttribute("loading");
        const full = doc.body.innerHTML;
        if (match.kind === "opening") {
          return { file, html: full, suppressCover: true };
        }
        (match.image.closest("figure") ?? match.image).remove();
        return { file, html: full, withoutLead: doc.body.innerHTML };
      },
      (): Text => ({
        file,
        error: "The text could not load. Check your connection.",
      }),
    );
    pending.set(key, work);
    void work.then((text) => {
      settled.set(key, text);
      if ("error" in text) pending.delete(key);
      for (const old of [...pending.keys()].slice(0, -KEEP)) {
        pending.delete(old);
        settled.delete(old);
      }
    });
  }
  return work;
}

/**
 * Reads, cleans, and decodes ahead of a likely open, so the page appears with
 * its text and cover in the first frame. A pointer that rests on a card, a
 * touch that starts on it, or a card on screen while the browser is idle all
 * start it; a second start is free.
 */
export function prefetch(session: Session, article: Article) {
  if (article.copy && !pending.has(keyOf(article)))
    void articleText(session, article);
  if (article.image && !images.has(article.image)) {
    const image = new Image();
    image.referrerPolicy = "no-referrer";
    image.decoding = "async";
    image.src = article.image;
    images.set(article.image, {
      image,
      decoded: image.decode().catch(() => {}),
    });
    for (const old of [...images.keys()].slice(0, -KEEP)) images.delete(old);
  }
}

/**
 * What idle time may prefetch: the texts this browser keeps, and the first
 * few on screen from the network, as the phone preloads its visible rows.
 * With Save-Data on, the network waits for a sign of intent.
 */
export async function idlePrefetchable(session: Session, articles: Article[]) {
  const saveData =
    (navigator as Navigator & { connection?: { saveData?: boolean } })
      .connection?.saveData === true;
  const kept = await session.keptFiles();
  let fetched = 0;
  return articles.filter(
    (article) =>
      !article.copy ||
      kept.has(article.copy.file) ||
      pending.has(keyOf(article)) ||
      (!saveData && fetched++ < 6),
  );
}

/**
 * Whether a loaded image can be a cover: a blank spacer (WordPress's
 * blank.jpg) or a site icon is too small to fill one.
 */
export const isCover = (image: HTMLImageElement) => image.naturalWidth >= 300;

/** Waits for a prefetched cover to decode, so a page change shows it whole. */
export function decodedImage(src: string | undefined) {
  return (src && images.get(src)?.decoded) || Promise.resolve();
}

/** The text when it is ready now, so the first render can place the cover. */
export function readyText(article: Article) {
  return settled.get(keyOf(article));
}

function charsBefore(body: HTMLElement, image: HTMLImageElement) {
  const before = body.ownerDocument.createRange();
  before.setStart(body, 0);
  before.setEndBefore(image.closest("figure") ?? image);
  return before.toString().trim().length;
}

function isSmallInlineImage(image: HTMLImageElement) {
  const width = Number(image.getAttribute("width")) || 0;
  const height = Number(image.getAttribute("height")) || 0;
  return (width > 0 && width < 200) || (height > 0 && height < 100);
}

function samePlatformReupload(src: string, cover: string) {
  try {
    const a = new URL(src);
    const b = new URL(cover);
    // Beehiiv stores the OG thumbnail and opening body image under separate asset UUIDs.
    if (
      a.hostname === "media.beehiiv.com" &&
      b.hostname === "media.beehiiv.com" &&
      a.pathname.includes("/uploads/asset/file/") &&
      b.pathname.includes("/uploads/asset/file/")
    )
      return true;
    // Substack/S3 re-uploads of the same image keep identical original `_WxH` dimensions.
    const dimA = /_(\d{3,4}x\d{3,4})\.[a-z0-9]+$/i.exec(
      decodeURIComponent(a.pathname),
    )?.[1];
    const dimB = /_(\d{3,4}x\d{3,4})\.[a-z0-9]+$/i.exec(
      decodeURIComponent(b.pathname),
    )?.[1];
    if (dimA && dimA === dimB && a.hostname === b.hostname) return true;
  } catch {
    /* Ignore malformed URLs. */
  }
  return false;
}

/**
 * Finds the lead image near the start of the body:
 * - `"same"`: matches the cover image URL (unwrapping proxies and CDN IDs)
 *   within the first 1,000 characters, or replaces a Substack quote card.
 * - `"opening"`: a platform re-upload (e.g. Beehiiv separate asset UUIDs or
 *   Substack matching original `_WxH` dimensions) right at the top of the body
 *   (<= 40 characters before it), hiding the OG cover without removing the
 *   body's own image.
 */
function leadImage(
  body: HTMLElement,
  cover: string,
  author?: string,
): { image: HTMLImageElement; kind: "same" | "opening" } | null {
  const candidates = [...body.querySelectorAll("img")]
    .filter((image) => {
      const src = image.getAttribute("src") ?? "";
      const width = Number(image.getAttribute("width")) || 0;
      const height = Number(image.getAttribute("height")) || 0;
      return !isBodyAvatarOrChromeImage({
        src,
        alt: image.getAttribute("alt") ?? "",
        width,
        height,
        author,
      });
    })
    .slice(0, 4);

  for (const [index, image] of candidates.entries()) {
    const src = image.getAttribute("src") ?? "";
    const before = charsBefore(body, image);
    if (sameImageURL(src, cover) && before <= 1000)
      return { image, kind: "same" };
    if (
      index === 0 &&
      cover.includes("post_selection_image") &&
      before <= 600
    )
      return { image, kind: "same" };
  }

  const first = candidates[0];
  if (
    first &&
    !isSmallInlineImage(first) &&
    charsBefore(body, first) <= 40 &&
    samePlatformReupload(first.getAttribute("src") ?? "", cover)
  ) {
    return { image: first, kind: "opening" };
  }

  return null;
}
