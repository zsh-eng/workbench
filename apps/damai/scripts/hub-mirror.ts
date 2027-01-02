// One-way projection of committed, live hub files. The private receipt tracks
// ownership by ID and content digest, never by mtime or a guessed rename.
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  linkSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { basename, join, sep } from "node:path";
import { z } from "zod/mini";
import { directory, pathKey, validPath } from "../src/vault/records";
import { encodeNote } from "../src/vault/transfer";
import { checkPrivate, digest, HubStore, MiB, Problem } from "./hub-db";
import { outputPath } from "./hub-backup";

const receipt = z.strictObject({
  version: z.literal(1),
  hub: z.uuid(),
  cursor: z.int().check(z.nonnegative()),
  git: z.nullable(z.string().check(z.regex(/^(?:[a-f0-9]{40})?$/))),
  files: z.array(
    z.strictObject({
      id: z.uuid(),
      path: z.string(),
      hash: z.string().check(z.regex(/^[a-f0-9]{64}$/)),
      inode: z.string(),
      oid: z.optional(z.string().check(z.regex(/^[a-f0-9]{40}$/))),
    }),
  ),
});
type State = z.infer<typeof receipt>;
type FileInfo = State["files"][number];
const present = (path: string) => lstatSync(path, { throwIfNoEntry: false });
const conflict = (path: string) =>
  new Problem(
    409,
    "Mirror path changed or conflicts with another file. Preserve external edits before retrying: " +
      path,
  );
const gitError = () =>
  new Problem(409, "Check the dedicated mirror repository and its index before retrying.");
const zero = "0".repeat(40);

function git(root: string, args: string[], input?: Buffer | string, index?: string) {
  const result = spawnSync(
    "git",
    [
      "-c",
      "core.hooksPath=/dev/null",
      "-c",
      "core.fsmonitor=false",
      "-c",
      "commit.gpgsign=false",
      "--literal-pathspecs",
      ...args,
    ],
    {
      cwd: root,
      input,
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      timeout: 60000,
      env: {
        PATH: process.env.PATH,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_AUTHOR_NAME: "Damai",
        GIT_AUTHOR_EMAIL: "mirror@damai.invalid",
        GIT_COMMITTER_NAME: "Damai",
        GIT_COMMITTER_EMAIL: "mirror@damai.invalid",
        ...(index ? { GIT_INDEX_FILE: index } : {}),
      },
    },
  );
  if (result.status !== 0) throw gitError();
  return result.stdout;
}

function assertGit(root: string, head: string) {
  checkPrivate(join(root, ".git"), true);
  if (
    git(root, ["symbolic-ref", "HEAD"]).trim() !== "refs/heads/main" ||
    git(root, ["for-each-ref", "--format=%(objectname)", "refs/heads/main"]).trim() !== head
  )
    throw gitError();
  git(root, ["diff", "--cached", "--quiet"]);
}

// Feed only private, staged files to Git. Reading the external working
// tree into an index could store a competing writer’s private data as a
// loose Git object, even if the eventual commit failed verification.
function addObjects(root: string, writes: FileInfo[], stages: Map<string, string>) {
  if (!writes.length) return;
  const input = writes.map((file) => ".damai/" + basename(stages.get(file.id)!) + "\n").join("");
  const hashes = git(root, ["hash-object", "-w", "--no-filters", "--stdin-paths"], input)
    .trim()
    .split("\n");
  if (hashes.length !== writes.length || writes.some((f, i) => f.oid !== hashes[i]))
    throw gitError();
}

function commit(root: string, meta: string, files: FileInfo[], head: string) {
  const lock = join(root, ".git", "index.lock");
  const temp = join(meta, crypto.randomUUID());
  closeSync(openSync(lock, "wx", 0o600));
  let held = true;
  try {
    assertGit(root, head);
    const run = (args: string[], input?: string) => git(root, args, input, temp);
    run(["read-tree", "--empty"]);
    if (files.length)
      run(
        ["update-index", "-z", "--index-info"],
        files.map((f) => "100644 " + f.oid + "\t" + f.path + "\0").join(""),
      );
    const tree = run(["write-tree"]).trim();
    const expected = new Map(files.map((f) => [f.path, f.oid]));
    for (const line of run(["ls-tree", "-rz", tree]).split("\0")) {
      if (!line) continue;
      const [meta, path] = line.split("\t");
      if (!expected.has(path) || meta !== "100644 blob " + expected.get(path)) throw gitError();
      expected.delete(path);
    }
    if (expected.size) throw gitError();
    let next = head;
    if (!head || run(["rev-parse", head + "^{tree}"]).trim() !== tree) {
      next = run([
        "commit-tree",
        tree,
        ...(head ? ["-p", head] : []),
        "-m",
        "Update Damai mirror",
      ]).trim();
      run(["update-ref", "refs/heads/main", next, head || zero]);
    }
    renameSync(temp, lock);
    renameSync(lock, join(root, ".git", "index"));
    held = false;
    return next;
  } finally {
    if (held) unlinkSync(lock);
    if (present(temp)) unlinkSync(temp);
  }
}

