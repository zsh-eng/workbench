/**
 * Shared date normalization, cover-image filtering, avatar detection, and
 * duplicate-image matching used across Arctic Web, native Arctic's WebView
 * bundle (`apps/arctic/Web/reader.js`), `sync-server`, and `wb arctic`.
 */

const MIN_YEAR = 1900;
const MONTH_NAMES: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

function validYMD(year: number, month: number, day: number, nowYear: number) {
  if (year < MIN_YEAR || year > nowYear + 1) return false;
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const check = new Date(Date.UTC(year, month - 1, day));
  return (
    check.getUTCFullYear() === year &&
    check.getUTCMonth() === month - 1 &&
    check.getUTCDate() === day
  );
}

function pad2(value: number) {
  return String(value).padStart(2, "0");
}

/**
 * Normalizes a Defuddle or metadata date string into an ISO calendar date
 * (`YYYY-MM-DD`). Returns undefined for missing, unparseable, or out-of-range
 * dates.
 */
export function normalizePublishedDate(
  value: unknown,
  now = new Date(),
): string | undefined {
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (!text || text.length > 80) return undefined;
  const nowYear = now.getUTCFullYear();

  // Leading YYYY-MM-DD (including full ISO-8601 timestamps): keep its calendar date.
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]|$)/.exec(text);
  if (iso) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    return validYMD(year, month, day, nowYear)
      ? `${year}-${pad2(month)}-${pad2(day)}`
      : undefined;
  }

  // "Dec 17, 2026" / "December 17 2026"
  const mdy =
    /^(?:[A-Za-z]+,?\s+)?([A-Za-z]{3,9})\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/.exec(
      text,
    );
  if (mdy) {
    const month = MONTH_NAMES[mdy[1]!.toLowerCase()];
    const day = Number(mdy[2]);
    const year = Number(mdy[3]);
    if (month && validYMD(year, month, day, nowYear))
      return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  // "17 Dec 2026" / "17 December 2026"
  const dmy =
    /^(?:[A-Za-z]+,?\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+([A-Za-z]{3,9})\.?,?\s+(\d{4})\b/.exec(
      text,
    );
  if (dmy) {
    const day = Number(dmy[1]);
    const month = MONTH_NAMES[dmy[2]!.toLowerCase()];
    const year = Number(dmy[3]);
    if (month && validYMD(year, month, day, nowYear))
      return `${year}-${pad2(month)}-${pad2(day)}`;
  }

  // Require a 4-digit year so Date.parse doesn't invent one from bare numbers.
  if (!/\b(19|20)\d{2}\b/.test(text)) return undefined;
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return undefined;
  const year = parsed.getUTCFullYear();
  const month = parsed.getUTCMonth() + 1;
  const day = parsed.getUTCDate();
  return validYMD(year, month, day, nowYear)
    ? `${year}-${pad2(month)}-${pad2(day)}`
    : undefined;
}

/**
 * Formats a normalized published date for display as a local calendar date
 * (so `2026-12-17` never shifts to Dec 16 in western time zones).
 */
export function formatPublishedDate(
  value: string | undefined,
  locale?: string,
  now = new Date(),
): string | undefined {
  const iso = normalizePublishedDate(value, now);
  if (!iso) return undefined;
  const [year, month, day] = iso.split("-").map(Number) as [
    number,
    number,
    number,
  ];
  return new Date(year, month - 1, day).toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    year: year === now.getFullYear() ? undefined : "numeric",
  });
}

/**
 * Splits srcset-style comma-joined URLs that occasionally leak into `img[src]`
 * (e.g. `https://a.jpg?w=600,%20https://a.jpg?w=1200`) and returns the first URL.
 */
export function firstSrcURL(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.startsWith("data:")) return trimmed;
  const match = /^(.+?)(?:,\s*|,%20)(?=https?:\/\/|\/)/i.exec(trimmed);
  return match ? match[1]!.trim() : trimmed;
}

const IMAGE_EXT = /\.(?:jpe?g|png|webp|avif|gif|svg|ico|bmp|tiff?)$/i;

