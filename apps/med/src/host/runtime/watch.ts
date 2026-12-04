import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { watch as nativeWatch, type FSWatcher as NativeWatcher } from "node:fs";
import { join, resolve } from "node:path";
import type { FSWatcher } from "chokidar";
import { gitSignature } from "../repository/cache";
import { git } from "./process";

export interface WatchHandlers {
  /** A change, after a short delay that joins a burst of file events. */
  change(gitChanged?: boolean): void;
  /** Each file event, at once, before the delay. */
  hint?(): void;
  /** The watchers are ready: from now on, they see each change. */
  ready?(): void;
  /** Whether a window shows the checkout. One that no window shows has its
   * safety check at a tenth of the rate. */
  shown?(): boolean;
}

export interface WatchOptions {
  /** How often a check finds a change that the file events missed (60 s). */
  safetyMs?: number;
  /** Tests turn file events off, so that only the safety check finds changes. */
  events?: boolean;
}

/** Watch filesystem hints and periodically reconcile changed-path metadata. */
export async function watchRepository(
  repo: string,
  handlers: WatchHandlers,
  live = false,
  options: WatchOptions = {},
) {
  const events = options.events ?? true;
  const abort = new AbortController();
  const [metadata, ignored] = await Promise.all([
    git(repo, ["rev-parse", "--path-format=absolute", "--git-dir", "--git-common-dir"], {
      signal: abort.signal,
      maxBytes: 8192,
    }),
    live && events
      ? git(
          repo,
          ["ls-files", "--others", "--ignored", "--exclude-standard", "--directory", "-z"],
          { signal: abort.signal, maxBytes: 1024 * 1024 },
        ).catch(() => Buffer.alloc(0))
      : Promise.resolve(Buffer.alloc(0)),
  ]);
  const gitDirectories = metadata
    .toString("utf8")
    .trim()
    .split("\n")
    .map((path) => resolve(repo, path));
  const ignoredRoots = ignored
    .toString("utf8")
    .split("\0")
    .filter((path) => path.endsWith("/"))
    .map((path) => resolve(repo, path));
  const excludes = [...ignoredRoots, ...gitDirectories.map((path) => join(path, "objects"))];
  let timer: ReturnType<typeof setTimeout> | undefined;
  let maximum: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  let previousSignature = "";
  let previousMetadata = "";
  let pendingGitChange = false;
  let checking = false;
  const flush = () => {
    if (timer) clearTimeout(timer);
    if (maximum) clearTimeout(maximum);
    timer = undefined;
    maximum = undefined;
    const gitChanged = pendingGitChange;
    pendingGitChange = false;
    if (!closed) handlers.change(gitChanged);
  };
  const hint = (gitChanged = true) => {
    if (closed) return;
    if (gitChanged) pendingGitChange = true;
    handlers.hint?.();
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, 150);
    maximum ??= setTimeout(flush, 800);
  };
  const isGitPath = (path: string) =>
    gitDirectories.some((dir) => path === dir || path.startsWith(`${dir}/`));
  let watcher: FSWatcher | undefined;
  let native: NativeWatcher | undefined;
  if (events) {
    const { watch } = await import("chokidar");
    watcher = watch([...new Set(gitDirectories)], {
      ignoreInitial: true,
      followSymlinks: false,
      depth: 8,
      ignored: (path) => excludes.some((root) => path === root || path.startsWith(`${root}/`)),
    });
    watcher.on("all", () => hint(true));
    if (live && (process.platform === "darwin" || process.platform === "win32")) {
      try {
        native = nativeWatch(repo, { recursive: true }, (_event, name) => {
          const path = name ? resolve(repo, name.toString()) : "";
          if (!path || !excludes.some((root) => path === root || path.startsWith(`${root}/`)))
            hint(!path || isGitPath(path));
        });
        native.on("error", () => hint(true));
      } catch {
        /* Periodic reconciliation recovers unavailable native watching. */
      }
    } else if (live) {
      // Bound recursion on portable platforms; reconciliation covers deeper changed files.
      watcher.add(repo);
    }
  }
  // A missed watcher hint is recovered by a periodic check. Always check
  // Git metadata signature (even in `live` mode) so newly created branches,
  // HEAD changes, and worktrees are always indexed without waiting.
  const commonDir = gitDirectories[1] ?? gitDirectories[0]!;
  const reconcile = async () => {
    if (closed || checking) return;
    checking = true;
    try {
      const metadata = await gitSignature(commonDir, [repo]);
      const refs =
        metadata === undefined
          ? await git(repo, ["show-ref", "--head"], {
              signal: abort.signal,
              maxBytes: 2 * 1024 * 1024,
              acceptedExitCodes: [0, 1],
            })
          : undefined;
      const metaToken = metadata ?? refs!.toString("utf8");
      const status = live
        ? await git(repo, ["status", "--porcelain=v1", "-z", "--untracked-files=all"], {
            signal: abort.signal,
            maxBytes: 2 * 1024 * 1024,
            acceptedExitCodes: [0],
          })
        : Buffer.from(metaToken);
      const hash = createHash("sha256");
      hash.update(metaToken);
      hash.update(status);
      const fields = live ? status.toString("utf8").split("\0") : [];
      const paths: string[] = [];
      for (let i = 0; i < fields.length; i++) {
        const entry = fields[i]!;
        if (entry.length < 4) continue;
        paths.push(entry.slice(3));
        if (entry[0] === "R" || entry[0] === "C") i++;
      }
      const stats = await Promise.all(
        paths.map(async (path) => {
          try {
            const info = await lstat(join(repo, path), { bigint: true });
            return `${path}:${info.size}:${info.mtimeNs}:${info.ctimeNs}`;
          } catch {
            return `${path}:missing`;
          }
        }),
      );
      for (const line of stats) hash.update(line);
      const signature = hash.digest("hex");
      const metaChanged = previousMetadata !== "" && metaToken !== previousMetadata;
      if (previousSignature && signature !== previousSignature) hint(metaChanged || !live);
      previousSignature = signature;
      previousMetadata = metaToken;
    } catch {
      if (!closed) hint(true);
    } finally {
      checking = false;
    }
  };
  if (watcher) {
    watcher.on("error", () => {
      void reconcile();
    });
    watcher.on("ready", () => {
      void reconcile();
      if (!closed) handlers.ready?.();
    });
  } else {
    void reconcile().then(() => {
      if (!closed) handlers.ready?.();
    });
  }
  let unseen = 0;
  const interval = setInterval(() => {
    if ((handlers.shown?.() ?? true) || ++unseen >= 10) {
      unseen = 0;
      void reconcile();
    }
  }, options.safetyMs ?? 60_000);
  interval.unref();
  return async () => {
    closed = true;
    abort.abort();
    native?.close();
    clearInterval(interval);
    if (timer) clearTimeout(timer);
    if (maximum) clearTimeout(maximum);
    await watcher?.close();
  };
}
