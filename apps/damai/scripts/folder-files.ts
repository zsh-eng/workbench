// Mac companion only. Bun's fs.rename replaces a destination unconditionally.
// Darwin lets us publish only into a vacant slot or swap atomically, so the
// displaced bytes remain available if another writer wins the last race.
import { dlopen } from "bun:ffi";
import {
  closeSync,
  constants,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readSync,
  realpathSync,
  writeFileSync,
  type BigIntStats,
} from "node:fs";
import { join, resolve } from "node:path";

const NOFOLLOW_ANY = 0x20000000;
const RENAME_SWAP = 2,
  RENAME_EXCL = 4,
  RENAME_NOFOLLOW_ANY = 16;
const directoryFlags = constants.O_DIRECTORY | constants.O_RDONLY | NOFOLLOW_ANY;
const native =
  process.platform === "darwin"
    ? dlopen("/usr/lib/libSystem.B.dylib", {
        openat: { args: ["i32", "ptr", "i32"], returns: "i32" },
        mkdirat: { args: ["i32", "ptr", "u32"], returns: "i32" },
        unlinkat: { args: ["i32", "ptr", "i32"], returns: "i32" },
        renameatx_np: { args: ["i32", "ptr", "i32", "ptr", "u32"], returns: "i32" },
      }).symbols
    : undefined;
const cstr = (value: string) => Buffer.from(value + "\0");

export class FolderError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}
export function conflict(): never {
  throw new FolderError(
    409,
    "The file changed or the destination is occupied. Refresh before saving.",
  );
}
export const maxNote = 8 * 1024 * 1024;
export const maxAsset = 128 * 1024 * 1024;
export const digest = (data: Uint8Array | string) => Bun.SHA256.hash(data, "hex");
export const identity = (s: BigIntStats) => s.dev + ":" + s.ino + ":" + s.birthtimeNs;
export const version = (s: BigIntStats) =>
  identity(s) + ":" + s.size + ":" + s.mtimeNs + ":" + s.ctimeNs;
function safeFile(s: BigIntStats, limit: number) {
  return s.isFile() && s.nlink === 1n && s.size <= limit;
}
export type Contents = { bytes: Uint8Array<ArrayBuffer>; stat: BigIntStats; hash: string };

function relative(path: string) {
  if (
    !path.isWellFormed() ||
    path.includes("\0") ||
    path.split("/").some((part) => !part || part === "." || part === "..")
  )
    throw new FolderError(400, "Expected a relative path.");
}

// All paths below are built by the store from checked relative names. Keep
// the root fd pinned. Descendant opens and publishes reject symlink parents
// in the kernel, including if a watcher callback arrived too late.
export class FolderFiles {
  readonly root: string;
  readonly rootId: string;
  private readonly fd: number;
  constructor(root: string) {
    if (!native) throw new FolderError(400, "Open Folder requires the Mac companion.");
    if (!root || !lstatSync(resolve(root)).isDirectory())
      throw new FolderError(400, "Choose a directory, not a symlink.");
    this.root = realpathSync(root);
    if (this.root === "/") throw new FolderError(400, "Choose a specific notes directory.");
    this.fd = openSync(this.root, directoryFlags);
    this.rootId = identity(fstatSync(this.fd, { bigint: true }));
  }
  close() {
    closeSync(this.fd);
  }
  check() {
    if (identity(lstatSync(this.root, { bigint: true })) !== this.rootId) conflict();
  }
  read(path: string, limit: number): Contents {
    relative(path);
    const file = native!.openat(
      this.fd,
      cstr(path),
      constants.O_RDONLY | constants.O_NONBLOCK | NOFOLLOW_ANY,
    );
    if (file < 0) conflict();
    try {
      const stat = fstatSync(file, { bigint: true });
      if (!safeFile(stat, limit)) conflict();
      const bytes = new Uint8Array(Number(stat.size));
      for (let start = 0; start < bytes.length;) {
        const count = readSync(file, bytes, start, bytes.length - start, null);
        if (!count) conflict();
        start += count;
      }
      if (version(fstatSync(file, { bigint: true })) !== version(stat)) conflict();
      return { bytes, stat, hash: digest(bytes) };
    } finally {
      closeSync(file);
    }
  }
  private parents(path: string) {
    let dir = this.fd;
    try {
      for (const part of path.split("/").slice(0, -1)) {
        const name = cstr(part);
        let child = native!.openat(dir, name, directoryFlags);
        if (child < 0) {
          if (native!.mkdirat(dir, name, 0o700) < 0) conflict();
          child = native!.openat(dir, name, directoryFlags);
          if (child < 0) conflict();
        }
        if (dir !== this.fd) closeSync(dir);
        dir = child;
      }
    } finally {
      if (dir !== this.fd) closeSync(dir);
    }
  }
  private publish(from: string, to: string, swap = false) {
    const flags = RENAME_NOFOLLOW_ANY | (swap ? RENAME_SWAP : RENAME_EXCL);
    if (native!.renameatx_np(this.fd, cstr(from), this.fd, cstr(to), flags) !== 0) conflict();
  }
  move(from: string, to: string, current: Contents) {
    relative(from);
    relative(to);
    this.parents(to);
    this.publish(from, to);
    // A replacement can win after validation but before the exclusive move.
    // Verify the actual inode and bytes (including BOM and line endings).
    // On mismatch, move it back only if the original name is still free.
    try {
      const moved = this.read(to, maxAsset);
      if (identity(moved.stat) === identity(current.stat) && moved.hash === current.hash)
        return moved;
    } catch {
      // If the replacement is unreadable, also try to undo our move.
    }
    try {
      this.publish(to, from);
    } catch {
      throw new FolderError(
        409,
        "Concurrent move. Inspect both " + from + " and " + to + " before retrying.",
      );
    }
    conflict();
  }
  write(path: string, bytes: Uint8Array, current?: Contents) {
    relative(path);
    this.parents(path);
    const temp = ".damai-" + crypto.randomUUID() + ".tmp";
    const fd = openSync(
      join(this.root, temp),
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NOFOLLOW_ANY,
      0o600,
    );
    let disposable = true;
    try {
      try {
        // openSync creates the staged file with an absolute path. Confirm it
        // belongs to the original directory before writing private contents.
        if (identity(fstatSync(fd, { bigint: true })) !== identity(this.read(temp, 0).stat))
          conflict();
        writeFileSync(fd, bytes);
        if (current) fchmodSync(fd, Number(current.stat.mode & 0o777n));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      this.check();
      this.publish(temp, path, !!current);
      disposable = false;
      if (!current) return;
      // Never discard unexpected contents, even if a tool replaced the
      // original between the optimistic revision check and atomic swap.
      try {
        const prior = this.read(temp, maxNote);
        if (prior.hash !== current.hash || identity(prior.stat) !== identity(current.stat)) {
          if (this.read(path, maxNote).hash === digest(bytes)) {
            this.publish(temp, path, true);
            if (this.read(temp, maxNote).hash === digest(bytes)) disposable = true;
          }
          conflict();
        }
        disposable = true;
      } catch {
        if (disposable) conflict();
        throw new FolderError(
          409,
          "Concurrent change. Inspect the preserved file " + temp + " before retrying.",
        );
      }
    } finally {
      if (disposable) native!.unlinkat(this.fd, cstr(temp), 0);
    }
  }
}