/**
 * High-precision filter for profile pictures, avatars, blank spacers, and
 * non-article social cards that should never be stored or displayed as an
 * article cover image.
 */
export function isProfileImageURL(value: string, pageURL?: string): boolean {
  if (!value) return false;
  let url: URL;
  try {
    url = new URL(firstSrcURL(value));
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const path = decode(url.pathname).toLowerCase();

  // Gravatar / WordPress blavatars & blank spacer.
  if (
    /(?:^|\.)gravatar\.com$/.test(host) &&
    /^\/(?:avatar|blavatar)\//.test(path)
  )
    return true;
  if (/^s\d+\.wp\.com$/.test(host) && path === "/i/blank.jpg") return true;

  // X / Twitter avatars and static UI assets.
  if (host === "pbs.twimg.com" && path.startsWith("/profile_images/"))
    return true;
  if (
    host === "abs.twimg.com" &&
    /^\/(?:responsive-web|favicons|errors|sticky)\//.test(path)
  )
    return true;

  // Substack avatars, tiny avatar fetches, and generic subscribe card.
  if (host === "pbs.substack.com" && path.startsWith("/profile_images/"))
    return true;
  if (path.includes("/img/avatars/") || path.endsWith("/twitter/subscribe-card.jpg"))
    return true;
  if (
    host === "substackcdn.com" &&
    /\/image\/fetch\/[^/]*(?:^|,)w_(?:20|32|40|48|64|72|80|96|100|128)(?:,|$)/.test(
      path,
    )
  )
    return true;

  // GitHub user avatars and Beehiiv gradient author avatars.
  if (host === "avatars.githubusercontent.com") return true;
  if (path.includes("/static_assets/gradient_avatar_")) return true;

  // Explicit author avatar / favicon paths (never matches editorial "/profile" slugs).
  if (
    /\/_astro\/avatar\.[^/]+$/.test(path) ||
    /\/static\/author\.(?:png|jpe?g|webp|avif)$/.test(path) ||
    /\/(?:favicon\.ico|apple-touch-icon(?:-[^/]*)?\.png|\d+-?x-?\d+px-logo\.[^/]+)$/.test(
      path,
    )
  )
    return true;

  // Broken OG pointing back to the HTML article page itself (e.g. stripe.com/blog/post?q=80).
  if (pageURL) {
    try {
      const page = new URL(pageURL);
      if (
        page.hostname.toLowerCase() === host &&
        page.pathname.replace(/\/+$/, "") ===
          url.pathname.replace(/\/+$/, "") &&
        !IMAGE_EXT.test(url.pathname)
      )
        return true;
    } catch {
      /* Ignore malformed page URL. */
    }
  }

  return false;
}

export type BodyImageInfo = {
  src: string;
  alt?: string;
  width?: number;
  height?: number;
  author?: string;
};

/**
 * Identifies inline body images that are author avatars, tiny UI chrome icons,
 * or inline blur placeholders rather than editorial illustrations/photographs.
 */
export function isBodyAvatarOrChromeImage(info: BodyImageInfo): boolean {
  const src = firstSrcURL(info.src ?? "");
  if (!src) return true;
  if (src.startsWith("data:image/")) return src.length < 4000;
  if (isProfileImageURL(src)) return true;

  const alt = (info.alt ?? "").trim();
  const width = info.width && info.width > 0 ? info.width : 0;
  const height = info.height && info.height > 0 ? info.height : 0;

  let url: URL;
  try {
    url = new URL(src);
  } catch {
    return false;
  }
  const host = url.hostname.toLowerCase();
  const path = decode(url.pathname).toLowerCase();
  const full = `${path}${url.search.toLowerCase()}`;

  // Known UI chrome / badge / icon URLs.
  if (
    /\/themes\/[^/]+\/images\/close\.svg$/.test(path) ||
    /\/badge\.svg$/.test(path) ||
    host === "img.shields.io" ||
    /\/every-logo\.svg$/.test(path) ||
    /\/modal-logo-[^/]+\.svg$/.test(path) ||
    path.includes("/img/attachment_icon.svg")
  )
    return true;

  // Beehiiv square 40..128px avatar transform via Cloudflare Image Resizing.
  if (
    host === "media.beehiiv.com" &&
    /\/cdn-cgi\/image\/[^/]*width=(?:40|48|64|80|96|128)[^/]*height=(?:40|48|64|80|96|128)/.test(
      path,
    )
  )
    return true;

  // Explicit avatar alt text or Astro profile-photo bundle paths.
  if (
    /^(?:x|twitter)\s+avatar\s+for\b/i.test(alt) ||
    /^avatar\s+for\b/i.test(alt) ||
    /\/_astro\/profile[.-]/.test(path)
  )
    return true;

  // Generic avatar/headshot hints require explicit small square dimensions so
  // editorial photos without width/height attributes are never deleted.
  const avatarHint =
    /\b(?:avatar|headshot)\b/i.test(alt) ||
    /^photo of [a-z]/i.test(alt) ||
    /\/(?:avatars?|team|authors?)\//.test(full) ||
    Boolean(
      info.author &&
        alt &&
        alt.toLowerCase() === info.author.trim().toLowerCase(),
    );

  if (avatarHint && width > 0 && height > 0) {
    const maxDim = Math.max(width, height);
    if (maxDim <= 240 && Math.abs(width - height) <= 16) return true;
  }

  return false;
}

const GENERIC_STEMS = new Set([
  "original",
  "featured",
  "thumbnail",
  "thumb",
  "preview",
  "default",
  "cover",
  "hero",
  "image",
  "photo",
  "header",
  "banner",
  "social",
  "card",
  "share",
  "og",
  "og-image",
  "opengraph-image",
  "unnamed",
  "blank",
  "index",
  "asset",
  "media",
]);

const UUID_RE =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

function stableAssetId(url: URL, path: string): string | undefined {
  const host = url.hostname.toLowerCase();

  // X / Twitter media: pbs.twimg.com/media/<id>(.ext)?format=...&name=...
  if (host === "pbs.twimg.com") {
    const match = /^\/media\/([a-z0-9_-]{8,})(?:\.[a-z0-9]+)?$/i.exec(path);
    if (match) return `twimg:${match[1]!.toLowerCase()}`;
  }

  // Condé Nast (New Yorker, Wired, Vanity Fair, etc.): /photos/<24-hex>/
  if (
    /^media\.(?:newyorker|wired|vanityfair|cntraveler|gq|vogue|bonappetit|architecturaldigest)\.com$/.test(
      host,
    )
  ) {
    const match = /\/photos\/([0-9a-f]{24})\//i.exec(path);
    if (match) return `condenast:${match[1]!.toLowerCase()}`;
  }

  // The Guardian: i.guim.co.uk/img/media/<40-hex>/...
  if (host === "i.guim.co.uk") {
    const match = /\/img\/media\/([0-9a-f]{40})\//i.exec(path);
    if (match) return `guim:${match[1]!.toLowerCase()}`;
  }

  // Bloomberg: assets.bwbx.io/images/users/<ns>/<id>/vN/...
  if (host === "assets.bwbx.io") {
    const match = /\/images\/users\/[^/]+\/([a-z0-9_-]{8,})\//i.exec(path);
    if (match) return `bwbx:${match[1]!.toLowerCase()}`;
  }

  // Sanity CDN: /<40-hex>-WxH.ext
  if (host === "cdn.sanity.io") {
    const match = /\/([0-9a-f]{40})-\d+x\d+/i.exec(path);
    if (match) return `sanity:${match[1]!.toLowerCase()}`;
  }

  // Medium: miro.medium.com/.../1*<id>.ext
  if (host === "miro.medium.com") {
    const match = /\/(\d\*[a-z0-9_-]{8,})(?:\.[a-z0-9]+)?$/i.exec(path);
    if (match) return `medium:${match[1]!.toLowerCase()}`;
  }

  // The Atlantic Thumbor: match by path after /media/ (excluding generic original.*)
  if (host === "cdn.theatlantic.com" && path.includes("/media/")) {
    const after = path.slice(path.indexOf("/media/")).replace(/\/original\.[a-z0-9]+$/i, "");
    if (after.length > "/media/".length) return `atlantic:${after}`;
  }

  // UUID-addressed media (Substack S3, FT ftcms/cloudfront, Beehiiv same-asset).
  const uuid = UUID_RE.exec(path);
  if (uuid) return `uuid:${uuid[0].toLowerCase()}`;

  return undefined;
}

/**
 * Whether two image URLs name the same picture: unwraps image proxies
 * (`?url=`, `?href=`, embedded URLs, `/cdn-cgi/image/`), keys known CDNs by
 * their stable asset ID, strips rendition/size suffixes, and refuses to match
 * unrelated images that share only a generic filename like `original`.
 */
export function sameImageURL(a: string, b: string): boolean {
  const x = imageIdentity(a);
  const y = imageIdentity(b);
  if (!x || !y) return false;
  if (x.assetId && y.assetId) return x.assetId === y.assetId;
  if (x.path === y.path) return true;
  if (GENERIC_STEMS.has(x.stem) || GENERIC_STEMS.has(y.stem)) return false;

  const [short, long] =
    x.stem.length <= y.stem.length ? [x.stem, y.stem] : [y.stem, x.stem];
  // A plain short name counts only on the same path.
  if (short.length < 8 && !/\d/.test(short)) return false;
  if (long.includes(short)) return true;
  let common = 0;
  while (common < short.length && short[common] === long[common]) common++;
  // A numbered series, such as figure_1 and figure_3, holds different images.
  if (/^\d+$/.test(short.slice(common)) && /^\d+$/.test(long.slice(common)))
    return false;
  return common >= 12 && common >= short.length * 0.75;
}

function imageIdentity(src: string) {
  let url: URL;
  try {
    url = new URL(firstSrcURL(src));
  } catch {
    return null;
  }
  // Next.js/Vercel/Unwall pass ?url=, Cloudflare/Astro pass ?href=,
  // Substack/Cloudinary embed the encoded URL in the path.
  for (let depth = 0; depth < 3; depth++) {
    const inner =
      url.searchParams.get("url") ??
      url.searchParams.get("href") ??
      decode(url.pathname).match(/https?:\/\/.*/)?.[0];
    if (!inner) break;
    try {
      url = new URL(inner, url);
    } catch {
      break;
    }
  }
  const path = decode(url.pathname)
    .replace(/^\/cdn-cgi\/image\/[^/]+/, "")
    .toLowerCase();
  const assetId = stableAssetId(url, path);

  let stem = (path.split("/").pop() ?? "").replace(
    /\.(?:jpe?g|png|webp|avif|gif|svg)$/,
    "",
  );
  // Strip Astro build hashes inside /_astro/ (e.g. photo.CtSiXO2j_Z1a2b3)
  if (path.includes("/_astro/")) {
    stem = stem.replace(/\.[a-z0-9_-]{6,}(?:_[a-z0-9_-]{4,})?$/, "");
  }
  for (let previous = ""; previous !== stem; ) {
    previous = stem;
    stem = stem
      // NYT rendition suffixes (facebookJumbo, mobileMasterAt3x, superJumbo, etc.)
      .replace(
        /-(?:facebookjumbo|mobilemasterat3x|superjumbo|jumbo|articlelarge|verticaltwobythree\d+|square\d+|thumblarge|popup|mediumsquareat3x|master\d+)(?:-v\d+)?$/,
        "",
      )
      // Hugo image fingerprints (_hu_813f07a14a448101)
      .replace(/_hu_[0-9a-f]{8,}$/, "")
      // Generic size / crop / hash suffixes
      .replace(
        /[-_.](\d+x\d+|scaled|original|fill-\d+x\d+|v\d+|[0-9a-f]{8})$/,
        "",
      );
  }
  if (!stem && !assetId) return null;
  return {
    assetId,
    path: `${url.hostname.toLowerCase()}${path.replace(/[^/]*$/, stem)}`,
    stem,
  };
}

function decode(value: string) {
  for (let step = 0; step < 3; step++) {
    try {
      const next = decodeURIComponent(value);
      if (next === value) break;
      value = next;
    } catch {
      break;
    }
  }
  return value;
}
