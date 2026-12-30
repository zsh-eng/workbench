import { parseArgs } from "node:util";
import { VaultIndex } from "../src/search";
import {
  changeText,
  type Edit,
  incomingEdits,
  newNote,
  openNote,
  renameEntry,
  trashEntry,
} from "../src/vault/records";
import type { Entry } from "../src/vault/types";
import { digest, HubStore, maxPush, Problem, type Stored } from "./hub-db";
import { serveHub } from "./hub";
import { agentHint, announce, identity } from "./agent-ipc";

const usage =
  "bun run damai <serve|list|read|search|links|new|patch|append|cursor|rename|trash|restore|config> --home DIR. See apps/damai/HUB.md.";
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
        agent: string,
        session: string,
        anchor: string,
        head: string,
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

function agentOptions(opts: Options) {
  if (opts.agent === undefined) {
    if (opts.port !== undefined || opts.session !== undefined) return fail("Provide --agent NAME.");
    return;
  }
  const agent = identity.safeParse({
    session: opts.session ?? crypto.randomUUID(),
    label: opts.agent.trim(),
  });
  if (!agent.success) return fail("Use a short agent name and a valid session UUID.");
  const port = Number(opts.port ?? 4277);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return fail("Invalid loopback port.");
  return { ...agent.data, port };
}

function offset(text: string, raw?: string) {
  const value = Number(raw);
  if (
    !raw ||
    !/^\d+$/.test(raw) ||
    value > text.length ||
    /[\udc00-\udfff]/.test(text[value] ?? "")
  )
    return fail("Use a UTF-16 offset at a character boundary in this note.");
  return value;
}

// Keep the match's context intact, including the IDs of surviving characters.
// Diff only this passage so an identical line elsewhere cannot be deleted.
async function patchEdits(
  index: number,
  before: string,
  after: string,
  actor: string,
): Promise<Edit[]> {
  let start = 0,
    fromEnd = before.length,
    toEnd = after.length;
  while (start < fromEnd && before[start] === after[start]) start++;
  if (/[\udc00-\udfff]/.test(before[start] ?? "")) start--;
  while (fromEnd > start && toEnd > start && before[fromEnd - 1] === after[toEnd - 1]) {
    fromEnd--;
    toEnd--;
  }
  if (/[\udc00-\udfff]/.test(before[fromEnd] ?? "")) {
    fromEnd++;
    toEnd++;
  }

  const base = index + start;
  if (fromEnd === start || toEnd === start) return [[base, index + fromEnd, base, index + toEnd]];

  // Use a disposable document to get Loro's UTF-16 offsets without
  // importing its IDs into the live note. Even a long passage can contain
  // just two tiny changes around a shared paragraph.
  const match = newNote("match.md", before.slice(start, fromEnd), actor);
  const text = after.slice(start, toEnd);
  const scratch = await openNote(match);
  try {
    try {
      scratch.text.update(text, { timeoutMs: 250 });
    } catch {
      throw new Problem(
        400,
        "Could not compare these passages. Try a shorter --find and --replace.",
      );
    }
    const snapshot = Buffer.from(scratch.doc.export({ mode: "snapshot" })).toString("base64");
    const edits = await incomingEdits(match, { ...match, text, snapshot });
    if (!edits?.length) throw new Problem(400, "Could not determine the change within the match.");
    return edits.map(([a, b, c, d]) => [base + a, base + b, base + c, base + d]);
  } finally {
    scratch.close();
  }
}

