import { randomUUID } from "node:crypto";
import { watch, type FSWatcher } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

// Med's settings live in one JSON file, so an agent can change one by editing
// it; Med applies a saved change at once. docs/usage/settings.md describes
// each key.

/** A setting's value: a word, a number, a switch, a list of words such as
 * `openIn.editors`, or words by name such as `openIn.links`. */
export type SettingValue = string | number | boolean | string[] | Record<string, string>;
export type Settings = Record<string, SettingValue>;

/** `$XDG_CONFIG_HOME/med/settings.json`, or `~/.config/med/settings.json`. */
export function settingsPath(env: NodeJS.ProcessEnv = process.env) {
  return join(env.XDG_CONFIG_HOME || join(homedir(), ".config"), "med", "settings.json");
}

/** A key such as `diffs.layout`: a group and a name. */
export const SETTING_KEY = /^[a-z][A-Za-z]*\.[a-z][A-Za-z]*$/;

const isValue = (value: unknown): value is SettingValue =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean" ||
  (Array.isArray(value) && value.every((entry) => typeof entry === "string")) ||
  (!!value &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string"));

/**
 * The settings file: what it holds, a write of one key, and a watch that
 * tells each listener when the file changes, also when an agent saves it.
 */
export function createSettingsFile(path = settingsPath()) {
  let settings: Settings = {};
  let error: string | null = null;
  let text: string | undefined;
  let reading = 0;
  let applied = 0;
  const listeners = new Set<() => void>();
  const load = () =>
    readFile(path, "utf8").catch((reason: NodeJS.ErrnoException) =>
      reason.code === "ENOENT" ? undefined : Promise.reject(reason),
    );
  function document(source: string | undefined): Record<string, unknown> {
    if (source === undefined) return {};
    const parsed: unknown = JSON.parse(source);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      throw new Error("The file holds no object.");
    return parsed as Record<string, unknown>;
  }
  async function read(notify = true) {
    const request = ++reading;
    const next = await load();
    // A watcher and a client may read concurrently across an atomic save.
    if (request < applied) return;
    applied = request;
    if (next === text) return;
    text = next;
    try {
      const parsed = document(next);
      settings = Object.fromEntries(
        Object.entries(parsed).filter(
          (entry): entry is [string, SettingValue] =>
            SETTING_KEY.test(entry[0]) && isValue(entry[1]),
        ),
      );
      error = null;
    } catch (reason) {
      // A file mid-edit keeps the settings that Med read last.
      error = `Med could not read ${path}: ${reason instanceof Error ? reason.message : String(reason)}`;
    }
    // A snapshot can see an external save before the watcher's interval.
    // Publish here so a read by one window cannot hide it from the others.
    if (notify) for (const listener of listeners) listener();
  }
  const ready = read(false).catch((reason: unknown) => {
    error = reason instanceof Error ? reason.message : String(reason);
  });
  let watcher: FSWatcher | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const changed = () => {
    clearTimeout(timer);
    timer = setTimeout(() => {
      void read().catch(() => {});
    }, 80);
  };
  async function startWatch() {
    if (watcher) return;
    await mkdir(dirname(path), { recursive: true }).catch(() => {});
    if (watcher || !listeners.size) return;
    try {
      // The folder, as an editor that saves by replacing the file makes a new one.
      watcher = watch(dirname(path), (_event, name) => {
        if (!name || name === basename(path)) changed();
      });
      watcher.on("error", () => {});
    } catch {
      /* Without a watch, Med's own writes still apply. */
    }
  }
  let writing: Promise<unknown> = Promise.resolve();
  async function setNow(key: string, value: SettingValue | null) {
    await ready;
    await mkdir(dirname(path), { recursive: true });
    // An agent may have saved since our last refresh. Merge into the entire
    // on-disk document, including keys this version does not understand.
    for (let attempt = 0; attempt < 3; attempt++) {
      const before = await load();
      let current: Record<string, unknown>;
      try {
        current = document(before);
      } catch {
        throw new Error(`${path} must contain a valid JSON object before Med can change it.`);
      }
      if (value === null) delete current[key];
      else current[key] = value;
      const next = `${JSON.stringify(current, null, 2)}\n`;
      const temporary = `${path}.${randomUUID()}.tmp`;
      try {
        await writeFile(temporary, next);
        // If a save arrived while the temporary was being written, retry
        // from that version. A file being edited continuously wins.
        if ((await load()) !== before) continue;
        await rename(temporary, path);
      } finally {
        await rm(temporary, { force: true });
      }
      await read();
      return { path, settings, error };
    }
    throw new Error(`${path} changed while saving. Try again after the edit finishes.`);
  }
  return {
    path,
    /** The file as it is now, read again: a watch can miss a save. */
    async snapshot() {
      await ready;
      await read().catch(() => {});
      return { path, settings, error };
    },
    /** Writes one key, or takes it out with null, keeping every other key
     * and the file's other text as JSON. Writes go one at a time, each over
     * the file that the last one wrote, so two quick changes keep both, and
     * the file stays whole. */
    set(key: string, value: SettingValue | null) {
      const write = writing.then(() => setNow(key, value));
      writing = write.catch(() => {});
      return write;
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      void startWatch();
      return () => {
        listeners.delete(listener);
        if (!listeners.size) {
          watcher?.close();
          watcher = null;
        }
      };
    },
    close() {
      clearTimeout(timer);
      watcher?.close();
      watcher = null;
      listeners.clear();
    },
  };
}
