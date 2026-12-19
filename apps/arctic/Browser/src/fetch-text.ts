/**
 * Fetches the text of saved articles that have none. The phone does not
 * upload its text, and the web cannot fetch another site, so the shared API
 * fetches the page (`POST /api/arctic/page`, apps/sync-server/src/preview.ts)
 * and this browser extracts the article with Defuddle (`extractPage`), as
 * the Article text page does. The text is saved to the account
 * (`saveCopy`, source "extractor", as `wb arctic` saves it) by every
 * writer's rules: not a browser check or X's sign-in page, not a paywall's
 * teaser (src/paywall.ts), and `copyProblem` (120 words or more, and no
 * copy already).
 *
 * After each sync, up to 12 of them, newest saved first, two at a time
 * (`fetchMissingText`): online, not with Save-Data, and at most 12 in four
 * minutes, so each five-minute sync fetches about 12, a long backlog fills
 * over hours, and the syncs that new text starts do not chain rounds. A new link and an opened
 * article go first (`fetchTextNow`). A page that gave no text waits a day
 * in this browser before it is asked for again; the reason stays for the
 * reader (`useTextFetch`).
 */
import {
  isChallengePage,
  isXSignIn,
  xArticleURL,
} from "@workbench/arctic-links";
import { useSyncExternalStore } from "react";
import { API_ORIGIN } from "./api";
import type { Article } from "./articles";
import { cleanArticle, countWords } from "./content";
import { copyProblem, saveCopy } from "./copy";
import { extractPage } from "./extract";
import { saveData } from "./offline";
import { isTeaser, onUnwallList } from "./paywall";
import { articles } from "./state";
import type { Session } from "./sync/session";

/** Pages at once. */
const AT_ONCE = 2;
/** Pages in the background in four minutes, a little less than the sync interval. */
const PER_ROUND = 12;
const ROUND_MS = 4 * 60_000;
/** A page that gave no text is not asked for again for a day. */
const RETRY_MS = 24 * 60 * 60_000;
/** After a week a failure is forgotten: retried, or the article is gone. */
const FORGET_MS = 7 * RETRY_MS;
const KEY = "arctic:text-fetch";

type Failure = { failed: string; at: number };
/** An article's text fetch in this browser: under way, or why it gave no text and when. */
export type TextFetch = "fetching" | Failure | undefined;
/** What one fetch came to. "stop" is a failure that is not the page's: offline, signed out, busy. */
type Outcome = "saved" | "skipped" | "stop" | { failed: string };

const running = new Map<string, Promise<Outcome>>();
let failures = readFailures();
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((listener) => listener());

function readFailures(): Record<string, Failure> {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as unknown;
    return Object.fromEntries(
      Object.entries(saved && typeof saved === "object" ? saved : {}).filter(
        ([, value]) =>
          typeof value?.failed === "string" && typeof value?.at === "number",
      ),
    );
  } catch {
    return {};
  }
}

/** Notes why an article's page gave no text, or clears the note. */
function remember(id: string, failed?: string) {
  const now = Date.now();
  const next: Record<string, Failure> = {};
  for (const [key, value] of Object.entries(failures))
    if (key !== id && now - value.at < FORGET_MS) next[key] = value;
  if (failed) next[id] = { failed, at: now };
  failures = next;
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* Storage is blocked: the note lasts until the page closes. */
  }
  emit();
}

// Another tab's notes count here too.
window.addEventListener("storage", (event) => {
  if (event.key !== KEY) return;
  failures = readFailures();
  emit();
});

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** Whether this browser is fetching an article's text, or why its page gave none. */
export function useTextFetch(articleId: string): TextFetch {
  return useSyncExternalStore(subscribe, () =>
    running.has(articleId) ? "fetching" : failures[articleId],
  );
}

const latest = (session: Session, id: string) =>
  articles(session).find((article) => article.id === id);

/** A short reason from the API's refusal, in the words `wb arctic` uses. */
function refusal(status: number, message: string, listed: boolean) {
  const http = /HTTP (\d+)/.exec(message)?.[1];
  if (http) return listed ? `paywall (HTTP ${http})` : `HTTP ${http}`;
  if (status === 504) return "too slow";
  if (/not a web page/.test(message)) return "not a web page";
  if (/larger than/.test(message)) return "too large";
  if (/redirects/.test(message)) return "too many redirects";
  if (status === 403) return "not a public page";
  return "could not load";
}

/** The page and its address after redirects, from the shared API. */
async function requestPage(
  url: string,
  listed: boolean,
): Promise<
  { url: string; html: string; xPayload?: string } | "stop" | { failed: string }
