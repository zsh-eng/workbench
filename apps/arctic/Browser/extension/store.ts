import { articleId, canonicalURL, newLinkRecords, linkTitle } from "@workbench/arctic-links";
import { duplicateHeading } from "./match";
import { deviceId } from "../src/sync/session";
import { swiftNow } from "../src/sync/swift";
import { extractPage } from "../src/extract";
import { saveCopy } from "../src/copy";
import { readAnnotation, readAnnotations, saveAnnotation } from "../src/annotations";
import { positions, validPosition } from "../src/position";
import { articles } from "../src/state";
import type { Request, Snapshot } from "./messages";

import { profile, generation, lock } from "./account";
import { moveQueued, outcome, queueIds, setOutcome, shelfRecords } from "../src/shelfSync";
import { editLibrary, edits } from "../src/articles";

async function handle(url: string, request: Request): Promise<Snapshot | null> {
  if (canonicalURL(url) !== url) throw Error("Open a public article to use Arctic.");
  const session = await profile(request.op === "read" ? "read" : "edit");
  const id = await articleId(url);
  const current = () => articles(session).find((item) => item.id === id);
  const existing = current();
  if (request.op === "save" && !existing?.copy) {
    const extraction = await extractPage(request.html, url);
    if (extraction.paywalled) throw Error("This article is marked as paywalled.");
    const title = linkTitle(extraction.title) || new URL(url).hostname;
    await saveCopy(session, { id, url, title, subtitle: "" }, extraction.body, {
      ...extraction,
      source: "browser",
      initialOnly: true,
    });
    if (!current() && !existing)
      await session.arctic.write(
        newLinkRecords(url, id, { title, savedAt: swiftNow() }).map((row) => ({
          ...row,
          initialOnly: true,
        })),
      );
    session.syncSoon(350);
  }
  // A phone pull may have completed while Defuddle was working.
  const latestLink = current();
  if (request.op === "save" && latestLink && !latestLink.saved) {
    await editLibrary(session.arctic, latestLink, edits.save());
    session.syncSoon(350);
  }
  const article = current();
  if (!article?.saved || !article.copy) return null;
  if (request.op === "position") {
    // Tabs share one device key. A delayed message must not displace
    // the first checkpoint accepted in the same millisecond.
    const { position } = request;
    if (
      !validPosition(position) ||
      position.savedAt <= (positions(session.reading).get(id)?.savedAt ?? 0)
    )
      return null;
    const key = "session/position/" + id + "/" + deviceId();
    await session.reading.write([{ key, value: JSON.stringify(position) }]);
    session.syncSoon();
    return null;
  }
  if (request.op === "time") {
    await session.reading.write([{ key: request.key, value: request.value }]);
    session.syncSoon(3000);
    return null;
  }
  let previousRank: number | undefined;
  if (request.op === "outcome") {
    const previous = shelfRecords(session.reading).get(id);
    previousRank = previous?.rank;
    if (outcome(article, previous) !== request.expected)
      throw Error("This article changed. Check its status and try again.");
    await setOutcome(session, id, request.status, { rank: request.restoreRank });
  }
  if (request.op === "queue") {
    if (article.archived) throw Error("Move this article to Inbox first.");
    const order = queueIds(articles(session), shelfRecords(session.reading));
    if (order.includes(id) !== request.queued)
      await moveQueued(
        session,
        id,
        request.queued ? [...order, id] : order.filter((key) => key !== id),
      );
  }
  if (request.op === "favourite" && article.favourite !== request.kept) {
    await editLibrary(session.arctic, article, edits.favourite(request.kept));
    session.syncSoon(250);
  }
  if (request.op === "edit") {
    const key = "annotation/" + request.id;
    const latest = readAnnotation(session.annotations, key);
    if (!latest || latest.articleURL !== url)
      throw Error("This highlight was removed. Reopen Arctic to refresh.");
    const { note, colour, deletedAt, isHighlighted } = request.fields;
    if ((note !== undefined || deletedAt !== undefined) && request.previousNote !== latest.note)
      throw Error("This note changed. Reopen Arctic to see the latest version.");
    await session.annotations.edit(key, {
      ...(note !== undefined && { note }),
      ...(colour && { colour }),
      ...(deletedAt && { deletedAt: swiftNow() }),
      ...(isHighlighted !== undefined && { isHighlighted }),
      updatedAt: swiftNow(),
    });
    session.syncSoon();
  }
  if (request.op === "mark") {
    const item = request.item;
    if (item.articleURL !== url) throw Error("The page address changed.");
    await saveAnnotation(session, item);
  }
  // Parse inertly so the local copy never pings the publisher for media.
  const template = document.createElement("template");
  template.innerHTML = await session.readFile(article.copy.file);
  // Keep captions in the stored HTML for later. In the text-only view,
  // omit those that would describe a picture we intentionally leave out.
  for (const figure of template.content.querySelectorAll("figure")) {
    if (figure.querySelector("img,video,picture")) figure.querySelector("figcaption")?.remove();
  }
  // As in Arctic’s offline preview, keep descriptions as inert text.
  // A picture must yield its fallback img's alt before removing its sources.
  for (const image of template.content.querySelectorAll("img")) {
    const alt = image.getAttribute("alt")?.trim() ?? "";
    (image.closest("picture") ?? image).replaceWith(alt);
  }
  template.content
    .querySelectorAll("video,audio,picture,source,track")
    .forEach((el) => el.remove());
  const heading = template.content.querySelector("h1,h2,h3,p,li,pre,blockquote");
  let title = article.title;
  if (heading?.matches("h1,h2") && duplicateHeading(title, heading.textContent)) {
    title = heading.textContent.trim();
    heading.remove();
  }
  const library = articles(session);
  const latest = library.find((item) => item.id === id);
  if (!latest?.saved) return null;
  const records = shelfRecords(session.reading);
  const record = records.get(id);
  return {
    previousRank,
    shelf: {
      status: outcome(latest, record),
      queuePosition: queueIds(library, records).indexOf(id) + 1,
      kept: latest.favourite,
    },
    body: template.innerHTML,
    title,
    byline: article.copy.byline,
    marks: readAnnotations(session.annotations).filter((item) => item.articleURL === url),
    position: positions(session.reading).get(id),
  };
}
let work = Promise.resolve();
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (msg?.target !== "store" || sender.id !== chrome.runtime.id || sender.tab) return;
  if (msg.op === "logout") {
    lock();
    reply({});
    return;
  }
  work = work
    .then(async () => {
      if (msg.op === "connect") {
        await profile("connect");
        return null;
      }
      if (msg.op === "verify") {
        if (generation()) await profile();
        return null;
      }
      if (msg.op === "wake") {
        if (generation()) await (await profile()).sync();
        return null;
      }
      if (msg.lease !== generation() && (msg.lease || msg.request.op !== "read"))
        throw Error("This Arctic connection expired. Reload the article.");
      return handle(msg.url, msg.request);
    })
    .then(
      (value) => reply({ value, lease: generation() }),
      (e) => reply({ error: e.message }),
    );
  return true;
});
