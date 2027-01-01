import { afterEach, expect, test, vi } from "vite-plus/test";
import type { FileRead, FileWrite } from "../../src/shared/local-file";
import { markdownBuffer } from "../../src/web/data/markdown-buffer";
const read = (text: string, path = "tide.md"): FileRead => ({
  source: { kind: "worktree", repo: "/charts" },
  path,
  kind: "text",
  text,
  size: text.length,
  identity: text,
});
afterEach(() => vi.unstubAllGlobals());

test("one writer follows the latest edit while switching notes", async () => {
  let release!: (file: FileRead) => void;
  const first = new Promise<FileRead>((resolve) => {
    release = resolve;
  });
  const write = vi.fn<FileWrite>(async (before: FileRead, text: string) =>
    text === "b" ? first : read(text),
  );
  const note = markdownBuffer(read("a"), write);
  note.edit("b");
  const saved = note.flush();
  await Promise.resolve();
  const again = markdownBuffer(read("a"), write);
  expect(again).toBe(note);
  again.edit("c");
  release(read("b"));
  await saved;
  expect(write.mock.calls.map(([f, s]) => [f.identity, s])).toEqual([
    ["a", "b"],
    ["b", "c"],
  ]);
  expect(note.dirty).toBe(false);
});
test("a 409 keeps the original identity across reloads and guards tab close", async () => {
  const storage = new Map<string, string>();
  vi.stubGlobal("sessionStorage", {
    getItem: (k: string) => storage.get(k),
    setItem: (k: string, v: string) => storage.set(k, v),
    removeItem: (k: string) => storage.delete(k),
  });
  const tab = new EventTarget();
  vi.stubGlobal("window", tab);
  const write = vi.fn<FileWrite>(async () => {
    throw Object.assign(new Error("Changed"), { status: 409 });
  });
  const note = markdownBuffer(read("a", "conflict.md"), write);
  note.edit("draft");
  await note.flush();
  expect(note.conflict).toBe(true);
  const leave = () => tab.dispatchEvent(new Event("beforeunload", { cancelable: true }));
  expect(leave()).toBe(false);
  for (let i = 0; i < 2; i++) {
    vi.resetModules();
    const { markdownBuffer: restore } = await import("../../src/web/data/markdown-buffer");
    const reopened = restore(read("external", "conflict.md"), write);
    await reopened.retry();
    expect(reopened.conflict).toBe(true);
    expect(reopened.text).toBe("draft");
    expect(JSON.parse([...storage.values()][0]).identity).toBe("a");
  }
  expect(write).toHaveBeenCalledTimes(1);
  note.discard();
  expect(storage.size).toBe(0);
});
test("when the disk edit arrives first, don't write the draft over it", async () => {
  const write = vi.fn<FileWrite>(async () => read("incorrect"));
  const note = markdownBuffer(read("old", "incoming.md"), write);
  note.edit("draft");
  note.observe(read("new", "incoming.md"));
  await note.retry();
  expect(write).not.toHaveBeenCalled();
  expect(note.text).toBe("draft");
  note.discard();
  expect(note.text).toBe("new");
});
