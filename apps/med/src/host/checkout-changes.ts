import { readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { generatedByPath } from "../shared/generated";
import { git } from "./runtime/process";

// The change counts that a thread row shows for a checkout's live Changes:
// on a branch other than its base, the branch's changes since it left the
// base (its commits and its uncommitted changes); otherwise the uncommitted
// changes. The thread list never waits for Git: it takes the last counts,
// and reads run in the background, one at a time. A checkout whose state
// token is the same as at its last read is not read again, until SAFETY_MS.

/** A checkout's counts are checked this often, and at most this often
 * (`RECOUNT_MS`) while one of its sessions changes. A check with a token
 * costs no Git. */
const CHANGES_MS = 30_000;
const RECOUNT_MS = 4000;
/** Counts with an unchanged token are read again after this long. */
const SAFETY_MS = 10 * 60_000;

export interface ChangeCounts {
  files: number;
  additions: number;
  deletions: number;
}

/** A checkout's changes: tracked files from Git's numstat, against `base`'s
 * merge base or HEAD, and untracked files with their lines when they are small.
 * Files that a tool writes, by their path, count as files but not as lines
 * (docs/GENERATED.md), so `bun install` does not swell a thread's +/−. */
export async function countChanges(
  path: string,
  base: string | undefined,
  signal: AbortSignal,
): Promise<ChangeCounts> {
  const options = { signal, maxBytes: 4 * 1024 * 1024, timeoutMs: 10_000 };
  const from = base
    ? (await git(path, ["merge-base", `refs/heads/${base}`, "HEAD"], options))
        .toString("utf8")
        .trim()
    : "HEAD";
  const [numstat, untracked] = await Promise.all([
    git(path, ["diff", from, "--numstat", "--no-renames", "-z"], options),
    git(path, ["ls-files", "--others", "--exclude-standard", "-z"], options),
  ]);
  const changes = { files: 0, additions: 0, deletions: 0 };
  for (const entry of numstat.toString("utf8").split("\0")) {
    const match = /^(\d+|-)\t(\d+|-)\t(.*)$/s.exec(entry);
    if (!match) continue;
    changes.files++;
    if (generatedByPath(match[3]!)) continue;
    changes.additions += Number(match[1]) || 0;
    changes.deletions += Number(match[2]) || 0;
  }
  const paths = untracked.toString("utf8").split("\0").filter(Boolean);
  changes.files += paths.length;
  for (const file of paths.filter((path) => !generatedByPath(path)).slice(0, 20)) {
    const info = await stat(join(path, file)).catch(() => undefined);
    if (!info?.isFile() || info.size > 256 * 1024) continue;
    const bytes = await readFile(join(path, file)).catch(() => undefined);
    if (!bytes || bytes.includes(0)) continue;
    const lines = bytes.toString("utf8").split("\n").length;
    changes.additions += bytes.at(-1) === 10 ? lines - 1 : lines;
  }
  return changes;
}

export function createCheckoutChanges(
  options: {
    now?: () => number;
    /**
     * A token that stays the same while the checkout's commits and files stay
     * the same; undefined when there is none. See repository/cache.ts and
     * repository/events.ts.
     */
    state?: (path: string) => Promise<string | undefined>;
    /** A read gave new counts. */
    onChange?: () => void;
  } = {},
) {
  const now = options.now ?? Date.now;
  const abort = new AbortController();
  const known = new Map<
    string,
    { at: number; checked: number; token?: string; value?: ChangeCounts }
  >();
  const due = new Map<string, { path: string; base?: string }>();
  let counting: Promise<void> | undefined;
  let reading: string | undefined;

  const run = () => {
    if (abort.signal.aborted || counting || !due.size) return;
    counting = (async () => {
      while (due.size && !abort.signal.aborted) {
        const [key, entry] = due.entries().next().value!;
        due.delete(key);
        reading = key;
        const at = now();
        // The token comes before the read, so a change during it reads again.
        const token = await options.state?.(entry.path).catch(() => undefined);
        if (abort.signal.aborted) return;
        const last = known.get(key);
        if (last && token !== undefined && token === last.token && at - last.at < SAFETY_MS) {
          last.checked = at;
          reading = undefined;
          continue;
        }
        const value = await countChanges(entry.path, entry.base, abort.signal).catch(
          () => undefined,
        );
        if (abort.signal.aborted) return;
        known.set(key, { at, checked: at, token, ...(value ? { value } : {}) });
        reading = undefined;
        if (JSON.stringify(value) !== JSON.stringify(last?.value)) options.onChange?.();
      }
      if (known.size > 256) known.clear();
    })().finally(() => {
      counting = undefined;
      run();
    });
  };

  return {
    /**
     * The last counts of a checkout, against `base` when it is on another
     * branch. A read starts when they are old, or soon after `changedAt`, the
     * time a session in the checkout last wrote.
     */
    get(path: string, base: string | undefined, changedAt = 0) {
      const key = `${path}\0${base ?? ""}`;
      const last = known.get(key);
      if (abort.signal.aborted) return last?.value;
      const age = last ? now() - last.checked : Infinity;
      if (key !== reading && (age > CHANGES_MS || (changedAt > last!.checked && age > RECOUNT_MS)))
        due.set(key, { path, ...(base ? { base } : {}) });
      run();
      return last?.value;
    },
    /** Waits for the reads that run, for tests and measurements. */
    settle: async () => {
      while (counting) await counting;
    },
    close() {
      // The finalizer would otherwise keep rescheduling work that the
      // aborted loop cannot consume, starving the rest of shutdown.
      due.clear();
      abort.abort();
    },
  };
}
