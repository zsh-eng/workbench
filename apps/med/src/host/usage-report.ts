import { randomUUID } from "node:crypto";
import { readdir, stat, readFile as readCache, rename, rm, writeFile } from "node:fs/promises";
import { z } from "zod";
import { join } from "node:path";
import { PRICE_TABLE } from "../shared/model-usage";
import { usageRowSchema, type UsageReport } from "../shared/usage-report";
import { hashOf, requestKey, scan, type FileInfo } from "./usage-scan";
import { readFiles } from "./usage-readers";
import {
  activeSchema,
  addRequest,
  byDay,
  checkpoint,
  hourSchema,
  localDay,
  merge,
  type Active,
  type Hour,
  type Kind,
  type Stamp,
} from "./usage-hours";
import { desktopFolders, desktopUsageLog } from "./agy-desktop-files";
import { userHome } from "./service/discover";
export { localDay } from "./usage-hours";

const RECENT_MS = 30 * 60 * 1000;

/** The start of a local day, YYYY-MM-DD. */
const dayStart = (day: string, offset = 0) => {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date + offset).getTime();
};

// Missing provider directories are ordinary. Don't seal a partial day if
// a directory exists but cannot be listed.
function absent(error: NodeJS.ErrnoException): never[] {
  if (error.code === "ENOENT") return [];
  throw error;
}
const jsonl = async (folder: string, archives = false) =>
  (await readdir(folder).catch(absent))
    .filter((name) => name.endsWith(".jsonl") || (archives && name.endsWith(".jsonl.zst")))
    .map((name) => join(folder, name));

/** Claude Code's transcripts: each project's sessions and their subagents. */
async function claudeFiles(home: string) {
  const root = join(home, ".claude", "projects");
  const projects = await readdir(root, { withFileTypes: true }).catch(absent);
  const found = await Promise.all(
    projects
      .filter((entry) => entry.isDirectory())
      .map(async (project) => {
        const folder = join(root, project.name);
        const entries = await readdir(folder, { withFileTypes: true }).catch(absent);
        const subagents = await Promise.all(
          entries
            .filter((entry) => entry.isDirectory())
            .map((entry) => jsonl(join(folder, entry.name, "subagents"))),
        );
        return [
          ...entries
            .filter((entry) => entry.isFile() && entry.name.endsWith(".jsonl"))
            .map((entry) => join(folder, entry.name)),
          ...subagents.flat(),
        ];
      }),
  );
  return found.flat();
}

/** Pi's sessions: a folder of each working directory's. */
async function piFiles(home: string) {
  const root = join(process.env.PI_CODING_AGENT_DIR || join(home, ".pi", "agent"), "sessions");
  const folders = await readdir(root, { withFileTypes: true }).catch(absent);
  const found = await Promise.all(
    folders.filter((entry) => entry.isDirectory()).map((entry) => jsonl(join(root, entry.name))),
  );
  return found.flat();
}

/** Codex's rollouts: ~/.codex/sessions/YYYY/MM/DD, and the archived ones. */
async function codexFiles(home: string) {
  const root = join(home, ".codex", "sessions");
  const level = async (folder: string) =>
    (await readdir(folder).catch(absent))
      .filter((name) => /^\d+$/.test(name))
      .map((name) => join(folder, name));
  const days = (
    await Promise.all((await Promise.all((await level(root)).map(level))).flat().map(level))
  ).flat();
  const files = await Promise.all(days.map((day) => jsonl(day, true)));
  return [...files.flat(), ...(await jsonl(join(home, ".codex", "archived_sessions"), true))];
}

// Closed days include zero-spend hours implicitly. Keep today's hours per
// file, so replacing a file removes its old contribution in the same update.
const dailySchema = z.object({
  scope: z.string(),
  from: usageRowSchema.shape.day,
  until: usageRowSchema.shape.day,
  rows: z.array(hourSchema),
  active: z.array(activeSchema),
});
type Daily = z.infer<typeof dailySchema>;
function same(a: Stamp, b: Stamp) {
  return (
    a.identity === b.identity &&
    a.size === b.size &&
    a.modified === b.modified &&
    a.changed === b.changed
  );
}

