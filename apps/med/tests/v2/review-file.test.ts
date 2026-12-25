import { describe, expect, it } from "vite-plus/test";
import { parseUnifiedPatchToDiffFiles } from "@/v2/app/daemon-adapter";
import { patchOfFiles } from "@/v2/behaviors/diff";
import {
  changedLines,
  codeOf,
  diffsOfPatch,
  diffsOfPatchAfter,
  quoteOf,
  showsLine,
} from "@/v2/behaviors/diff-lines";
import { SAMPLE_DIFF_FILES } from "@/v2/design/fixtures";
import { pageOf } from "@/v2/behaviors/document-page";
import { SAMPLE_REVIEW_FILE, SAMPLE_REVIEW_PATCH } from "@/v2/design/review-fixture";
import { frontMatter, parseMarkdown } from "@/v2/behaviors/markdown";
import {
  addBlockComment,
  addReply,
  readComments,
  setResolved,
} from "@/v2/behaviors/markdown-comments";
import {
  carriedThreads,
  diffPaths,
  reviewLine,
  threadsOfDiff,
  writeReviewFile,
} from "@/v2/behaviors/review-file";

// As the page of a review file reads it.
const READ = { comments: true, fields: true } as const;

const FILES = [
  "src/host/thread-store.ts",
  "src/host/thread-cache.ts",
  "src/host/thread-index.ts",
  "tests/thread-store.test.ts",
  "README.md",
];

const review = () =>
  writeReviewFile({
    title: "One file for each thread",
    fields: { repo: "workbench", base: "main @ 9f3e85d", head: "thread-store @ 4c1a9f2", pr: "" },
    files: FILES,
    author: "Claude",
    at: "6 Dec 10:05",
    quote: (anchor) => (anchor.line === 45 ? "await rename(draft, file);" : undefined),
    guide: {
      summary: "The host kept every thread in one JSON file.",
      segments: [
        {
          title: "The store writes one file",
          critical: true,
          summary: "A save wrote the whole store.",
          files: ["src/host/thread-store.ts"],
          comments: [
            {
              file: "thread-store.ts",
              line: 45,
              side: "new",
              kind: "risk",
              body: "A rename is not one step across volumes.",
            },
            {
              file: "src/host/thread-store.ts",
              line: 42,
              endLine: 44,
              side: "old",
              kind: "note",
              body: "The old write.",
            },
            {
              file: "src/host/thread-store.ts",
              side: "new",
              kind: "question",
              body: "Whole file?",
            },
          ],
        },
        {
          title: "The read path",
          files: ["src/host/thread-*.ts", "src/host/thread-store.ts"],
        },
        { title: "Tests", summary: "One test for each case.", files: ["tests/"] },
      ],
    },
  });

