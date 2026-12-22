// bun scripts/design-refs.ts <public X URL | markdown file> ...
// Requires curl and ffprobe. Only the public handle and post ID go to FxTwitter.
// Optionally restrict a note with <!-- design-refs:start --> and <!-- design-refs:end -->.
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, link, rm } from "node:fs/promises";

const root = join(homedir(), "Downloads", "design-references");
const posts = new Map<string, string>();
for (const arg of Bun.argv.slice(2)) {
  let input = /^https?:/.test(arg) ? arg : await Bun.file(arg).text();
  const start = "<!-- design-refs:start -->";
  const end = "<!-- design-refs:end -->";
  if (input.includes(start) || input.includes(end)) {
    const a = input.indexOf(start),
      b = input.indexOf(end);
    if (a < 0 || b < a) throw Error("Invalid design reference markers");
    input = input.slice(a, b);
  }
  for (const [, handle, id] of input.matchAll(
    /https?:\/\/(?:www\.|mobile\.)?(?:x|twitter)\.com\/(\w{1,15})\/status\/(\d{1,22})\b/gi,
  )) {
    posts.set(id, handle);
  }
}
if (!posts.size)
  throw Error("Supply a public X status URL or a note containing links");
for (const tool of ["curl", "ffprobe"])
  if (!Bun.which(tool)) throw Error("Missing " + tool);

async function run(cmd: string[]) {
  const p = Bun.spawn(cmd, { stdout: "pipe", stderr: "pipe" });
  const [code, out, err] = await Promise.all([
    p.exited,
    new Response(p.stdout).text(),
    new Response(p.stderr).text(),
  ]);
  if (code) throw Error(err.trim() || cmd[0] + " failed");
  return out;
}

const curl = ["curl", "-q", "-fsS", "--retry", "1", "--max-time", "100"];
async function verify(path: string) {
  const result = await run([
    "ffprobe",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    path,
  ]);
  if (!/^[1-9]\d*,[1-9]\d*/.test(result))
    throw Error("No visual stream in " + path);
}

async function save(url: string, dir: string, index: number) {
  const parsed = new URL(url);
  const ext = parsed.pathname.match(/\.(mp4|jpe?g|webp|png|gif)$/i)?.[1];
  if (
    !ext ||
    !["https://video.twimg.com", "https://pbs.twimg.com"].includes(
      parsed.origin,
    )
  )
    throw Error("Unexpected media URL");
  const path = join(dir, String(index + 1).padStart(2, "0") + "." + ext);
  if (await Bun.file(path).exists()) {
    await verify(path);
    return path;
  }
  const temp = path + "." + crypto.randomUUID();
  try {
    await run([...curl, "--max-filesize", "300000000", "-o", temp, url]);
    await verify(temp);
    await link(temp, path); // Never replace a local file.
    return path;
  } finally {
    await rm(temp, { force: true });
  }
}

const queue = posts.entries();
async function worker() {
  for (const [id, handle] of queue) {
    const status = handle + "/status/" + id;
    try {
      const data = await run([
        ...curl,
        "--max-filesize",
        "4000000",
        "https://api.fxtwitter.com/" + status,
      ]);
      const { tweet } = JSON.parse(data);
      if (tweet?.id !== id) throw Error("Post unavailable");
      const media = tweet.media?.all?.length
        ? tweet.media.all
        : tweet.quote?.media?.all;
      if (!media?.length) {
        console.log(JSON.stringify({ id, status, files: [] }));
        continue;
      }
      const dir = join(root, handle + "-" + id);
      await mkdir(dir, { recursive: true });
      const files = [];
      for (const [index, item] of media.entries())
        files.push(await save(item.url, dir, index));
      console.log(JSON.stringify({ id, status, files }));
    } catch (error) {
      console.error(status, String(error));
      process.exitCode = 1;
    }
  }
}
await Promise.all(Array.from({ length: 5 }, worker));
