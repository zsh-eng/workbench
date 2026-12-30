import { describe, expect, it } from "vite-plus/test";
import { createDocumentDrafts, replyKey } from "@/v2/behaviors/document-drafts";
import { readComments } from "@/v2/behaviors/markdown-comments";

describe("unsubmitted comments in a window", () => {
  it("holds Send until every writer of that file has finished, including after remount", () => {
    const drafts = createDocumentDrafts();
    const first = drafts("review:a").beginWrite();
    expect(drafts("review:a").saving()).toBe(true);
    expect(drafts("review:b").saving()).toBe(false);
    const second = drafts("review:a").beginWrite();
    first();
    expect(drafts("review:a").saving()).toBe(true);
    second();
    expect(drafts("review:a").saving()).toBe(false);
  });
  it("retains the matching reply, even if a different note or a newer review reuses the number", () => {
    const drafts = createDocumentDrafts();
    const thread = (body: string) =>
      readComments("Words[^c1]\n\n[^c1]: **You** · 7 Dec 10:05\n    " + body + "\n").threads[0]!;
    const first = thread("One");
    const key = replyKey(first);
    drafts("a").editReply(key, "Local reply");
    expect(drafts("a").reply(key)).toBe("Local reply");
    expect(drafts("a").active([first])).toBe("c1");
    expect(drafts("a").active([thread("Two")])).toBeUndefined();
    expect(drafts("b").reply(key)).toBeUndefined();
    drafts("a").editReply(key, "");
    expect(drafts("a").active([first])).toBeUndefined();
  });
  it("keeps line and prose drafts apart and drops them on cancellation", () => {
    const drafts = createDocumentDrafts();
    const anchor = { path: "README.md", line: 3 };
    drafts("a").editLine(anchor, "On the change", "Code");
    drafts("a").editComment({
      source: "Word",
      words: { start: 1, end: 1, words: "Word", earlier: 0 },
      body: "On the prose",
    });
    expect(drafts("a").line(anchor.path)?.anchor).toEqual(anchor);
    expect(drafts("b").line(anchor.path)).toBeUndefined();
    expect(drafts("a").comment()?.body).toBe("On the prose");
    drafts("a").editComment();
    drafts("a").editLine(anchor, "");
    expect(drafts("a").line(anchor.path)).toBeUndefined();
    expect(drafts("a").comment()).toBeUndefined();
  });
});

it("keeps each unconfirmed write in its own file, apart from a newer draft", () => {
  const drafts = createDocumentDrafts();
  const here = drafts("review:1");
  const other = drafts("review:2");
  let updates = 0;
  const stop = here.subscribe(() => {
    updates++;
  });
  here.editReply("c1", "One more question");
  here.keep("First comment", "Read only");
  here.keep("Second comment", "Review changed");
  const list = here.unconfirmed();
  expect(list.map((item) => item.body)).toEqual(["First comment", "Second comment"]);
  expect(drafts("review:1").unconfirmed()).toBe(list);
  expect(other.unconfirmed()).toHaveLength(0);
  here.discard(list[0]!.id);
  expect(here.unconfirmed()).toEqual([list[1]]);
  expect(here.reply("c1")).toBe("One more question");
  stop();
  here.discard(list[1]!.id);
  expect(here.unconfirmed()).toHaveLength(0);
  expect(updates).toBe(3);
});