function save(meta: string, state: State) {
  const name = join(meta, crypto.randomUUID());
  writeFileSync(name, JSON.stringify(state), { flag: "wx", mode: 0o600, flush: true });
  renameSync(name, join(meta, "index.json"));
}

function prepare(db: HubStore, root: string, useGit: boolean) {
  const home = realpathSync(db.home);
  if (root === home || root.startsWith(home + sep) || home.startsWith(root + sep))
    throw new Problem(400, "Use a separate mirror directory.");
  const meta = join(root, ".damai");
  if (!present(root)) mkdirSync(root, { mode: 0o700 });
  checkPrivate(root, true);
  if (!present(meta)) {
    if (readdirSync(root).length)
      throw new Problem(409, "Use an empty, dedicated mirror directory.");
    mkdirSync(meta, { mode: 0o700 });
    if (useGit) {
      git(root, ["init", "--template=", "--object-format=sha1", "--initial-branch=main", "."]);
      mkdirSync(join(root, ".git", "info"), { recursive: true, mode: 0o700 });
      writeFileSync(join(root, ".git", "info", "exclude"), "/.damai/\n", {
        flag: "wx",
        mode: 0o600,
      });
    }
    save(meta, { version: 1, hub: db.hub.id, cursor: 0, files: [], git: useGit ? "" : null });
  }
  checkPrivate(meta, true);
  return meta;
}

function checkedPath(root: string, relative: string, create = false) {
  if (!relative.isWellFormed()) throw conflict(relative);
  validPath(relative, true);
  const parts = relative.split("/");
  let current = root;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    if (!present(current)) {
      if (!create) break;
      mkdirSync(current, { mode: 0o700 });
    }
    if (!lstatSync(current).isDirectory()) throw conflict(relative);
  }
  return join(root, relative);
}

function inode(path: string) {
  const s = lstatSync(path, { bigint: true });
  return s.dev + ":" + s.ino + ":" + s.birthtimeNs;
}
function checksum(path: string) {
  const info = present(path);
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) throw conflict(path);
  const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stats = fstatSync(fd);
    if (stats.ino !== info.ino || stats.dev !== info.dev || !stats.isFile() || stats.nlink !== 1)
      throw conflict(path);
    return digest(readFileSync(fd));
  } finally {
    closeSync(fd);
  }
}

function plan(db: HubStore, state: State) {
  const prior = new Map(state.files.map((file) => [file.id, file]));
  const files = new Map(prior);
  const touched = new Set<string>();
  // Keep at most eight MiB of materialized data in the plan. Large exports
  // can re-read a note if and only if the immutable sequence still matches.
  let budget = 8 * MiB;
  const contents = new Map<string, { seq: number; bytes?: Uint8Array }>();
  const head = db.since(state.cursor, ({ entry, seq }) => {
    const old = prior.get(entry.id);
    if (old) touched.add(pathKey(old.path));
    if (entry.deleted) {
      files.delete(entry.id);
      return;
    }
    const bytes = entry.asset ? db.blob(entry.asset.digest) : encodeNote(entry);
    const file = {
      inode: "",
      id: entry.id,
      path: entry.path,
      hash: entry.asset?.digest ?? digest(bytes),
      oid:
        state.git === null
          ? undefined
          : createHash("sha1")
              .update("blob " + bytes.length + "\0")
              .update(bytes)
              .digest("hex"),
    };
    files.set(file.id, file);
    touched.add(pathKey(file.path));
    const keep = bytes.length <= budget;
    if (keep) budget -= bytes.length;
    contents.set(file.id, { seq, bytes: keep ? bytes : undefined });
  });
  const before = new Map(state.files.map((f) => [pathKey(f.path), f]));
  const after = new Map<string, FileInfo>();
  for (const file of files.values()) {
    const key = pathKey(validPath(file.path, true));
    if (after.has(key)) throw conflict(file.path);
    after.set(key, file);
  }
  for (const key of after.keys())
    for (let p = directory(key); p; p = directory(p)) if (after.has(p)) throw conflict(key);
  return {
    head,
    files: [...files.values()],
    changes: [...touched].map((key) => ({ old: before.get(key), next: after.get(key) })),
    contents,
  };
}