describe("writeReviewFile", () => {
  it("writes fields, prose and a diff block for each segment", () => {
    const text = review();
    expect(text.startsWith("---\nrepo: workbench\nbase: main @ 9f3e85d\n")).toBe(true);
    expect(text).not.toContain("pr:");
    expect(text).toContain("# One file for each thread\n\nThe host kept every thread");
    expect(text).toContain(
      "## The store writes one file\n\n**Read with care.** A save wrote the whole store.\n\n```diff\nsrc/host/thread-store.ts\n```\n\n[^c1] [^c2] [^c3]\n",
    );
    // A glob names its files in the diff's order, and a file is in a block once.
    expect(text).toContain(
      "## The read path\n\n```diff\nsrc/host/thread-store.ts\nsrc/host/thread-cache.ts\nsrc/host/thread-index.ts\n```\n",
    );
    // A file that no segment names is still in the review.
    expect(text).toContain("## Other files\n\n```diff\nREADME.md\n```\n");
    expect(text.endsWith("\n")).toBe(true);
    expect(text.endsWith("\n\n")).toBe(false);
  });

  it("writes the guide's comments as threads that the file's reader reads back", () => {
    const { threads } = readComments(review());
    expect(threads.map((thread) => [thread.id, thread.place, thread.anchor])).toEqual([
      ["c1", "block", { path: "src/host/thread-store.ts", line: 45 }],
      ["c2", "block", { path: "src/host/thread-store.ts", line: 42, endLine: 44, side: "old" }],
      ["c3", "block", undefined],
    ]);
    expect(threads[0]!.quote).toBe("await rename(draft, file);");
    expect(threads[0]!.messages).toEqual([
      {
        author: "Claude",
        at: "6 Dec 10:05",
        body: "Risk: A rename is not one step across volumes.",
      },
    ]);
    expect(threads[2]!.messages[0]!.body).toBe("Question: `src/host/thread-store.ts`: Whole file?");
  });

  it("writes a review without a guide as one block of every file", () => {
    const text = writeReviewFile({ title: "  Plain\nchange ", files: ["a.ts", "b\nc.ts", "d.ts"] });
    expect(text).toBe("# Plain change\n\n```diff\na.ts\nd.ts\n```\n");
  });

  it("keeps a comment of a segment that names no changed file", () => {
    const text = writeReviewFile({
      title: "T",
      files: ["a.ts"],
      guide: {
        segments: [
          {
            title: "Gone",
            summary: "Nothing here.",
            files: ["missing.ts"],
            comments: [{ file: "missing.ts", line: 3, side: "new", kind: "note", body: "Where?" }],
          },
        ],
      },
    });
    expect(text).toContain("Nothing here.\n\n[^c1]\n");
    const page = pageOf(parseMarkdown(text, READ), { review: true });
    expect(page.detached).toEqual([]);
    expect(page.threads[0]!.messages[0]!.body).toBe("`missing.ts:3`: Where?");
  });
});

describe("writeReviewFile, what the reader reads back", () => {
  const comment = (body: string, more: object = {}) => ({
    file: "a.ts",
    line: 3,
    side: "new" as const,
    kind: "note" as const,
    body,
    ...more,
  });
  const written = (files: string[], comments: ReturnType<typeof comment>[], fields = {}) =>
    writeReviewFile({
      title: "T",
      fields,
      files,
      author: "Claude",
      guide: { segments: [{ title: "S", files: ["a.ts"], comments }] },
    });

  it("keeps a message whole when a line of it reads as a name or as quoted code", () => {
    const bodies = [
      "Check the lock.\n\n**Important**\nThe lock is not held.",
      "> not a code quote\n\nwords",
      "**Note** · now\nfirst line",
    ];
    const { threads } = readComments(
      written(
        ["a.ts"],
        bodies.map((body) => comment(body)),
      ),
    );
    expect(threads.map((thread) => thread.messages)).toEqual(
      bodies.map((body) => [{ author: "Claude", at: "", body }]),
    );
    expect(threads.map((thread) => thread.quote)).toEqual([undefined, undefined, undefined]);
    // A thread that is written again says the same.
    const again = readComments(setResolved(written(["a.ts"], [comment(bodies[1]!)]), "c1", true)!);
    expect(again.threads[0]!.messages[0]!.body).toBe(bodies[1]);
    expect(again.threads[0]!.quote).toBeUndefined();
  });

  it("names a path that reads as a line of a patch, and the page reads the same path", () => {
    const files = ["a.ts", "@types/env.d.ts", "+page.ts", "-x.ts", "./dot.ts", "index (old).ts"];
    const text = writeReviewFile({ title: "T", files: [...files, "end "] });
    expect(text).toContain(
      "```diff\na.ts\n./@types/env.d.ts\n./+page.ts\n./-x.ts\n././dot.ts\n./index (old).ts\n```",
    );
    const page = pageOf(parseMarkdown(text, READ), { review: true });
    expect(page.rows.map((row) => row.diff)).toEqual([undefined, files]);
  });

  it("leaves out a field whose name the reader refuses", () => {
    const text = written(["a.ts"], [], { "pull request": "3", repo: "x", "pull-request": "3" });
    expect(text.startsWith("---\nrepo: x\npull-request: 3\n---\n")).toBe(true);
    expect(parseMarkdown(text, READ).meta).toEqual({ repo: "x", "pull-request": "3" });
  });

  it("keeps the line of a comment on a file of another block, in its words", () => {
    const text = written(
      ["a.ts", "b.ts"],
      [
        comment("About b.", { file: "b.ts", endLine: 5, side: "old" }),
        comment("Gone.", { file: "no.ts" }),
      ],
    );
    const { threads } = readComments(text);
    expect(threads.map((thread) => [thread.anchor, thread.messages[0]!.body])).toEqual([
      [undefined, "`b.ts:3-5 (old)`: About b."],
      [undefined, "`no.ts:3`: Gone."],
    ]);
  });

  it("reads a line of the old file however its mark is spaced", () => {
    const read = (head: string) =>
      readComments(`x\n\n[^c1]\n\n[^c1]: ${head} · **You** · now\n    Why?\n`);
    for (const head of ["src/a.ts:45 (old)", "src/a.ts:45(old)", "src/a.ts:45 (OLD)"])
      expect(read(head).threads[0]).toMatchObject({
        anchor: { path: "src/a.ts", line: 45, side: "old" },
        messages: [{ author: "You", at: "now", body: "Why?" }],
      });
  });
});

