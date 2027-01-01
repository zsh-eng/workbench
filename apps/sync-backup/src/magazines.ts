import { arcticFetch, openNamespace } from "./arctic";
import {
  publisherFor,
  issuePrefix,
  type Publisher,
  type Issue,
} from "../../arctic/Browser/src/magazines/model";
import {
  publicationArchive,
  latest,
  MagazineReader,
} from "../../arctic/Browser/scripts/magazines";
import { copyProblem, copyRecord } from "../../arctic/Browser/src/copy";

// Keep the library strictly read-only. An issue is an index in the web
// content namespace. Only a deliberate bookmark creates a library record.
export async function refreshMagazines(options: {
  origin: string;
  token: string;
  apply: boolean;
  limit: number;
  archive?: "asterisk" | "works";
  loadPage?: (url: string) => Promise<string>;
  load?: typeof latest;
  reader?: Pick<MagazineReader, "read" | "close">;
}) {
  const { origin, token, apply, limit } = options;
  const send = arcticFetch(origin, token);
  const [library, content] = await Promise.all(
    ["arctic", "arctic-content"].map((ns) => openNamespace(origin, send, ns)),
  );
  const pubs = new Set<Publisher>();
  for (const key of library.keys()) {
    if (!key.startsWith("article/")) continue;
    const record = library.live(key),
      state = library.live("library/" + key.slice(8));
    if (!state || !record || JSON.parse(state).saved !== true) continue;
    const pub = publisherFor(JSON.parse(record).url);
    if (pub) pubs.add(pub);
  }
  const discovered: Issue[] = [];
  const errors: string[] = [];
  for (const pub of pubs) {
    try {
      if (options.archive) {
        if (pub !== options.archive) continue;
        const batch = await publicationArchive(pub, options.loadPage);
        discovered.push(...batch.issues);
        errors.push(...batch.errors);
      } else {
        discovered.push(await (options.load ?? latest)(pub));
      }
    } catch (e) {
      errors.push(pub + ": " + (e instanceof Error ? e.message : String(e)));
    }
  }
  const issues: Issue[] = [];
  for (const issue of discovered) {
    try {
      const key = issuePrefix + issue.id;
      const value = JSON.stringify(issue);
      if (apply && value !== content.live(key))
        await content.push([{ key, value }]);
      issues.push(issue);
    } catch (e) {
      errors.push(
        issue.id + ": " + (e instanceof Error ? e.message : String(e)),
      );
    }
  }
  const reader = options.reader ?? new MagazineReader();
  const known = new Set(content.keys());
  const ready = (id: string) => !!content.live("content/" + id);
  // Interleave publishers. Rotate the starting point daily, so failures
  // at the beginning of one issue cannot starve the rest.
  const queue = issues
    .flatMap((issue) =>
      issue.stories.map((story, i) => ({ story, pub: issue.publisher, i })),
    )
    .sort((a, b) => a.i - b.i);
  const offset =
    (Math.floor(Date.now() / 86400000) * limit) % Math.max(queue.length, 1);
  const pending = [...queue.slice(offset), ...queue.slice(0, offset)].filter(
    ({ story }) => !known.has("content/" + story.id),
  );
  const results: { id: string; status: string }[] = [];
  const awake = setInterval(() => {}, 1000);
  try {
    if (apply)
      for (const { story, pub } of pending.slice(0, limit)) {
        if (ready(story.id)) continue;
        try {
          const text = await reader.read(pub, story.url);
          const problem = text.html
            ? copyProblem({}, text.html, text.words!)
            : "source only";
          if (problem || !text.html) {
            results.push({ id: story.id, status: problem ?? "unavailable" });
            continue;
          }
          const bytes = new TextEncoder().encode(text.html);
          const file = await content.upload(bytes);
          await content.push(
            [
              copyRecord(story, {
                file,
                bytes: bytes.byteLength,
                words: text.words!,
                byline: text.byline || story.byline,
                published: text.published,
                source: "extractor",
              }),
            ],
            true,
          );
          results.push({ id: story.id, status: text.via });
        } catch (e) {
          errors.push(
            story.id + ": " + (e instanceof Error ? e.message : String(e)),
          );
        }
      }
  } finally {
    clearInterval(awake);
    await reader.close();
  }
  return {
    apply,
    issues: issues.map((i) => ({
      issue: i.id,
      stories: i.stories.length,
      available: i.stories.filter((s) => ready(s.id)).length,
    })),
    results,
    errors,
  };
}