> {
  let response: Response;
  try {
    response = await fetch(`${API_ORIGIN}/api/arctic/page`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ url }),
      signal: AbortSignal.timeout(30_000),
    });
  } catch {
    return "stop";
  }
  const body = (await response.json().catch(() => ({}))) as {
    url?: unknown;
    html?: unknown;
    xPayload?: unknown;
    error?: unknown;
  };
  if (response.ok)
    return typeof body.url === "string" && typeof body.html === "string"
      ? {
          url: body.url,
          html: body.html,
          ...(typeof body.xPayload === "string"
            ? { xPayload: body.xPayload }
            : {}),
        }
      : "stop";
  // Signed out, too many pages this minute, or the API's own failure.
  if (
    response.status === 401 ||
    response.status === 429 ||
    (response.status >= 500 &&
      response.status !== 502 &&
      response.status !== 504)
  )
    return "stop";
  return {
    failed: refusal(response.status, String(body.error ?? ""), listed),
  };
}

/** Waits for the browser to be idle, so extraction does not hold up a scroll. */
const idle = () =>
  new Promise<void>((resolve) =>
    "requestIdleCallback" in window
      ? requestIdleCallback(() => resolve(), { timeout: 2000 })
      : setTimeout(resolve, 0),
  );

async function fetchText(
  session: Session,
  id: string,
  background: boolean,
): Promise<Outcome> {
  const article = latest(session, id);
  if (!article || article.copy || !session.copiesRestored) return "skipped";
  const listed = await onUnwallList(article.url);
  let page = await requestPage(article.url, listed);
  if (page === "stop" || "failed" in page) return page;
  if (!page.xPayload) {
    if (isXSignIn(page.url)) return { failed: "X asks to sign in" };
    if (isChallengePage(page.html)) return { failed: "browser check" };
    // A post that carries an X Article: the Article's own page has the text.
    const xArticle = xArticleURL(page.html, page.url);
    if (xArticle) {
      const other = await requestPage(xArticle, false);
      if (other !== "stop" && "html" in other) page = other;
    }
  }
  if (background) await idle();
  const extracted = await extractPage(
    page.html,
    page.url,
    page.xPayload,
  ).catch(() => undefined);
  if (!extracted) return { failed: "no article text" };
  const html = cleanArticle(extracted.body, article.url, {
    title: article.title,
    subtitle: article.subtitle,
    author: extracted.byline,
  });
  const words = countWords(html);
  const paywalled =
    listed || extracted.paywalled || (await onUnwallList(page.url));
  if (isTeaser(paywalled, words)) return { failed: "paywall preview" };
  // Text from another device may have arrived while the page loaded.
  const current = latest(session, id);
  if (!current || current.copy) return "skipped";
  const problem = copyProblem(current, html, words);
  if (problem) return { failed: problem };
  try {
    await saveCopy(session, current, extracted.body, {
      byline: extracted.byline,
      published: extracted.published,
      source: "extractor",
    });
  } catch {
    // The upload failed: the account or the network, not the page.
    return "stop";
  }
  return "saved";
}

function start(session: Session, id: string, background: boolean) {
  const work = fetchText(session, id, background)
    .catch((): Outcome => "stop")
    .then((outcome) => {
      if (typeof outcome === "object") remember(id, outcome.failed);
      else if (outcome === "saved" && failures[id]) remember(id);
      return outcome;
    })
    .finally(() => {
      running.delete(id);
      emit();
    });
  running.set(id, work);
  emit();
  return work;
}

/** Background fetches in the last four minutes, and the round under way. */
let recent: number[] = [];
let round: Promise<unknown> | undefined;

/**
 * After a sync: fetches the text of saved articles that have none, newest
 * saved first, two at a time, within the budget. A page that failed in the
 * last day waits.
 */
export function fetchMissingText(session: Session) {
  if (round || !navigator.onLine || saveData() || !session.copiesRestored)
    return;
  const now = Date.now();
  recent = recent.filter((at) => now - at < ROUND_MS);
  const queue = articles(session)
    .filter(
      (article) =>
        article.saved &&
        !article.copy &&
        !running.has(article.id) &&
        !(now - (failures[article.id]?.at ?? 0) < RETRY_MS),
    )
    .sort((a, b) => (b.savedAt ?? 0) - (a.savedAt ?? 0))
    .slice(0, Math.max(0, PER_ROUND - recent.length));
  if (!queue.length) return;
  const next = async () => {
    for (let article = queue.shift(); article; article = queue.shift()) {
      if (!navigator.onLine) return;
      recent.push(Date.now());
      if ((await start(session, article.id, true)) === "stop") queue.length = 0;
    }
  };
  round = Promise.all(Array.from({ length: AT_ONCE }, next)).finally(() => {
    round = undefined;
  });
}

/**
 * Fetches one article's text now, if it has none: a link just saved here,
 * or an article opened without text. It does not wait out a failure's day,
 * the round's budget or Save-Data, since the reader asked for this one.
 * Resolves when the fetch ends, whatever came of it (see `useTextFetch`).
 */
export async function fetchTextNow(
  session: Session,
  article: Pick<Article, "id">,
): Promise<void> {
  const busy = running.get(article.id);
  if (busy) {
    await busy;
    return;
  }
  const current = latest(session, article.id);
  if (!current || current.copy || !navigator.onLine || !session.copiesRestored)
    return;
  await start(session, article.id, false);
}