describe("a new text of a review's file", () => {
  it("keeps the threads that a person touched, each with its id, where its file is now", () => {
    const before =
      review() +
      "\n[^c7]: src/host/thread-cache.ts:3 · **You** · now\n    Mine.\n" +
      "\n[^c8]: gone.ts:1 · **You** · now\n    On a file that the new version does not change.\n";
    const answered = addReply(before, "c1", { author: "You", at: "now", body: "Seen." })!;
    const carried = carriedThreads(answered, "Claude");
    // The guide's own comments that nobody answered go: c2 and c3.
    expect(carried.map((thread) => thread.id)).toEqual(["c1", "c7", "c8"]);
    const text = writeReviewFile({
      title: "T",
      files: FILES,
      author: "Claude",
      threads: carried,
      guide: {
        segments: [
          {
            title: "All",
            files: ["src/"],
            comments: [
              { file: "thread-index.ts", line: 2, side: "new", kind: "note", body: "New." },
            ],
          },
        ],
      },
    });
    // The new guide's comment has an id above the kept ones, and the kept ones are on the block.
    expect(text).toContain("```\n\n[^c9] [^c1] [^c7]\n");
    const page = pageOf(parseMarkdown(text, READ), { review: true });
    expect(page.rows.find((row) => row.diff)!.threads.map((thread) => thread.id)).toEqual([
      "c9",
      "c1",
      "c7",
    ]);
    expect(page.detached.map((thread) => thread.id)).toEqual(["c8"]);
    expect(page.threads.find((thread) => thread.id === "c1")!.messages).toHaveLength(2);
  });
});

