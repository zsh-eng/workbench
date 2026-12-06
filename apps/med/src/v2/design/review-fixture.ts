/**
 * A review as one Markdown file, and the patch of its change: the two things
 * that the page of a review file draws. The file is as an agent's hand-off
 * writes it (`behaviors/review-file.ts`), with the agent's comments and the
 * reader's in it.
 */

/** A new file with more lines than a diff shows open at first. */
const LONG_FILE_LINES = 640;
const LONG_FILE = `diff --git a/data/thread-ids.txt b/data/thread-ids.txt
new file mode 100644
index 0000000..5d2a7e1
--- /dev/null
+++ b/data/thread-ids.txt
@@ -0,0 +1,${LONG_FILE_LINES} @@
${Array.from({ length: LONG_FILE_LINES }, (_, at) => `+thread-${String(at + 1).padStart(4, "0")}`).join("\n")}
`;

export const SAMPLE_REVIEW_PATCH = `diff --git a/src/host/thread-store.ts b/src/host/thread-store.ts
index 9f3e85d..4c1a9f2 100644
--- a/src/host/thread-store.ts
+++ b/src/host/thread-store.ts
@@ -41,7 +41,8 @@ export class ThreadStore {
   async save(thread: Thread): Promise<void> {
-    const all = await this.readAll();
-    all[thread.id] = thread;
-    await writeFile(this.path, JSON.stringify(all));
+    const file = join(this.dir, \`\${thread.id}.json\`);
+    const draft = \`\${file}.\${process.pid}.tmp\`;
+    await writeFile(draft, JSON.stringify(thread));
+    await rename(draft, file);
   }
 
   async load(id: string): Promise<Thread | null> {
@@ -63,4 +64,7 @@ export class ThreadStore {
   async list(): Promise<string[]> {
-    return Object.keys(await this.readAll());
+    const names = await readdir(this.dir);
+    return names
+      .filter((name) => name.endsWith(".json"))
+      .map((name) => name.slice(0, -5));
   }
 }
diff --git a/src/host/thread-cache.ts b/src/host/thread-cache.ts
index 2b7c1d0..8e5f3a6 100644
--- a/src/host/thread-cache.ts
+++ b/src/host/thread-cache.ts
@@ -1,7 +1,12 @@
 import type { Thread } from "../shared/threads";
+import { watch } from "node:fs";
 
-let cache: Record<string, Thread> | null = null;
+const cache = new Map<string, Thread>();
 
-export function cached(): Record<string, Thread> | null {
-  return cache;
+export function cached(id: string): Thread | undefined {
+  return cache.get(id);
+}
+
+export function forget(id: string): void {
+  cache.delete(id);
 }
diff --git a/src/host/thread-index.ts b/src/host/thread-index.ts
index 51d0c7e..a90b4f1 100644
--- a/src/host/thread-index.ts
+++ b/src/host/thread-index.ts
@@ -12,4 +12,6 @@ import type { ThreadStore } from "./thread-store";
 export async function index(store: ThreadStore) {
   const ids = await store.list();
-  return ids.map((id) => ({ id, title: titles[id] ?? id }));
+  return Promise.all(
+    ids.map(async (id) => ({ id, title: (await store.load(id))?.title ?? id })),
+  );
 }
diff --git a/tests/thread-store.test.ts b/tests/thread-store.test.ts
new file mode 100644
index 0000000..3b1c2aa
--- /dev/null
+++ b/tests/thread-store.test.ts
@@ -0,0 +1,14 @@
+import { mkdtemp, readdir } from "node:fs/promises";
+import { tmpdir } from "node:os";
+import { join } from "node:path";
+import { expect, it } from "vitest";
+import { ThreadStore } from "../src/host/thread-store";
+
+it("writes one file for each thread, and no draft stays", async () => {
+  const dir = await mkdtemp(join(tmpdir(), "threads-"));
+  const store = new ThreadStore(dir);
+  await store.save({ id: "a", title: "First" });
+  await store.save({ id: "b", title: "Second" });
+  expect(await readdir(dir)).toEqual(["a.json", "b.json"]);
+  expect(await store.list()).toEqual(["a", "b"]);
+});
diff --git a/docs/STATE.md b/docs/STATE.md
index 77aa310..c04d9be 100644
--- a/docs/STATE.md
+++ b/docs/STATE.md
@@ -8,3 +8,3 @@ Med keeps its state in one folder.
 
-- \`threads.json\`: every thread.
+- \`threads/\`: one file for each thread, named by its ID.
 - \`settings.json\`: the settings.
${LONG_FILE}`;

export const SAMPLE_REVIEW_FILE = [
  "---",
  "repo: workbench",
  "base: main @ 9f3e85d",
  "head: thread-store @ 4c1a9f2",
  "---",
  "",
  "# One file for each thread",
  "",
  "The host kept every thread in one JSON file. This change gives each thread its own file, so a save writes one thread and not all of them.",
  "",
  "Read the first part with care: it changes how a save reaches the disk. [The old file moves over on the first start][^c3] and stays as a backup.",
  "",
  "## The store writes one file",
  "",
  "**Read with care.** A save wrote the whole store for each change. It now writes the one thread to a draft file and renames it, so a crash leaves the old file or the new file, and never a half.",
  "",
  "```diff",
  "src/host/thread-store.ts",
  "```",
  "",
  "[^c1] [^c4]",
  "",
  "## The read path and its cache",
  "",
  "The list of threads comes from the folder, not from one parsed file. The cache holds one thread for each ID and drops it when its file changes.",
  "",
  "```diff",
  "src/host/thread-cache.ts",
  "src/host/thread-index.ts",
  "```",
  "",
  "[^c2]",
  "",
  "## Tests",
  "",
  "One test: two saves leave two files, and no draft file stays.",
  "",
  "```diff",
  "tests/thread-store.test.ts",
  "```",
  "",
  "[^c5]",
  "",
  "## Other files",
  "",
  "```diff",
  "docs/STATE.md",
  "data/thread-ids.txt",
  "```",
  "",
  "[^c1]: src/host/thread-store.ts:45 · **Claude** · 6 Dec 09:58",
  "    > await rename(draft, file);",
  "",
  "    Risk: a rename is one step only when the draft and the file are on one volume. Both are in the state folder, so they are.",
  "",
  "    **You** · 6 Dec 10:05",
  "    What if the state folder is a link to another volume?",
  "",
  "[^c2]: src/host/thread-cache.ts:2 · **Claude** · 6 Dec 09:58",
  '    > import { watch } from "node:fs";',
  "",
  "    The watcher that calls `forget` is in the next hand-off.",
  "",
  "[^c3]: **You** · 6 Dec 10:02",
  "    Say what happens to a thread that is saved while the old file moves over.",
  "",
  "[^c4]: resolved · src/host/thread-store.ts:42-44 (old) · **You** · 6 Dec 10:07",
  "    > const all = await this.readAll();",
  "    > all[thread.id] = thread;",
  "    > await writeFile(this.path, JSON.stringify(all));",
  "",
  "    Was this the write that lost a thread in the crash report?",
  "",
  "    **Claude** · 6 Dec 10:09",
  "    Yes: two saves at once read the same file, and the second write lost the first.",
  "",
  "[^c5]: tests/thread-store.test.ts:12 · **You** · 6 Dec 10:12",
  '    > expect(await readdir(dir)).toEqual(["a.json", "b.json"]);',
  "",
  "    Add a case for a save that fails half way.",
  "",
].join("\n");
