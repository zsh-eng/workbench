import { constants } from "node:fs";
import { link, lstat, open, readdir, realpath, unlink } from "node:fs/promises";
import { dirname, join } from "node:path";

// A dangling symlink is an occupied path, never a missing response.
export function pathEntry(path: string) {
  return lstat(path).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "ENOENT") throw error;
    return undefined;
  });
}

// Do not follow links or block on a pipe supplied in place of a regular file.
export async function readPrivate(path: string, maxBytes: number) {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await file.stat();
    if (!info.isFile() || !info.size || info.size > maxBytes)
      throw Error("Invalid or oversized file: " + path);
    const bytes = await file.readFile();
    if (bytes.length !== info.size) throw Error("File changed while reading: " + path);
    return bytes;
  } finally {
    await file.close();
  }
}

// A model call can outlive a rename of the user's output or scan directory.
// Verify both the directory identity and its resolved path across those waits.
export async function guardDirectory(folder: string) {
  const root = await pathEntry(folder);
  if (!root?.isDirectory()) throw Error("Invalid directory: " + folder);
  const canonical = await realpath(folder);
  return async () => {
    const now = await pathEntry(folder);
    if (
      !now?.isDirectory() ||
      now.ino !== root.ino ||
      now.dev !== root.dev ||
      (await realpath(folder)) !== canonical
    )
      throw Error("The directory changed during extraction.");
  };
}

// Syncing a new file alone doesn't persist the directory entry on a crash.
export async function syncDirectory(folder: string) {
  const handle = await open(
    folder,
    constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW,
  );
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

// Publish only complete private files. A competing writer keeps its own file.
export async function publishText(path: string, text: string) {
  const temp = path + "." + crypto.randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(text);
      await file.sync();
    } finally {
      await file.close();
    }
    await link(temp, path);
  } finally {
    await unlink(temp);
  }
  await syncDirectory(dirname(path));
}

export type ArticleOutput = { path: string; checkDirectory: () => Promise<void> };

// Reserve the request before contacting the provider. If a machine stops
// before the reply lands, leave the claim for inspection. The outcome of
// an interrupted request is unknown even if the process is no longer alive.
export async function replyWriter(folder: string, destination?: ArticleOutput) {
  const checkFolder = await guardDirectory(folder);
  const pending = join(folder, "request.pending");
  if (await pathEntry(pending))
    throw Error("A request is running or was interrupted. Check " + pending + " before retrying.");
  // An interruption between syncing and linking can leave the only copy of
  // a response (even a refusal) in a temp file. Check every batch before any call.
  const names = new Set(await readdir(folder));
  for (const name of names) {
    const temp = /^((?:reply-\d+|metadata)\.json)\.[^.]+\.tmp$/.exec(name);
    if (temp && !names.has(temp[1]))
      throw Error("Unpublished reply. Inspect " + join(folder, name) + " before continuing.");
  }
  return async (file: string, request: () => Promise<string>) => {
    const path = join(folder, file);
    await checkFolder();
    await destination?.checkDirectory();
    await publishText(pending, JSON.stringify({ pid: process.pid, file }));
    if ((await pathEntry(path)) || (destination && (await pathEntry(destination.path)))) {
      await unlink(pending);
      throw Error("The output changed during extraction. Check " + folder + ".");
    }
    const data = await request();
    await checkFolder();
    await publishText(path, data);
    await unlink(pending);
    await syncDirectory(folder);
    return data;
  };
}
