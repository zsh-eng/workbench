import type { RecordStorage } from "../sync/storage";
import type { Copy } from "../articles";

export const publishers = {
  asterisk: { name: "Asterisk", domain: "asteriskmag.com" },
  works: { name: "Works in Progress", domain: "worksinprogress.co" },
  newyorker: { name: "The New Yorker", domain: "newyorker.com" },
  atlantic: { name: "The Atlantic", domain: "theatlantic.com" },
};
export type Publisher = keyof typeof publishers;
export type Story = {
  id: string;
  url: string;
  title: string;
  byline?: string;
  copy?: Copy;
};
export type Issue = {
  id: string;
  publisher: Publisher;
  edition: string;
  url: string;
  cover?: string;
  stories: Story[];
};
export const issuePrefix = "magazine/";
export function publisherFor(url: string) {
  try {
    const u = new URL(url);
    if (u.protocol !== "https:" || u.username || u.password || u.port) return;
    return (Object.keys(publishers) as Publisher[]).find(
      (k) => publishers[k].domain === u.hostname.replace(/^www\./, ""),
    );
  } catch {
    return;
  }
}

// Issue records contain the ordered table of contents. Text remains in
// the usual content/<article id> file, including after Save to Inbox.
export function issues(store: RecordStorage) {
  const all: Issue[] = [];
  for (const key of store.keys()) {
    if (!key.startsWith(issuePrefix)) continue;
    const item = store.view(key);
    if (!item || item.isDeleted) continue;
    try {
      const issue: Issue = JSON.parse(item.value);
      if (
        !issue.publisher ||
        publisherFor(issue.url) !== issue.publisher ||
        issuePrefix + issue.id !== key ||
        !issue.stories.length ||
        typeof issue.edition !== "string"
      )
        continue;
      for (const s of issue.stories) {
        if (
          !/^[a-f0-9]{64}$/.test(s.id) ||
          typeof s.title !== "string" ||
          publisherFor(s.url) !== issue.publisher
        )
          throw Error("Invalid story");
        delete s.copy;
        const row = store.view("content/" + s.id);
        if (row && !row.isDeleted) {
          const copy = JSON.parse(row.value);
          if (/^xxh64:[a-f0-9]{16}$/.test(copy.file) && copy.url === s.url)
            s.copy = copy;
        }
      }
      all.push(issue);
    } catch {
      /* An incomplete record must not hide other issues. */
    }
  }
  return all.sort(
    (a, b) =>
      a.publisher.localeCompare(b.publisher) ||
      b.id.localeCompare(a.id, undefined, { numeric: true }),
  );
}
