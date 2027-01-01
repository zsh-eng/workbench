import { open, readdir } from "node:fs/promises";
import { constants } from "node:fs";
import { join } from "node:path";

// Claude Desktop's local_*.json files also contain settings and integration
// state. Keep only the title keyed by its Claude Code transcript ID. A file
// without a matching transcript must never become a resumable session.
export function createClaudeDesktopTitles() {
  const cache = new Map<string, { mtime: number; size: number; id: string; title: string }>();
  const entries = (path: string) => readdir(path, { withFileTypes: true }).catch(() => []);
  return async (home: string) => {
    const root = join(home, "Library", "Application Support", "Claude", "claude-code-sessions");
    const paths: string[] = [];
    for (const account of await entries(root)) {
      if (!account.isDirectory()) continue;
      for (const workspace of await entries(join(root, account.name))) {
        if (!workspace.isDirectory()) continue;
        const folder = join(root, account.name, workspace.name);
        for (const file of await entries(folder)) {
          if (file.isFile() && /^local_[a-f0-9-]{36}\.json$/i.test(file.name))
            paths.push(join(folder, file.name));
        }
      }
    }
    const titles = new Map<string, string>();
    let next = 0;
    const worker = async () => {
      while (next < paths.length) {
        const path = paths[next++]!;
        const handle = await open(
          path,
          constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
        ).catch(() => undefined);
        if (!handle) continue;
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size > 256 * 1024) continue;
          const known = cache.get(path);
          if (known && known.mtime === stat.mtimeMs && known.size === stat.size) {
            titles.set(known.id, known.title);
            continue;
          }
          const data = Buffer.alloc(stat.size);
          await handle.read(data, 0, stat.size, 0);
          const value = JSON.parse(data.toString("utf8"));
          const id = value?.cliSessionId;
          const title = typeof value?.title === "string" && value.title.trim().slice(0, 200);
          if (typeof id !== "string" || !title) continue;
          if (cache.size >= 4096) cache.clear();
          cache.set(path, { mtime: stat.mtimeMs, size: stat.size, id, title });
          titles.set(id, title);
        } catch {
          /* Incomplete while Desktop saves. */
        } finally {
          await handle.close();
        }
      }
    };
    await Promise.all(Array.from({ length: 4 }, worker));
    return titles;
  };
}
