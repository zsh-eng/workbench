import { createHash } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { codePath } from "../service/self";

const HASH_LIMIT = 8 * 1024 * 1024;

async function fingerprint(path: string) {
  const info = await stat(path);
  // A compiled executable is large; installs replace it, which changes its identity.
  if (info.size > HASH_LIMIT) return `${info.dev}:${info.ino}:${info.size}:${info.mtimeMs}`;
  return createHash("sha256")
    .update(await readFile(path))
    .digest("hex");
}

function defaultCodePaths(): string[] {
  const paths = [codePath()];
  try {
    const modulePath = fileURLToPath(import.meta.url);
    if (
      modulePath &&
      !modulePath.includes("$bunfs") &&
      !modulePath.includes("~BUN") &&
      !paths.includes(modulePath)
    )
      paths.push(modulePath);
  } catch {
    /* Compiled executables do not have a filesystem module URL. */
  }
  return paths;
}

/** Reports whether the code on disk differs from the code this process started
 * with. A rebuild replaces the CLI entry and/or server chunk on disk. */
export function createCodeCheck(path?: string) {
  const targets = path ? [path] : defaultCodePaths();
  const initial = Promise.all(targets.map((target) => fingerprint(target).catch(() => null)));
  return async () => {
    const starts = await initial;
    for (let i = 0; i < targets.length; i++) {
      const start = starts[i];
      if (!start) continue;
      try {
        if ((await fingerprint(targets[i]!)) !== start) return true;
      } catch {
        // A server chunk with a new hash removes the old filename on disk.
        if (i > 0) return true;
      }
    }
    return false;
  };
}

/** The entry script that an index.html loads, such as /assets/index-abc.js. */
export function webEntry(html: string) {
  return /<script\b[^>]*\bsrc="(\/assets\/[^"]+\.js)"/.exec(html)?.[1] ?? null;
}
