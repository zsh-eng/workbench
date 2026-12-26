import { historyFile } from "@workbench/reader-history";
import { HISTORY_BYTES, HISTORY_TYPE } from "@workbench/reader-history/wire";
import { getCredential } from "./auth";
import { readMirror } from "./queries";
import { readFetch } from "./sync";

export function prepareHistory(text: string) {
  // Re-encode only known fields. Never upload the raw export or print passages on errors.
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw Error("Expected Reader history JSON.");
  }
  const parsed = historyFile.safeParse(value);
  if (!parsed.success)
    throw Error("Invalid Reader history at " + (parsed.error.issues[0]?.path.join(".") || "root"));
  const { books } = parsed.data;
  const bytes = Buffer.from(JSON.stringify(parsed.data));
  if (bytes.length > HISTORY_BYTES) throw Error("Reader history exceeds 32 MiB.");
  const id = "xxh64:" + Bun.hash.xxHash64(bytes).toString(16).padStart(16, "0");
  return {
    bytes,
    summary: {
      id,
      bytes: bytes.length,
      books: books.length,
      goodreads: books.filter((b) => b.goodreads).length,
      playBooks: books.filter((b) => b.playBooks).length,
      readest: books.filter(b=>b.readest).length,
      nlb: books.filter(b=>b.nlb).length,
      printLoans: books.reduce((n,b)=>n+(b.nlb?.length ?? 0),0),
      kindle: books.filter((b) => b.kindle).length,
      libby: books.filter((b) => b.libby.length).length,
      covers: books.filter((b) => b.cover).length,
    },
  };
}

export async function seedHistory(options: {
  input: string;
  origin: string;
  directory: string;
  apply?: boolean;
  json: boolean;
}) {
  const { origin, directory, input, apply } = options;
  const { bytes, summary } = prepareHistory(await Bun.file(input).text());
  const report = (status: string) =>
    console.log(JSON.stringify({ status, ...summary }, null, options.json ? undefined : 2));
  if (!apply) return report("preview");
  const scope = readMirror(directory, origin, (db) =>
    db
      .query<{ userId: string; epoch: string }, [string]>(
        "SELECT user_id userId,epoch FROM scopes WHERE origin=? AND namespace='reader'",
      )
      .get(origin),
  );
  if (!scope) throw Error("Run wb sync --namespace reader first.");
  const token = getCredential(origin, directory);
  if (!token) throw Error("Run wb auth login first.");
  const headers = {
    "X-Sync-Scope": JSON.stringify({
      origin,
      userId: scope.userId,
      namespace: "reader",
      epoch: scope.epoch,
    }),
  };
  const send = readFetch(origin, token);
  const url = origin + "/api/apps/reader/files";
  const list = await send(url + "?history=1", { headers });
  if (!list.ok)
    throw Error("Reader account check failed (" + list.status + "). Check the mirror and login.");
  const { files } = (await list.json()) as { files: { id: string; mediaType: string }[] };
  if (files.some((f) => f.mediaType !== HISTORY_TYPE || f.id !== summary.id))
    throw Error("Account history differs. No files were changed.");
  if (!files.length) {
    const save = await fetch(url + "/history", {
      method: "PUT",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
      headers: { ...headers, Authorization: "Bearer " + token, "Content-Type": HISTORY_TYPE },
      body: bytes,
    });
    if (!save.ok) throw Error("Reader history upload failed (" + save.status + ").");
    if (((await save.json()) as { id: string }).id !== summary.id)
      throw Error("Unexpected Reader history ID.");
  }
  const copy = await send(url + "/" + summary.id, { headers, signal: AbortSignal.timeout(120000) });
  if (
    !copy.ok ||
    copy.headers.get("Content-Type") !== HISTORY_TYPE ||
    !Buffer.from(await copy.arrayBuffer()).equals(bytes)
  )
    throw Error("Reader history could not be verified.");
  report(files.length ? "already verified" : "uploaded and verified");
}
