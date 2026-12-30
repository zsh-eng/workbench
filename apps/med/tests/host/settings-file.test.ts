import { mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test, vi } from "vite-plus/test";
import { createSettingsFile } from "../../src/host/settings-file";

const folders: string[] = [];
afterEach(async () => {
  await Promise.all(
    folders.splice(0).map((folder) => rm(folder, { recursive: true, force: true })),
  );
});

test("writes at the same time each keep the file whole, and keep each other's key", async () => {
  const folder = await mkdtemp(join(tmpdir(), "med-settings-"));
  folders.push(folder);
  const path = join(folder, "med", "settings.json");
  const file = createSettingsFile(path);
  // As toggling the layout twice and the theme once, quickly.
  await Promise.all([
    file.set("diffs.layout", "unified"),
    file.set("diffs.layout", "split"),
    file.set("theme.name", "pierre"),
  ]);
  const text = await readFile(path, "utf8");
  expect(JSON.parse(text)).toEqual({ "diffs.layout": "split", "theme.name": "pierre" });
  expect((await file.snapshot()).error).toBeNull();
});

test("a UI change preserves an agent's completed save before a watcher can see it", async () => {
  const folder = await mkdtemp(join(tmpdir(), "med-settings-"));
  folders.push(folder);
  const path = join(folder, "settings.json");
  const file = createSettingsFile(path);
  await file.set("theme.name", "old");
  const agent = { "theme.name": "night", "code.textSize": 14, other: { future: [1, 2, 3] } };
  const staged = join(folder, "edited.json");
  await writeFile(staged, JSON.stringify(agent));
  await rename(staged, path);
  expect((await file.set("diffs.wrap", true)).settings).toEqual({
    "theme.name": "night",
    "code.textSize": 14,
    "diffs.wrap": true,
  });
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({ ...agent, "diffs.wrap": true });
  await file.set("theme.name", null);
  expect(JSON.parse(await readFile(path, "utf8"))).toEqual({
    "code.textSize": 14,
    "diffs.wrap": true,
    other: agent.other,
  });
  expect(await readdir(folder)).toEqual(["settings.json"]);
});

test.each(["{", "", "[]", "null"])(
  "an in-progress or invalid edit %j cannot be overwritten",
  async (bad) => {
    const folder = await mkdtemp(join(tmpdir(), "med-settings-"));
    folders.push(folder);
    const path = join(folder, "settings.json");
    const file = createSettingsFile(path);
    await file.set("diffs.wrap", true);
    await writeFile(path, bad);
    await expect(file.set("code.textSize", 18)).rejects.toThrow("valid JSON object");
    expect(await readFile(path, "utf8")).toBe(bad);
    expect(await file.snapshot()).toEqual({
      path,
      error: expect.stringMatching(/could not read/),
      settings: { "diffs.wrap": true },
    });
    await writeFile(path, '{"theme.name":"fixed"}');
    expect((await file.set("code.textSize", 18)).settings).toEqual({
      "theme.name": "fixed",
      "code.textSize": 18,
    });
  },
);

test("a snapshot that arrives ahead of a file event still tells the other window", async () => {
  const folder = await mkdtemp(join(tmpdir(), "med-settings-"));
  folders.push(folder);
  const path = join(folder, "settings.json");
  const file = createSettingsFile(path);
  await file.snapshot();
  const changed = vi.fn<() => void>();
  const unsubscribe = file.subscribe(changed);
  try {
    await writeFile(path, '{"code.textSize":18}');
    expect((await file.snapshot()).settings).toEqual({ "code.textSize": 18 });
    await file.snapshot();
    expect(changed).toHaveBeenCalledTimes(1);
  } finally {
    unsubscribe();
    file.close();
  }
});