describe("a review file as a page", () => {
  it("draws a diff block as code on a page that has no diffs", () => {
    const page = pageOf(parseMarkdown(review(), READ));
    expect(page.rows.some((row) => row.diff)).toBe(false);
    expect(page.outline.flatMap((item) => item.files)).toEqual([]);
  });

  it("gives the files before the first section, so a review with no section has its files", () => {
    const text = [
      "---",
      "repo: tide",
      "---",
      "",
      "# A change",
      "",
      "```diff",
      "README.md",
      "src/a.ts",
      "```",
      "",
      "## Tests",
      "",
      "```diff",
      "tests/a.test.ts",
      "```",
      "",
    ].join("\n");
    const page = pageOf(parseMarkdown(text, READ), { review: true });
    expect(page.files.map((file) => file.path)).toEqual(["README.md", "src/a.ts"]);
    expect(page.rows[page.files[0]!.row]!.diff).toEqual(["README.md", "src/a.ts"]);
    expect(page.outline.map((item) => item.files.map((file) => file.path))).toEqual([
      ["tests/a.test.ts"],
    ]);
    // A page that has no diffs has no such files.
    expect(pageOf(parseMarkdown(text, READ)).files).toEqual([]);
  });

  it("reads the fields, and every block keeps its line", () => {
    const text = review();
    const document = parseMarkdown(text, READ);
    expect(document.meta).toEqual({
      repo: "workbench",
      base: "main @ 9f3e85d",
      head: "thread-store @ 4c1a9f2",
    });
    expect(reviewLine(document.meta)).toBe("workbench · thread-store → main");
    const lines = text.split("\n");
    const title = document.blocks[0]!;
    expect(title.node.tagName).toBe("h1");
    expect(lines[title.start - 1]).toBe("# One file for each thread");
    expect(
      document.blocks
        .filter((block) => block.node.tagName === "pre")
        .map((block) => lines[block.start - 1]),
    ).toEqual(["```diff", "```diff", "```diff", "```diff"]);
  });

  it("gives each diff block its files, and each section its files", () => {
    const page = pageOf(parseMarkdown(review(), READ), { review: true });
    const diffs = page.rows.filter((row) => row.diff);
    expect(diffs.map((row) => row.diff)).toEqual([
      ["src/host/thread-store.ts"],
      ["src/host/thread-store.ts", "src/host/thread-cache.ts", "src/host/thread-index.ts"],
      ["tests/thread-store.test.ts"],
      ["README.md"],
    ]);
    expect(diffs[0]!.threads.map((thread) => thread.id)).toEqual(["c1", "c2", "c3"]);
    expect(
      page.outline.map((item) => [item.heading.text, item.files.map((file) => file.path)]),
    ).toEqual([
      ["The store writes one file", ["src/host/thread-store.ts"]],
      [
        "The read path",
        ["src/host/thread-store.ts", "src/host/thread-cache.ts", "src/host/thread-index.ts"],
      ],
      ["Tests", ["tests/thread-store.test.ts"]],
      ["Other files", ["README.md"]],
    ]);
    expect(page.rows[page.outline[0]!.files[0]!.row]!.diff).toEqual(["src/host/thread-store.ts"]);
    const { lines, block } = threadsOfDiff(diffs[0]!.threads, diffs[0]!.diff!);
    expect([...lines].map(([path, threads]) => [path, threads.map((thread) => thread.id)])).toEqual(
      [["src/host/thread-store.ts", ["c1", "c2"]]],
    );
    expect(block.map((thread) => thread.id)).toEqual(["c3"]);
  });

  it("takes a comment on a line of a diff as a comment on the block", () => {
    const text = review();
    const page = pageOf(parseMarkdown(text, READ), { review: true });
    const row = page.rows.filter((given) => given.diff)[1]!;
    const edit = addBlockComment(
      text,
      row.block.end,
      { author: "You", at: "6 Dec 11:00", body: "Why a cache?" },
      { anchor: { path: "src/host/thread-cache.ts", line: 7 }, quote: "const cache = new Map();" },
    );
    if (!edit.ok) throw new Error(edit.reason);
    const next = pageOf(parseMarkdown(edit.markdown, READ), { review: true });
    const same = next.rows.filter((given) => given.diff)[1]!;
    expect(same.threads.map((thread) => [thread.id, thread.anchor?.path, thread.quote])).toEqual([
      ["c4", "src/host/thread-cache.ts", "const cache = new Map();"],
    ]);
    // The other diff blocks draw the same: their signature did not change.
    expect(next.rows.filter((given) => given.diff).map((given) => given.block.signature)).toEqual(
      page.rows.filter((given) => given.diff).map((given) => given.block.signature),
    );
  });
});