// Stage everything before moving any prior version. Keep the SQLite read
// transaction short and at most one large attachment in memory at a time.
function stage(
  db: HubStore,
  meta: string,
  files: FileInfo[],
  contents: ReturnType<typeof plan>["contents"],
  stages: Map<string, string>,
) {
  for (const file of files) {
    const data = contents.get(file.id)!;
    let bytes = data.bytes;
    if (!bytes) {
      const row = db.get(file.id);
      if (row?.seq !== data.seq)
        throw new Problem(409, "Source changed during staging. Retry the mirror.");
      bytes = row.entry.asset ? db.blob(row.entry.asset.digest) : encodeNote(row.entry);
    }
    const name = join(meta, crypto.randomUUID());
    writeFileSync(name, bytes, { flag: "wx", mode: 0o600, flush: true });
    stages.set(file.id, name);
  }
}

export function mirror(db: HubStore, target: string, useGit = false) {
  const root = outputPath(target);
  const meta = prepare(db, root, useGit);
  const lock = join(meta, "busy");
  if (present(lock))
    throw new Problem(
      409,
      "Another projection is running or interrupted. Inspect .damai/busy before retrying.",
    );
  writeFileSync(lock, String(process.pid), { mode: 0o600, flag: "wx" });
  const stages = new Map<string, string>();
  try {
    const index = join(meta, "index.json");
    checkPrivate(index);
    const state = receipt.parse(JSON.parse(readFileSync(index, "utf8")));
    if (state.hub !== db.hub.id || (state.git !== null) !== useGit)
      throw new Problem(409, "Wrong source hub or --git mode for this mirror.");
    if (state.git !== null) assertGit(root, state.git);
    if (state.cursor === db.head())
      return {
        root,
        cursor: state.cursor,
        written: 0,
        removed: 0,
        files: state.files.length,
        commit: state.git || undefined,
      };
    const { head, files, changes, contents } = plan(db, state);
    const writes: FileInfo[] = [];
    // An equal hash is insufficient to claim ownership. In particular,
    // never adopt an independently created empty file, then later trash it.
    for (const { old, next } of changes) {
      if (old) {
        const path = checkedPath(root, old.path);
        if (checksum(path) !== old.hash || inode(path) !== old.inode) throw conflict(old.path);
      }
      if (!next) continue;
      if (next.path === old?.path && next.hash === old.hash) {
        next.inode = old.inode;
        continue;
      }
      const destination = checkedPath(root, next.path);
      if (present(destination) && (!old || inode(destination) !== old.inode))
        throw conflict(next.path);
      writes.push(next);
    }
    stage(db, meta, writes, contents, stages);
    if (state.git !== null) addObjects(root, writes, stages);
    let written = 0,
      removed = 0;
    for (const { old, next } of changes) {
      if (next && !stages.has(next.id)) continue;
      if (old) {
        const path = checkedPath(root, old.path);
        const saved = join(meta, crypto.randomUUID());
        renameSync(path, saved);
        // Verify the exact displaced file even if a writer beat preflight.
        if (inode(saved) !== old.inode || checksum(saved) !== old.hash) {
          if (!present(path)) {
            linkSync(saved, path);
            unlinkSync(saved);
          }
          throw conflict(old.path);
        }
        unlinkSync(saved);
        if (!next || next.path !== old.path) removed++;
      }
      if (next) {
        const file = checkedPath(root, next.path, true);
        const staged = stages.get(next.id)!;
        next.inode = inode(staged);
        linkSync(staged, file);
        unlinkSync(staged);
        stages.delete(next.id);
        written++;
      }
    }
    let current = state.git;
    if (current !== null && changes.length) current = commit(root, meta, files, current);
    save(meta, { ...state, git: current, cursor: head, files });
    return {
      root,
      cursor: head,
      written,
      removed,
      files: files.length,
      commit: current || undefined,
    };
  } finally {
    for (const name of stages.values()) unlinkSync(name);
    unlinkSync(lock);
  }
}
