import { parseArgs } from "node:util";
import { VaultIndex } from "../src/search";
import { changeText, newNote, renameEntry, trashEntry } from "../src/vault/records";
import type { Entry } from "../src/vault/types";
import { digest, HubStore, maxPush, Problem, type Stored } from "./hub-db";
import { serveHub } from "./hub";

const usage =
  "bun run damai <serve|list|read|search|links|new|patch|append|rename|trash|restore|config> --home DIR. See apps/damai/HUB.md.";
const fail = (message: string): never => {
  throw new Problem(400, message);
};
const string = { type: "string" } as const;
const flag = { type: "boolean" } as const;
function parse() {
  try {
    return parseArgs({
      args: process.argv.slice(2),
      allowPositionals: true,
      strict: true,
      options: {
        home: string,
        port: string,
        help: flag,
        all: flag,
        open: flag,
        limit: string,
        "allow-origin": { ...string, multiple: true },
        "token-file": string,
        "if-revision": string,
        "expected-digest": string,
        text: string,
        stdin: flag,
        find: string,
        replace: string,
        json: string,
      },
    });
  } catch {
    return fail(usage);
  }
}
type Options = ReturnType<typeof parse>["values"];

async function textInput(opts: Options, fallback?: string) {
  if (opts.stdin && opts.text !== undefined) return fail("Use one of --text or --stdin.");
  const value = opts.stdin
    ? new TextDecoder("utf-8", { fatal: true }).decode(await Bun.stdin.arrayBuffer())
    : (opts.text ?? fallback);
  if (value === undefined) return fail("Provide --text or --stdin.");
  if (Buffer.byteLength(value) > maxPush) throw new Problem(413, "Input exceeds 32 MiB.");
  return value;
}

function summary(db: HubStore, row: Stored) {
  const { id, path, kind, createdAt, updatedAt, deleted, asset, text } = row.entry;
  return {
    id,
    path,
    kind,
    createdAt,
    updatedAt,
    deleted,
    asset,
    revision: db.revision(row),
    digest: asset?.digest ?? digest(text),
  };
}

function guard(db: HubStore, row: Stored, opts: Options, content: boolean) {
  const revision = opts["if-revision"],
    hash = opts["expected-digest"];
  if (!revision && (!content || !hash))
    return fail("Read the item first and supply --if-revision.");
  if (
    (revision !== undefined && revision !== db.revision(row)) ||
    (hash !== undefined && hash !== summary(db, row).digest)
  ) {
    throw new Problem(409, "Revision or digest changed. Read again before editing.");
  }
}

async function edit(db: HubStore, command: string, row: Stored, opts: Options, path?: string) {
  const content = command === "append" || command === "patch";
  guard(db, row, opts, content);
  const { entry } = row;
  if (entry.deleted && command !== "restore")
    throw new Problem(409, "Restore the item before editing.");
  let next: Entry;
  if (content) {
    if (entry.kind !== "note") return fail("Only Markdown and text files are editable.");
    let value: string;
    if (command === "patch" && (opts.find !== undefined || opts.replace !== undefined)) {
      if (!opts.find || opts.replace === undefined || opts.text !== undefined || opts.stdin)
        return fail("Use --find and --replace together for a single text patch.");
      const index = entry.text.indexOf(opts.find);
      if (index < 0 || entry.text.indexOf(opts.find, index + 1) >= 0)
        throw new Problem(409, "Expected exactly one matching passage.");
      value =
        entry.text.slice(0, index) + opts.replace + entry.text.slice(index + opts.find.length);
    } else {
      const input = await textInput(opts);
      value = command === "append" ? entry.text + input : input;
    }
    next = await changeText(entry, value, db.actor);
  } else if (command === "rename") {
    if (!path) return fail("Provide the full destination path.");
    next = renameEntry(entry, path, db.actor);
  } else next = trashEntry(entry, command === "trash", db.actor);
  return summary(db, await db.commit(row, next));
}