describe("the design page's review", () => {
  const diffs = diffsOfPatch(SAMPLE_REVIEW_PATCH);
  const page = pageOf(parseMarkdown(SAMPLE_REVIEW_FILE, READ), { review: true });

  it("names only files of its patch, and every file of it", () => {
    const named = page.rows.flatMap((row) => row.diff ?? []);
    expect(named.toSorted()).toEqual([...diffs.keys()].toSorted());
    expect(page.detached).toEqual([]);
    expect(page.rows.filter((row) => row.diff).map((row) => row.key)).toEqual([
      "diff:0:src/host/thread-store.ts",
      "diff:0:src/host/thread-cache.ts\nsrc/host/thread-index.ts",
      "diff:0:tests/thread-store.test.ts",
      "diff:0:docs/STATE.md\ndata/thread-ids.txt",
    ]);
  });

  it("has each thread of a line on a line that the diff shows, with its code", () => {
    const anchored = page.threads.filter((thread) => thread.anchor);
    expect(anchored.map((thread) => thread.id)).toEqual(["c1", "c4", "c2", "c5"]);
    for (const { anchor, quote } of anchored) {
      const file = diffs.get(anchor!.path)!;
      const side = anchor!.side ?? "new";
      expect(showsLine(file, side, anchor!.endLine ?? anchor!.line)).toBe(true);
      expect(quoteOf(file, side, anchor!.line, anchor!.endLine)).toBe(quote);
    }
  });

  it("reads a file's diff: its counts, its lines, and the lines that it does not show", () => {
    const store = diffs.get("src/host/thread-store.ts")!;
    expect(changedLines(store)).toEqual({ added: 8, removed: 4 });
    expect(codeOf(store, "new", 45)).toBe("    await rename(draft, file);");
    expect(codeOf(store, "old", 42, 43)).toBe(
      "    const all = await this.readAll();\n    all[thread.id] = thread;",
    );
    // A quote keeps the shape of its lines, and not the space before all of them.
    expect(quoteOf(store, "new", 66, 67)).toBe(
      'return names\n  .filter((name) => name.endsWith(".json"))',
    );
    expect(quoteOf(store, "new", 55)).toBeUndefined();
    expect(showsLine(store, "new", 64)).toBe(true);
    expect(showsLine(store, "new", 55)).toBe(false);
    expect(codeOf(store, "new", 55)).toBeUndefined();
    expect(changedLines(diffs.get("tests/thread-store.test.ts")!)).toEqual({
      added: 14,
      removed: 0,
    });
  });
});

describe("a patch that comes again", () => {
  it("keeps the object of each file whose part of the patch is the same", () => {
    const first = diffsOfPatchAfter(SAMPLE_REVIEW_PATCH);
    expect([...first.diffs.keys()]).toEqual([...diffsOfPatch(SAMPLE_REVIEW_PATCH).keys()]);
    // The same patch: every file is the same object.
    const same = diffsOfPatchAfter(SAMPLE_REVIEW_PATCH, first);
    for (const [path, file] of first.diffs) expect(same.diffs.get(path)).toBe(file);
    // One line of one file changes: that file is read again, the others are not.
    const changed = SAMPLE_REVIEW_PATCH.replace(
      "+    await rename(draft, file);",
      "+    await rename(draft, file); // one step",
    );
    expect(changed).not.toBe(SAMPLE_REVIEW_PATCH);
    const next = diffsOfPatchAfter(changed, first);
    const store = "src/host/thread-store.ts";
    expect(next.diffs.get(store)).not.toBe(first.diffs.get(store));
    expect(codeOf(next.diffs.get(store)!, "new", 45)).toBe(
      "    await rename(draft, file); // one step",
    );
    const others = [...first.diffs].filter(([path]) => path !== store);
    expect(others.length).toBeGreaterThan(1);
    for (const [path, file] of others) expect(next.diffs.get(path)).toBe(file);
    // A file that left the patch is gone, and no patch has no files.
    const less = diffsOfPatchAfter(changed.slice(changed.indexOf("diff --git", 1)), next);
    expect(less.diffs.size).toBe(next.diffs.size - 1);
    expect(diffsOfPatchAfter("", next).diffs.size).toBe(0);
  });

  it("names each file as the list of files does: a space, a name that is not ASCII, a new name", () => {
    const part = (a: string, b: string, more = "") =>
      `diff --git ${a} ${b}\n${more}--- ${a}\n+++ ${b}${/ /.test(b) && !b.startsWith('"') ? "\t" : ""}\n@@ -1 +1 @@\n-old\n+new\n`;
    const patch =
      part("a/my file.txt", "b/my file.txt") +
      part('"a/caf\\303\\251.md"', '"b/caf\\303\\251.md"') +
      part(
        "a/old.txt",
        "b/new.txt",
        "similarity index 50%\nrename from old.txt\nrename to new.txt\n",
      ) +
      part("a/src/plain.ts", "b/src/plain.ts");
    const listed = parseUnifiedPatchToDiffFiles(patch).map((file) => file.path);
    expect(listed).toEqual(["my file.txt", "café.md", "new.txt", "src/plain.ts"]);
    const { diffs } = diffsOfPatchAfter(patch);
    expect(listed.filter((path) => !diffs.has(path))).toEqual([]);
  });

  it("makes a patch of sample files that Pierre reads as the same lines", () => {
    const diffs = diffsOfPatch(patchOfFiles(SAMPLE_DIFF_FILES));
    expect([...diffs.keys()]).toEqual(SAMPLE_DIFF_FILES.map((file) => file.path));
    for (const file of SAMPLE_DIFF_FILES) {
      const diff = diffs.get(file.path)!;
      expect(changedLines(diff)).toEqual({
        added: file.lines.filter((line) => line.kind === "add").length,
        removed: file.lines.filter((line) => line.kind === "del").length,
      });
      for (const line of file.lines)
        expect(
          line.kind === "del"
            ? codeOf(diff, "old", line.oldLine!)
            : codeOf(diff, "new", line.newLine!),
        ).toBe(line.text);
    }
    expect(diffs.get(SAMPLE_DIFF_FILES[1]!.path)!.type).toBe("new");
  });
});