async function persist(path: string, data: Daily) {
  const temporary = `${path}.${randomUUID()}.tmp`;
  try {
    await writeFile(temporary, JSON.stringify(data), { mode: 0o600, flag: "wx" });
    await rename(temporary, path);
  } catch {
    // A read-only state directory still gets an in-memory cache.
    await rm(temporary, { force: true }).catch(() => {});
  }
}

export function createUsageReport(
  options: {
    home?: () => string;
    /** The folder of Med's files of the ACP sessions that it ran. */
    logs?: string;
    /** Optional private file in this host’s state directory. */
    cachePath?: string;
    now?: () => number;
  } = {},
) {
  const home = options.home ?? userHome;
  const now = options.now ?? Date.now;
  // The serialized report queue below owns the only mutable snapshot.
  let daily: Daily | undefined;
  // Never seal a partial interval. While retrying it, keep the successful
  // files in memory so a broken archive cannot force another full scan.
  let retry: { scope: string; first: string; today: string; files: Active[] } | undefined;
  async function report(from: string, to: string): Promise<UsageReport> {
    usageRowSchema.shape.day.parse(from);
    usageRowSchema.shape.day.parse(to);
    const today = localDay(now());
    const root = home();
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const scope = JSON.stringify([
      "hours-v2",
      PRICE_TABLE.version,
      zone,
      hashOf(JSON.stringify([root, options.logs, process.env.PI_CODING_AGENT_DIR])),
    ]);
    if (!daily && options.cachePath) {
      daily = await readCache(options.cachePath, "utf8")
        .then((raw) => dailySchema.parse(JSON.parse(raw)))
        .catch(() => undefined);
    }
    if (
      !daily ||
      daily.scope !== scope ||
      daily.until > today ||
      daily.from > daily.until ||
      daily.rows.some((row) => row.day < daily!.from || row.day >= daily!.until) ||
      daily.active.some((file) => file.hours.some((row) => row.day !== daily!.until))
    ) {
      daily = { scope, from: today, until: today, rows: [], active: [] };
    }
    const saved = daily;
    let complete = true;
    const result = (hours: Hour[], files: number): UsageReport => ({
      from,
      to,
      files,
      ...(!complete && { incomplete: true }),
      prices: PRICE_TABLE,
      rows: byDay(hours, from, to),
    });
    if (from >= saved.from && to < saved.until) return result(saved.rows, 0);

    // A range touching today starts at the first uncovered date. Extending
    // backwards also fills any gap up to today in the same file pass.
    const first = from < saved.from ? from : saved.until;
    const start = dayStart(first);
    const end = dayStart(to > today ? to : today, 1);
    const skipFrom = dayStart(saved.from);
    const skipUntil = dayStart(saved.until);
    const sources = await Promise.all([
      claudeFiles(root),
      codexFiles(root),
      piFiles(root),
      desktopFolders(root).catch(absent),
      options.logs ? jsonl(options.logs) : [],
    ]);
    const kinds: Kind[] = ["claude", "codex", "pi", "agy", "acp"];
    const listed = sources.flatMap((paths, i) => paths.map((path) => ({ path, kind: kinds[i]! })));
    const files: FileInfo[] = [];
    let index = 0;
    async function inspect() {
      while (index < listed.length) {
        const { path: source, kind } = listed[index++]!;
        const path =
          kind === "agy"
            ? await desktopUsageLog(source).catch(() => {
                complete = false;
                return undefined;
              })
            : source;
        if (!path) continue;
        const info = await stat(path).catch(() => undefined);
        if (!info || !info.isFile()) {
          complete = false;
          continue;
        }
        if (info.mtimeMs < start) continue;
        const archive = path.endsWith(".jsonl.zst");
        files.push({
          kind,
          path,
          archive,
          stamp: {
            file: String(hashOf(path)),
            identity: String(hashOf(info.dev + ":" + info.ino + ":" + info.birthtimeMs)),
            modified: info.mtimeMs,
            changed: info.ctimeMs,
            size: info.size,
          },
        });
      }
    }
    await Promise.all(Array.from({ length: 32 }, inspect));
    // Extending backwards needs earlier records even from active files.
    const retrying = retry?.scope === scope && retry.first === first && retry.today === today;
    const snapshots = retrying ? retry!.files : first === saved.until ? saved.active : [];
    const previous = new Map(snapshots.map((f) => [f.file, f]));
    const next: Active[] = [];
    // A fork can omit a copied prefix only while the file that counted
    // those requests still contributes. Invalidate dependent forks together.
    const stable = new Set<string>();
    for (const { stamp } of files) {
      const known = previous.get(stamp.file);
      if (known && same(known, stamp)) stable.add(stamp.file);
    }
    let invalidated: boolean;
    do {
      invalidated = false;
      for (const file of snapshots)
        if (stable.has(file.file) && file.dependsOn.some((id) => !stable.has(id))) {
          stable.delete(file.file);
          invalidated = true;
        }
    } while (invalidated);
    const fresh = new Map<string, Hour>();
    const counted = new Map<number, string>();
    const midnight = dayStart(today);
    let reads = 0;
    const todo: FileInfo[] = [];
    for (const file of files) {
      const id = file.stamp.file;
      const known = previous.get(id);
      if (known && stable.has(id)) {
        for (const row of known.hours) merge(fresh, row);
        for (const key of known.keys) counted.set(key, id);
        next.push(known);
      } else {
        if (known?.dependsOn.some((owner) => !stable.has(owner))) previous.delete(id);
        todo.push(file);
      }
    }
    const changed = retrying || first < today || todo.length || next.length !== saved.active.length;
    for await (const [file, initial] of readFiles(todo, previous)) {
      // The copied prefix of a new fork may already have claimed an old
      // request of a growing file. Reconcile it from the source in that case.
      const data = initial?.prior?.keys.some((key) => counted.has(key))
        ? await scan(file).catch(() => undefined)
        : initial;
      if (!data) {
        complete = false;
        continue;
      }
      reads++;
      const { read, prior } = data;
      const { kind, stamp } = file;
      const agent = kind === "acp" ? (read.acp?.agent ?? "acp") : kind;
      const sums = new Map<string, Hour>();
      const keys: number[] = [];
      const dependsOn = new Set(prior?.dependsOn);
      if (prior) {
        for (const row of prior.hours) merge(sums, row);
        for (const key of prior.keys) {
          counted.set(key, stamp.file);
          keys.push(key);
        }
      }
      if (kind !== "acp" || agent !== "pi")
        for (const [id, request] of read.requests) {
          const at = request.at;
          if (at === undefined || at >= end) continue;
          // A final block may arrive after midnight. Keep the membership
          // hashes of an active file's prefix even after its hours close.
          const closed = at < start || (at >= skipFrom && at < skipUntil);
          if (closed && stamp.modified < midnight) continue;
          const key = requestKey(file, id, read);
          const owner = counted.get(key);
          if (owner !== undefined) {
            if (owner !== stamp.file) dependsOn.add(owner);
            continue;
          }
          counted.set(key, stamp.file);
          keys.push(key);
          if (!closed) addRequest(sums, agent, request, at);
        }
      const hours = [...sums.values()];
      for (const row of hours) merge(fresh, row);
      if (read.rest.length && now() - stamp.modified < RECENT_MS) complete = false;
      else
        next.push({
          ...stamp,
          hours,
          keys,
          dependsOn: [...dependsOn],
          cursor: file.archive || read.rest.length || read.skipping ? undefined : checkpoint(read),
        });
    }
    const hours = [...fresh.values()];
    retry = complete ? undefined : { scope, first, today, files: next };
    if (complete && changed) {
      daily = {
        scope,
        from: first < saved.from ? first : saved.from,
        until: today,
        rows: [...saved.rows, ...hours.filter((row) => row.day < today)],
        active: next
          .filter((f) => f.modified >= midnight)
          .map((f) => ({
            ...f,
            hours: f.hours.filter((row) => row.day === today),
          })),
      };
      if (options.cachePath) await persist(options.cachePath, daily);
    }
    return result([...saved.rows, ...hours], reads);
  }

  // Several windows can request overlapping ranges at once. Serialize
  // extensions so a later disk write can never discard an earlier one.
  let tail = Promise.resolve();
  const pending = new Map<string, Promise<UsageReport>>();
  return {
    report(from: string, to: string) {
      const key = `${from}/${to}/${localDay(now())}`;
      const prior = pending.get(key);
      if (prior) return prior;
      const next = tail.then(() => report(from, to)).finally(() => pending.delete(key));
      pending.set(key, next);
      tail = next.then(
        () => {},
        () => {},
      );
      return next;
    },
  };
}