async function run(db: HubStore, args: string[], opts: Options) {
  const [command, item, target] = args;
  if (command === "list")
    return { hub: db.hub, items: db.all(opts.all).map((row) => summary(db, row)) };
  if (command === "config") {
    if (item === "read") return db.config();
    const revision = opts["if-revision"];
    if (item !== "set" || !revision || !/^\d+$/.test(revision))
      return fail("Use config read or config set --if-revision N with --json or --stdin.");
    if (!!opts.stdin === (opts.json !== undefined))
      return fail("Supply exactly one of --stdin or --json.");
    const input = opts.json ?? (await textInput(opts));
    let settings: unknown;
    try {
      settings = JSON.parse(input);
    } catch {
      return fail("Expected a JSON settings object.");
    }
    return db.configure({ version: 1, revision: Number(revision), settings });
  }
  if (!item) return fail("Provide a path, item ID or search query.");
  if (command === "search" || command === "links") {
    const index = new VaultIndex();
    const rows = db.all();
    index.replace(rows.map(({ entry }) => entry));
    if (command === "links") {
      const id = db.find(item).entry.id;
      return { id, outgoing: index.outgoing(id), backlinks: index.backlinks(id) };
    }
    const limit = Number(opts.limit ?? 40);
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > 200)
      return fail("Choose a limit from 1 to 200.");
    return {
      items: index.search(args.slice(1).join(" "), { mode: opts.open ? "open" : "search", limit }),
    };
  }
  if (command === "new") {
    const next = newNote(item, await textInput(opts, ""), db.actor);
    return summary(db, await db.commit(undefined, next));
  }
  const row = db.find(item);
  if (command === "read") return { ...summary(db, row), text: row.entry.text };
  return edit(db, command!, row, opts, target);
}

async function main() {
  process.umask(0o077);
  const { values: opts, positionals: args } = parse();
  if (opts.help) return console.log(JSON.stringify({ usage }));
  const [command] = args;
  const guards = "if-revision expected-digest";
  const allowed: Record<string, string> = {
    serve: "port token-file allow-origin",
    list: "all",
    read: "",
    links: "",
    search: "open limit",
    new: "text stdin",
    patch: guards + " text stdin find replace",
    append: guards + " text stdin",
    rename: "if-revision",
    trash: "if-revision",
    restore: "if-revision",
    config: args[1] === "read" ? "" : "if-revision json stdin",
  };
  if (!command || !Object.hasOwn(allowed, command)) return fail(usage);
  const fields = new Set(("home " + allowed[command]).split(" "));
  if (Object.keys(opts).some((k) => !fields.has(k)))
    return fail("Unexpected option for this command.");
  const home = opts.home ?? process.env.DAMAI_HOME;
  if (!home?.trim()) return fail("Choose a private --home DIR or set DAMAI_HOME.");
  if (
    command !== "search" &&
    args.length !== (command === "rename" ? 3 : ["serve", "list"].includes(command) ? 1 : 2)
  )
    return fail(usage);
  if (command === "serve") {
    const port = Number(opts.port ?? 4277);
    if (!Number.isInteger(port) || port < 0 || port > 65535) return fail("Invalid loopback port.");
    const server = serveHub({
      home,
      port,
      allowedOrigins: opts["allow-origin"],
      tokenFile: opts["token-file"],
    });
    console.log(JSON.stringify({ url: server.url, hub: server.hub }));
    const stop = () => {
      void server.stop();
    };
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
    return;
  }
  const db = new HubStore(home);
  try {
    console.log(JSON.stringify(await run(db, args, opts)));
  } finally {
    db.close();
  }
}

try {
  await main();
} catch (error) {
  const problem =
    error instanceof Problem
      ? error
      : new Problem(
          400,
          "Damai could not complete the command. Check the private directory, file type and arguments.",
        );
  process.stderr.write(JSON.stringify({ error: problem.message, status: problem.status }) + "\n");
  process.exitCode = 1;
}