describe("diffPaths", () => {
  const block = (text: string) => parseMarkdown(text).blocks[0]!;
  it("names the files of a block that links, and none for a patch or other code", () => {
    expect(diffPaths(block("```diff\nsrc/a.ts\n\nsrc/b c.ts  \nsrc/a.ts\n```"))).toEqual([
      "src/a.ts",
      "src/b c.ts",
    ]);
    expect(diffPaths(block("```diff\n@@ -1 +1 @@\n-a\n+b\n```"))).toBeUndefined();
    expect(diffPaths(block("```diff\ndiff --git a/x b/x\n```"))).toBeUndefined();
    expect(diffPaths(block("```diff\n```"))).toBeUndefined();
    expect(diffPaths(block("```ts\nsrc/a.ts\n```"))).toBeUndefined();
    expect(diffPaths(block("src/a.ts"))).toBeUndefined();
  });
});

describe("frontMatter", () => {
  it("reads fields between two lines of dashes", () => {
    expect(
      frontMatter('---\ntitle: "A: b"\ntags:\n  - x\n- y\ndate: 2026-12-06\n---\n# T'),
    ).toEqual({
      fields: { title: "A: b", tags: "", date: "2026-12-06" },
      lines: 7,
    });
    expect(frontMatter("---\r\nrepo: x\r\n---\r\nText")).toEqual({
      fields: { repo: "x" },
      lines: 3,
    });
  });
  it("is not a rule and prose", () => {
    expect(frontMatter("---\nSome words here\n---\n")).toBeUndefined();
    expect(frontMatter("---\n---\n")).toBeUndefined();
    expect(frontMatter("---\nrepo: x\n")).toBeUndefined();
    expect(frontMatter("# T\n---\nrepo: x\n---\n")).toBeUndefined();
    // An address is not a field, and fields have no blank line and no heading among them.
    expect(frontMatter("---\nhttp://example.com\n---\n")).toBeUndefined();
    expect(frontMatter("---\n# Title\n\nStatus: draft\n\n---\nBody")).toBeUndefined();
    expect(frontMatter("---\nrepo: x\n\nhead: y\n---\n")).toBeUndefined();
  });
  it("is drawn as it is written unless the page asks for the fields", () => {
    const text = "---\nrepo: x\n---\nText";
    expect(parseMarkdown(text).meta).toBeUndefined();
    expect(parseMarkdown(text).blocks.map((given) => given.node.tagName)).not.toEqual(["p"]);
    const only = parseMarkdown("---\nrepo: x\n---", { fields: true });
    expect(only.meta).toEqual({ repo: "x" });
    expect(only.blocks).toEqual([]);
    const crlf = parseMarkdown("---\r\nrepo: x\r\n---\r\n\r\nText\r\n", { fields: true });
    expect(crlf.blocks.map((given) => [given.node.tagName, given.start])).toEqual([["p", 5]]);
  });
});