async function edit(db: HubStore, command: string, row: Stored, opts: Options, path?: string) {
  const content = command === "append" || command === "patch";
  guard(db, row, opts, content);
  const { entry } = row;
  if (entry.deleted && command !== "restore")
    throw new Problem(409, "Restore the item before editing.");
  const agent = agentOptions(opts);
  if (command === "cursor") {
    if (!agent || opts.anchor === undefined) return fail("Provide --agent NAME and --anchor N.");
    if (entry.kind !== "note") return fail("Select a Markdown or text note.");
    const { port, session, label } = agent;
    const anchor = offset(entry.text, opts.anchor),
      head = offset(entry.text, opts.head ?? opts.anchor);
    const sent = await announce(db.home, port, {
      hub: db.hub.id,
      file: entry.id,
      seq: row.seq,
      session,
      label,
      anchor,
      head,
      kind: "cursor",
    });
    if (!sent) throw new Problem(503, agentHint);
    return { id: entry.id, revision: db.revision(row), session, presence: "published" };
  }
  let next: Entry;
  let edits: Edit[] | undefined;
  let reported: Edit | undefined;
  if (content) {
    if (entry.kind !== "note") return fail("Only Markdown and text files are editable.");
    let value: string;
    if (command === "patch" && (opts.find !== undefined || opts.replace !== undefined)) {
      if (!opts.find || opts.replace === undefined || opts.text !== undefined || opts.stdin)
        return fail("Use --find and --replace together for a single text patch.");
      const index = entry.text.indexOf(opts.find);
      if (index < 0 || entry.text.indexOf(opts.find, index + 1) >= 0)
        throw new Problem(409, "Expected exactly one matching passage.");
      const replacement = opts.replace.replace(/\r\n?/g, "\n");
      const end = index + opts.find.length;
      value = entry.text.slice(0, index) + replacement + entry.text.slice(end);
      edits = await patchEdits(index, opts.find, replacement, db.actor);
      // A phrase replacement can contain tiny retained runs (e.g. the
      // initial "b" and space in "by six" → "before dawn"). Point to the
      // submitted phrase, rather than an arbitrary piece of a word. Keep
      // larger passages and multiline context on the last actual change.
      if (
        agent &&
        replacement.length <= 160 &&
        !replacement.includes("\n") &&
        !opts.find.includes("\n")
      ) {
        reported = [index, end, index, index + replacement.length];
      }
    } else {
      const input = (await textInput(opts)).replace(/\r\n?/g, "\n");
      value = command === "append" ? entry.text + input : input;
      if (command === "append") {
        const at = entry.text.length;
        edits = [[at, at, at, value.length]];
      }
    }
    next = await changeText(entry, value, db.actor, Date.now(), edits);
  } else if (command === "rename") {
    if (!path) return fail("Provide the full destination path.");
    next = renameEntry(entry, path, db.actor);
  } else next = trashEntry(entry, command === "trash", db.actor);
  const saved = await db.commit(row, next);
  const result = summary(db, saved);
  if (!agent) return result;
  const { port, session, label } = agent;
  if (saved.seq === row.seq) return { ...result, session, presence: "unchanged" };
  // A full-text patch uses Loro's diff, preserving unchanged character IDs.
  // Report only the last changed passage, never the entire note by default.
  const last =
    reported ?? (edits ?? (await incomingEdits(entry, saved.entry).catch(() => undefined)))?.at(-1);
  const sent =
    last &&
    (await announce(db.home, port, {
      hub: db.hub.id,
      file: entry.id,
      seq: saved.seq,
      session,
      label,
      anchor: last[2],
      head: last[3],
      kind: "edit",
    }));
  return sent
    ? { ...result, session, presence: "published" }
    : { ...result, session, presence: "unavailable", presenceHint: agentHint };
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
  const guards = "if-revision expected-digest agent session port";
  const allowed: Record<string, string> = {
    serve: "port token-file allow-origin",
    list: "all",
    read: "",
    links: "",
    search: "open limit",
    new: "text stdin",
    patch: guards + " text stdin find replace",
    append: guards + " text stdin",
    cursor: "if-revision agent session port anchor head",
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
    const available = await server.presence;
    console.log(
      JSON.stringify({
        url: server.url,
        hub: server.hub,
        presence: available ? "available" : "unavailable",
        presenceHint: available ? undefined : agentHint,
      }),
    );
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
