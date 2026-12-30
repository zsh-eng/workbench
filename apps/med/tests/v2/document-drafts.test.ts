import { describe, expect, it } from "vite-plus/test";
import { createDocumentDrafts, replyKey } from "@/v2/behaviors/document-drafts";
import { readComments } from "@/v2/behaviors/markdown-comments";

describe("unsubmitted comments in a window", () => {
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
