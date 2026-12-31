import { createHash } from "node:crypto";
import { mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { z } from "zod/mini";
import { MAX_FILE } from "../src/files";
import { filtered } from "./helium";
import {
  type ArticleOutput,
  publishText,
  readPrivate,
  replyWriter,
  pathEntry,
  syncDirectory,
} from "./private-files";

export type LayoutJob = {
  file: string;
  pages: number[];
  model: string;
  prompt: string;
  accept: (response: string) => void;
};

const digest = (data: string | Uint8Array) => createHash("sha256").update(data).digest("hex");
const reply = z.strictObject({ response: z.string(), sha256: z.string() });

async function saved(path: string, directory = false) {
  const stat = await pathEntry(path);
  if (!stat) return;
  if (!directory && stat.isFile() && stat.nlink !== 1)
    throw Error("Layout file has multiple links. Check " + path + " before continuing.");
  if (
    (directory ? !stat.isDirectory() : !stat.isFile()) ||
    (stat.mode & 0o077) !== 0 ||
    (process.getuid && stat.uid !== process.getuid())
  )
    throw Error("Expected a private layout " + (directory ? "directory: " : "file: ") + path);
  return stat;
}

// The recipe is local and immutable. Never execute a prompt or open a filename
// read from disk. Replay can only match a plan generated from this exact PDF.
export async function recordLayout(
  bytes: Uint8Array,
  jobs: LayoutJob[],
  metadata: boolean,
  run:
    | { layout: string }
    | { destination: ArticleOutput; send: (job: LayoutJob) => Promise<string> },
) {
  const folder = "layout" in run ? run.layout : run.destination.path + ".helium";
  console.log("Private layout records: " + folder);
  const source = digest(bytes);
  const plan = (meta: boolean) => jobs.filter((job) => meta || job.file !== "metadata.json");
  const describe = (meta: boolean) =>
    JSON.stringify(
      {
        format: "papers-layout-1",
        source,
        metadata: meta,
        requests: plan(meta).map(({ file, pages, model, prompt }) => ({
          file,
          pages,
          model,
          prompt,
        })),
      },
      null,
      2,
    );
  const manifest = join(folder, "layout.json");
  if (!(await saved(folder, true))) {
    if ("layout" in run) throw Error("Missing saved layout. Replay is offline.");
    await mkdir(folder, { mode: 0o700 });
    await syncDirectory(dirname(folder));
    await publishText(join(folder, ".gitignore"), "*\n");
    await publishText(manifest, describe(metadata));
  }
  const root = await saved(folder, true);
  if (!root || !(await saved(manifest))) throw Error("Missing layout manifest: " + manifest);
  const recordReply = await replyWriter(folder, "destination" in run ? run.destination : undefined);
  const text = (await readPrivate(manifest, MAX_FILE)).toString();
  if ("layout" in run) metadata = text === describe(true);
  if (text !== describe(metadata))
    throw Error("Saved layout does not match this PDF, metadata choice, model or prompt.");
  const recipe = digest(text);
  const steps = plan(metadata);
  const expected = new Set(["layout.json", ...steps.map((job) => job.file)]);
  if ((await readdir(folder)).some((file) => file.endsWith(".json") && !expected.has(file)))
    throw Error("Unexpected layout records. Check " + folder + ".");

  function checksum(job: LayoutJob, response: string) {
    return digest(JSON.stringify([recipe, job.file, response]));
  }
  function validate(job: LayoutJob, data: string) {
    let reason = "Failed or invalid replies are not retried.";
    try {
      const saved = JSON.parse(data);
      if (saved?.failure === filtered) reason = filtered;
      const result = reply.parse(saved);
      if (result.sha256 !== checksum(job, result.response)) throw Error();
      job.accept(result.response);
    } catch {
      // Keep diagnostics (including model text and malformed JSON) private.
      throw Error("Inspect " + join(folder, job.file) + ". " + reason);
    }
  }
  // Even an invalid response after a gap must block all new requests.
  const missing: LayoutJob[] = [];
  for (const job of steps) {
    const path = join(folder, job.file);
    if (await saved(path)) validate(job, (await readPrivate(path, MAX_FILE)).toString());
    else missing.push(job);
  }
  for (const job of missing) {
    if ("layout" in run) throw Error("Missing " + job.file + ". Replay is offline.");
    const data = await recordReply(job.file, async () => {
      const result = await run.send(job).then(
        (response) => ({ response, sha256: checksum(job, response) }),
        (error: unknown) => ({
          failure: error instanceof Error ? error.message : "Request failed.",
        }),
      );
      return JSON.stringify(result, null, 2);
    });
    validate(job, data);
  }
}
