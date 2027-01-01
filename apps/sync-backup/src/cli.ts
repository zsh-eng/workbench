#!/usr/bin/env bun
import { parseArgs } from "node:util";
import { existsSync, realpathSync } from "node:fs";
import { writerLock } from "./lock";
import { hourly, schedule, watchSchedule } from "./schedule";
import { join, resolve } from "node:path";
import { Store, NAMESPACES, FILE_NAMESPACES } from "./store";
import {
  arcticTextReaction,
  commandReaction,
  spacedBuildReaction,
  type Reaction,
} from "./reactions";
import { watch } from "./watch";
import {
  defaultDirectory,
  getCredential,
  login,
  normalizeOrigin,
  authRequest,
  removeCredential,
} from "./auth";
import { buildSpaced } from "./spaced";
import { spacedApplyCommand } from "./spaced-command";
import { readFetch, identity, namespaces, pull, syncFiles } from "./sync";
import {
  completeness,
  snapshot,
  listSnapshots,
  verifySnapshot,
} from "./snapshot";
import {
  arctic,
  backfillPreviews,
  describe,
  describePreview,
  exitWhenWritten,
  fetchMissingText,
  stopOnSignal,
} from "./arctic";
const help = `Workbench — reading, Spaced, local backup and Arctic links

Usage: wb <command> [options]

  query [NAME]                  List or run local queries. Try reading.highlights
  command [NAME] [INPUT]        List commands, prepare images, cards or decks
  auth login [--no-browser]      Authorize this CLI in your browser
  auth status                   Check the saved credential and identity
  auth logout                   Revoke this CLI credential; retain local data
  namespace list                List locally known namespaces (offline)
  table list --namespace NAME   List local domain tables and counts
  tree                          Show namespaces, tables, counts and coverage
  sync                          Pull all namespaces and all catalogued files
                                (Arctic has records only)
  status                        Show cursors, coverage, last success and files
  schedule install              Install the hourly macOS job (also runs at login):
                                sync, then the text of new Arctic links
  schedule status               Show the launchd job and log paths
  schedule uninstall            Remove the schedule; retain local data
  watch                         Watch for sync pushes in realtime (WebSocket +
                                cursor fallback) and run derived reactions
  watch install                 Install the KeepAlive macOS watch LaunchAgent
  watch status                  Show the watch LaunchAgent and log paths
  watch uninstall               Remove the watch LaunchAgent; retain local data
  db path                       Print the SQLite path
  db schema [--table NAME]       Print physical SQLite schema
  spaced build                  Fold Spaced records into spaced.sqlite (offline):
                                cards, decks, card_decks, reviews, plus views
                                active_cards, card_stats and deck_summary
  spaced path                   Print the spaced.sqlite path
  spaced apply FILE             Sync Spaced, then preview a spaced-changes-v1
                                change set against your cards; --apply uploads
                                its local images, pushes it and writes an undo
                                file beside FILE
  snapshot create               Capture and verify dated records + files
  snapshot list                 List local snapshots
  snapshot verify ID            Verify SQLite and object checksums
  export --output DIRECTORY     Write a portable, verified snapshot
  arctic magazines              Discover the latest issues for saved publications
                                --apply syncs contents and up to --limit stories
  arctic magazines archive <asterisk|works>  Discover back issues [--apply] [--limit N]
  arctic magazines install      Refresh daily (also status and uninstall)
  arctic save [URL...]          Save links to Arctic, then fetch their text
                                (URLs from stdin when none are given)
  arctic text [URL...]          Fetch the text of links already in Arctic
  arctic text --missing         Find saved links with no text and fetch them,
                                newest first; a page that gives none waits
  arctic backfill-previews      Fill the image, description and icon of saved
                                links that have no preview; a dry run unless
                                --apply (one page a second, resumable)

Options:
  --namespace NAME  Repeat to select namespaces (sync/table/tree/watch)
  --table NAME      Repeat to select domain tables (sync); scans namespace
  --records-only    Skip file download; reported coverage remains explicit
  --origin URL      API origin (default https://api.zsheng.app)
  --data-dir PATH   Private local state, outside Git
  --json            Machine-readable output; progress remains on stderr
  --no-browser      Print login URL without opening it
  --no-text         arctic save: save the links without fetching text
  --unwall          arctic, watch: read the phone's paywalled sites through Unwall
  --missing         arctic text: every saved link that has no text
  --dry-run         backfill-previews: report what it would fill (default);
                    arctic text --missing: list what it would fetch
  --apply           backfill-previews: fill them; spaced apply: push the changes
  --limit N         backfill-previews, arctic text --missing: at most N links
                    this run (--missing: 25 when not given)
  --only NAME       watch: repeat to select built-in reactions (arctic-text,
                    spaced-build, or none)
  --on-change CMD   watch: repeat to run a shell command on each change batch
                    (receives { namespace, changes } JSON on stdin)
  --backfill        watch: start fresh reactions at cursor 0 instead of head
  --once            watch: run one sync + reaction pass and exit
  --no-ws           watch: disable WebSocket and use incremental polling only
  --poll-interval N watch: fallback poll interval in seconds (default 30)
  --model NAME      spaced apply: the model that wrote the change set, kept
                    in the local ledger (spaced-ledger.jsonl), never synced
  --effort LEVEL    spaced apply: that model's reasoning effort, likewise
  -h, --help        Show help
  --version         Print version

Query and command help: wb query, wb command. Use --json for scripts.
Sync is download-only. Table selections have independent cursors. Counts are
local, including tombstones. No remote restore or automatic pruning. The only
writes are arctic magazines --apply (issue contents and text), arctic save,
arctic text and arctic backfill-previews --apply: new
or restored links, their text, and previews where a link has none; and spaced
apply --apply: card content, suspension, deletion, decks, new cards and
their images. The spaced.add and spaced.deck commands use these same writes
with --apply. New cards require a marked AI / <topic> deck.
`;
const options = {
  search: { type: "string" },
  source: { type: "string" },
  deck: { type: "string" },
  namespace: { type: "string", multiple: true },
  table: { type: "string", multiple: true },
  origin: { type: "string" },
  "data-dir": { type: "string" },
  output: { type: "string" },
  json: { type: "boolean" },
  "records-only": { type: "boolean" },
  "no-browser": { type: "boolean" },
  "no-text": { type: "boolean" },
  unwall: { type: "boolean" },
  missing: { type: "boolean" },
  "dry-run": { type: "boolean" },
  apply: { type: "boolean" },
  limit: { type: "string" },
  only: { type: "string", multiple: true },
  "on-change": { type: "string", multiple: true },
  backfill: { type: "boolean" },
  once: { type: "boolean" },
  "no-ws": { type: "boolean" },
  "poll-interval": { type: "string" },
  model: { type: "string" },
  effort: { type: "string" },
  help: { type: "boolean", short: "h" },
  version: { type: "boolean" },
} as const;
function print(value: any, json: boolean) {
  if (typeof value === "string" && !json) console.log(value);
  else console.log(JSON.stringify(value, null, json ? undefined : 2));
}
function privateDestination(directory: string) {
  let ancestor = resolve(directory);
  while (!existsSync(ancestor)) ancestor = resolve(ancestor, "..");
  ancestor = realpathSync(ancestor);
  while (true) {
    if (existsSync(join(ancestor, ".git")))
      throw Error("Keep data and exports outside Git repositories");
    const parent = resolve(ancestor, "..");
    if (parent === ancestor) break;
    ancestor = parent;
  }
}
function table(rows: Record<string, unknown>[]) {
  if (!rows.length) return "No local data. Run wb sync.";
  const keys = Object.keys(rows[0]);
  const cells = rows.map((row) => keys.map((key) => String(row[key] ?? "—")));
  const widths = keys.map((key, i) =>
    Math.max(key.length, ...cells.map((row) => row[i].length)),
  );
  return [keys, ...cells]
    .map((row) => row.map((cell, i) => cell.padEnd(widths[i])).join("  "))
    .join("\n");
}
async function main() {
  const { values: v, positionals: p } = parseArgs({
    args: Bun.argv.slice(2),
    options,
    allowPositionals: true,
    strict: true,
  });
  if (v.version) {
    console.log("wb 0.1.0");
    return;
  }
  if (p[0] === "query" || p[0] === "command") {
    const [kind, name, input] = p;
    const { queries, query, readMirror } = await import("./queries");
    const { commands } = await import("./commands");
    const reading = kind === "query";
    const catalog = reading ? queries : commands;
    const flags = (key: string) =>
      reading ? ["search", "limit", ...(queries[key].filters ?? [])] : commands[key].flags;
    if (name && !Object.hasOwn(catalog, name))
      throw Error(`Unknown ${kind} "${name}". Run wb ${kind}.`);
    if (!name || v.help) {
      if (!name && !v.help && Object.keys(v).some((key) => key !== "json"))
        throw Error(`Choose a ${kind} name first.`);
      const entries = (name ? [name] : Object.keys(catalog)).map((key) => ({
        name: key,
        description: catalog[key].description,
        options: flags(key).map((flag) => "--" + flag),
      }));
      const hint = reading
        ? "Local mirror, newest first. Default limit 10. Sources: reader, arctic."
        : "Account changes require --apply.";
      const lines = entries.map((e) => {
        const usage = e.options.map((flag) =>
          flag === "--deck" && !reading ? "--deck NAME" : "[" + flag + "]",
        );
        return [`wb ${kind} ${e.name}`, e.description, ...usage].join(" ");
      });
      print(v.json ? entries : [...lines, "Use --json for scripts. " + hint].join("\n"), !!v.json);
      return;
    }
    const allowed = new Set(["json", "origin", "data-dir", ...flags(name)]);
    for (const flag of Object.keys(v))
      if (!allowed.has(flag)) throw Error(`--${flag} is not valid for ${name}`);
    if (p.length !== (reading ? 2 : 3) || input === "")
      throw Error(`Run wb ${kind} ${name} --help for usage.`);
    const origin = normalizeOrigin(v.origin ?? "https://api.zsheng.app");
    const directory = resolve(v["data-dir"] ?? defaultDirectory);
    if (reading) {
      const result = readMirror(directory, origin, (db) => query(db, queries[name], v));
      print(result, !!v.json);
    } else {
      if (v.apply) privateDestination(directory);
      await commands[name].run({ ...v, origin, directory, input, json: !!v.json });
    }
    return;
  }
  if (v.search !== undefined || v.source !== undefined || v.deck !== undefined)
    throw Error("Use --search, --source and --deck with wb query or wb command.");
  if (v.help || !p.length) {
    console.log(help);
    return;
  }
  const origin = normalizeOrigin(v.origin ?? "https://api.zsheng.app"),
    directory = resolve(v["data-dir"] ?? defaultDirectory),
    json = !!v.json;
  privateDestination(directory);
  if (v.output) privateDestination(resolve(v.output));
  const [command, sub, id] = p;
  const known =
    command === "schedule"
      ? ["install", "status", "uninstall"].includes(sub)
      : command === "watch"
        ? !sub || ["install", "status", "uninstall"].includes(sub)
        : command === "auth"
          ? ["login", "status", "logout"].includes(sub)
          : command === "namespace" || command === "table"
            ? sub === "list"
            : command === "db"
              ? ["path", "schema"].includes(sub)
              : command === "snapshot"
                ? ["create", "list", "verify"].includes(sub)
                : command === "arctic"
                  ? ["save", "text", "backfill-previews", "magazines"].includes(
                      sub,
                    )
                  : command === "spaced"
                    ? ["build", "path", "apply"].includes(sub)
                    : ["sync", "status", "tree", "export", "hourly"].includes(
                        command,
                      ) && !sub;
  if (!known) throw Error("Unknown command. Run wb --help.");
  if (v.namespace && !["sync", "table", "tree", "watch"].includes(command))
    throw Error(
      "--namespace is only valid for sync, table list, tree, and watch",
    );
  const watchCmd = command === "watch" && !sub;
  const watchInstall = command === "watch" && sub === "install";
  if (
    (v.only?.length ||
      v["on-change"]?.length ||
      v["no-ws"] ||
      v["poll-interval"] !== undefined) &&
    !watchCmd &&
    !watchInstall
  )
    throw Error(
      "--only, --on-change, --no-ws and --poll-interval are only valid for watch and watch install",
    );
  if ((v.backfill || v.once) && !watchCmd)
    throw Error("--backfill and --once are only valid for watch");
  if (
    v["poll-interval"] !== undefined &&
    !/^[1-9]\d*$/.test(v["poll-interval"])
  )
    throw Error("--poll-interval takes a whole number of seconds, 1 or more");
  const BUILTIN_REACTIONS = ["arctic-text", "spaced-build", "none"];
  if (v.only?.some((name) => !BUILTIN_REACTIONS.includes(name)))
    throw Error(`Supported --only reactions: ${BUILTIN_REACTIONS.join(", ")}`);
  if (
    v.table &&
    !(command === "sync" || (command === "db" && sub === "schema"))
  )
    throw Error("--table is only valid for sync and db schema");
  if (v.output && command !== "export")
    throw Error("--output is only valid for export");
  if (v["records-only"] && command !== "sync")
    throw Error("--records-only is only valid for sync");
  if (v["no-browser"] && !(command === "auth" && sub === "login"))
    throw Error("--no-browser is only valid for auth login");
  if (v["no-text"] && !(command === "arctic" && sub === "save"))
    throw Error("--no-text is only valid for arctic save");
  const magazines = command === "arctic" && sub === "magazines";
  const backfill = command === "arctic" && sub === "backfill-previews";
  if (
    v.unwall &&
    !watchCmd &&
    !watchInstall &&
    (command !== "arctic" || backfill || v["no-text"])
  )
    throw Error(
      "--unwall is only valid for arctic save, arctic text, watch, and watch install",
    );
  const missing = command === "arctic" && sub === "text" && !!v.missing;
  if (v.missing && !missing)
    throw Error("--missing is only valid for arctic text");
  if (missing && p.length > 2)
    throw Error("--missing takes no links: it finds them");
  const spacedApply = command === "spaced" && sub === "apply";
  if (spacedApply && !id) throw Error("spaced apply needs a change set FILE");
  if ((v.model !== undefined || v.effort !== undefined) && !spacedApply)
    throw Error("--model and --effort are only valid for spaced apply");
  if (v.apply && !backfill && !magazines && !spacedApply)
    throw Error(
      "--apply is only valid for arctic magazines, arctic backfill-previews and spaced apply",
    );
  if (
    (v["dry-run"] || v.limit !== undefined) &&
    !backfill &&
    !magazines &&
    !missing
  )
    throw Error(
      "--dry-run and --limit are only valid for arctic magazines, arctic backfill-previews and arctic text --missing",
    );
  if (v.apply && v["dry-run"])
    throw Error("Choose --apply or --dry-run, not both");
  if (v.limit !== undefined && !/^[1-9]\d*$/.test(v.limit))
    throw Error("--limit takes a whole number of links, 1 or more");
  if (backfill && p.length > 2) throw Error("Unexpected positional argument");
  if (
    command !== "arctic" &&
    p.length >
      ((command === "snapshot" && sub === "verify") || spacedApply
        ? 3
        : sub
          ? 2
          : 1)
  )
    throw Error("Unexpected positional argument");
  if (v.table?.length && command === "sync" && v.namespace?.length !== 1)
    throw Error("--table requires exactly one --namespace");
  if (v.namespace?.some((n) => !NAMESPACES.includes(n)))
    throw Error(`Supported namespaces: ${NAMESPACES.join(", ")}`);
  if (magazines) {
    if (v.unwall)
      throw Error("Magazines already use Unwall for supported paid sites");
    let archive: "asterisk" | "works" | undefined;
    if (id === "archive") {
      if (p.length !== 4 || (p[3] !== "asterisk" && p[3] !== "works"))
        throw Error("Expected magazines archive asterisk or magazines archive works");
      archive = p[3];
    } else if (id) {
      if (
        !["install", "uninstall", "status"].includes(id) ||
        p.length > 3 ||
        v.apply ||
        v.limit ||
        v["dry-run"]
      )
        throw Error("Expected magazines install, uninstall or status");
      print(schedule(id, origin, directory, true), json);
      return;
    }
    const token = getCredential(origin, directory);
    if (!token) throw Error("Not signed in. Run wb auth login.");
    const { refreshMagazines } = await import("./magazines");
    const result = await refreshMagazines({
      token,
      origin,
      apply: !!v.apply,
      archive,
      limit: Number(v.limit ?? 12),
    });
    print(result, json);
    if (result.errors.length) process.exitCode = 1;
    return;
  }
  if (command === "schedule") {
    print(schedule(sub, origin, directory), json);
    return;
  }
  if (command === "watch" && sub) {
    const extra: string[] = [];
    if (sub === "install") {
      if (v.unwall) extra.push("--unwall");
      if (v["no-ws"]) extra.push("--no-ws");
      if (v["poll-interval"]) extra.push("--poll-interval", v["poll-interval"]);
      for (const ns of v.namespace ?? []) extra.push("--namespace", ns);
      for (const name of v.only ?? []) extra.push("--only", name);
      for (const cmd of v["on-change"] ?? []) extra.push("--on-change", cmd);
    }
    print(watchSchedule(sub, origin, directory, extra), json);
    return;
  }
  if (command === "watch") {
    const token = getCredential(origin, directory);
    if (!token) throw Error("Not signed in. Run wb auth login.");
    const selectedBuiltins = v.only?.length
      ? new Set(v.only)
      : new Set(["arctic-text", "spaced-build"]);
    const reactions: Reaction[] = [];
    if (!selectedBuiltins.has("none")) {
      if (selectedBuiltins.has("arctic-text")) {
        reactions.push(arcticTextReaction({ unwall: !!v.unwall }));
      }
      if (selectedBuiltins.has("spaced-build")) {
        reactions.push(spacedBuildReaction());
      }
    }
    (v["on-change"] ?? []).forEach((cmd, index) => {
      reactions.push(
        commandReaction({
          name: index === 0 ? "command" : `command-${index + 1}`,
          command: cmd,
          namespaces: v.namespace,
        }),
      );
    });
    const stop = stopOnSignal();
    const summary = await watch({
      origin,
      token,
      directory,
      reactions,
      namespaces: v.namespace,
      backfill: !!v.backfill,
      once: !!v.once,
      noWs: !!v["no-ws"],
      pollIntervalMs: v["poll-interval"]
        ? Number(v["poll-interval"]) * 1000
        : undefined,
      signal: stop.signal,
      onEvent: (event) => {
        if (json) console.log(JSON.stringify(event));
        else {
          const { at, event: kind, ...rest } = event;
          const detail = Object.entries(rest)
            .map(([k, val]) => `${k}=${typeof val === "string" ? val : JSON.stringify(val)}`)
            .join(" ");
          console.error(`[${at}] ${kind}${detail ? " " + detail : ""}`);
        }
      },
    });
    if (v.once && json) console.log(JSON.stringify({ event: "done", ...summary }));
    return stop.finish();
  }
  if (command === "hourly") {
    process.exitCode = await hourly(
      [process.execPath, import.meta.path],
      origin,
      directory,
    );
    return;
  }
  if (command === "auth") {
    if (sub === "login") {
      await login(origin, directory, !!v["no-browser"]);
      print({ loggedIn: true, origin }, json);
      return;
    }
    const token = getCredential(origin, directory);
    if (!token) {
      if (sub === "status") throw Error("Not signed in. Run wb auth login.");
      print({ loggedOut: true }, json);
      return;
    }
    if (sub === "logout") {
      const r = await authRequest(origin, "/api/cli/revoke", {}, token);
      if (!r.response.ok)
        throw Error("Revocation failed; local credential retained");
      removeCredential(origin, directory);
      print({ loggedOut: true }, json);
      return;
    }
    print(await identity(readFetch(origin, token), origin), json);
    return;
  }
  if (backfill) {
    const token = getCredential(origin, directory);
    if (!token) throw Error("Not signed in. Run wb auth login.");
    console.error(
      `Reading your Arctic library at ${origin}…${v.apply ? "" : " (dry run: nothing is written; --apply fills)"}`,
    );
    const run = await backfillPreviews({
      origin,
      token,
      directory,
      apply: !!v.apply,
      limit: v.limit === undefined ? undefined : Number(v.limit),
      onResult: json
        ? undefined
        : (result) => console.log(describePreview(result)),
    });
    if (json) print(run, json);
    else {
      const count = (status: string) =>
        run.results.filter((result) => result.status === status).length;
      console.error(
        `${run.candidates} saved links without a preview; read ${run.results.length}: ` +
          `${count(v.apply ? "filled" : "would fill")} ${v.apply ? "filled" : "to fill"}, ` +
          `${count("nothing to fill")} with nothing to fill, ${count("unreadable")} unreadable` +
          `${count("refused") ? `, ${count("refused")} refused by the server` : ""}.`,
      );
    }
    // A page without a preview is not a failure; a refused write is.
    if (run.results.some((result) => result.status === "refused"))
      process.exitCode = 1;
    return;
  }
  if (missing) {
    const token = getCredential(origin, directory);
    if (!token) throw Error("Not signed in. Run wb auth login.");
    console.error(
      `Reading your Arctic library at ${origin}…${v["dry-run"] ? " (dry run: nothing is read or written)" : ""}`,
    );
    const stop = stopOnSignal();
    const run = await fetchMissingText({
      origin,
      token,
      directory,
      signal: stop.signal,
      unwall: !!v.unwall,
      dryRun: !!v["dry-run"],
      limit: v.limit === undefined ? undefined : Number(v.limit),
      onResult: json ? undefined : (result) => console.log(describe(result)),
    });
    if (json) print(run, json);
    else if (v["dry-run"]) for (const link of run.links) console.log(link);
    const notTried = run.results.filter(
      (result) => result.status === "not tried",
    ).length;
    const read = run.results.length - notTried;
    const uploaded = run.results.filter(
      (result) => result.text === "uploaded",
    ).length;
    console.error(
      `${run.missing} saved links without text; ${run.waiting} waiting to try again. ` +
        (v["dry-run"]
          ? `Would fetch ${run.links.length}.`
          : `Read ${read}: ${uploaded} uploaded, ${read - uploaded} without text` +
            (notTried ? `; ${notTried} not tried: the run stopped.` : ".")),
    );
    // A page without text is expected, and waits for its next try.
    return stop.finish();
  }
  if (command === "arctic") {
    const token = getCredential(origin, directory);
    if (!token) throw Error("Not signed in. Run wb auth login.");
    let inputs = p.slice(2);
    if (!inputs.length || inputs.includes("-")) {
      if (process.stdin.isTTY)
        throw Error("Give links as arguments, or pipe them on stdin");
      inputs = [
        ...inputs.filter((input) => input !== "-"),
        ...(await Bun.stdin.text()).split(/\s+/).filter(Boolean),
      ];
    }
    if (!inputs.length) throw Error("No links given");
    console.error(`Reading your Arctic library at ${origin}…`);
    const stop = stopOnSignal();
    const results = await arctic({
      command: sub as "save" | "text",
      origin,
      token,
      signal: stop.signal,
      inputs,
      text: !v["no-text"],
      unwall: !!v.unwall,
      onResult: json ? undefined : (result) => console.log(describe(result)),
    });
    if (json) print(results, json);
    if (results.some((result) => result.error)) process.exitCode = 1;
    return stop.finish();
  }
  if (command === "spaced" && sub === "path") {
    print(join(directory, "spaced.sqlite"), json);
    return;
  }
  if (command === "db" && sub === "path") {
    print(join(directory, "mirror.sqlite"), json);
    return;
  }
  if (command === "snapshot" && sub === "list") {
    print(listSnapshots(directory), json);
    return;
  }
  if (command === "snapshot" && sub === "verify") {
    if (!id || !/^[A-Za-z0-9T.:-]+$/.test(id))
      throw Error("Provide a snapshot ID from snapshot list");
    print(verifySnapshot(join(directory, "snapshots", id)), json);
    return;
  }
  const unlock = writerLock(directory);
  let store: Store | undefined;
  try {
    store = new Store(directory);
    if (command === "sync") {
      const token = getCredential(origin, directory);
      if (!token) throw Error("Not signed in. Run wb auth login.");
      const startedAt = new Date().toISOString();
      const start = performance.now(),
        send = readFetch(origin, token),
        me = await identity(send, origin);
      store.bindIdentity(origin, me.userId);
      const available = await namespaces(send, origin),
        selected = v.namespace ?? available;
      const results: any[] = [];
      for (const ns of [...new Set(selected)]) {
        if (!available.includes(ns))
          throw Error(`Namespace unavailable: ${ns}`);
        console.error(
          `Syncing ${ns}${v.table?.length ? " tables " + v.table.join(", ") : ""}…`,
        );
        const records = await pull(store, origin, token, ns, v.table ?? []);
        const files =
          v["records-only"] || !FILE_NAMESPACES.includes(ns)
            ? null
            : await syncFiles(store, origin, token, ns);
        results.push({ records, files });
      }
      const result = {
        startedAt,
        finishedAt: new Date().toISOString(),
        results,
        totalMs: Math.round((performance.now() - start) * 100) / 100,
        coverage: completeness(store),
      };
      store.db
        .query("INSERT INTO runs(started_at,result) VALUES(?,?)")
        .run(startedAt, JSON.stringify(result));
      print(
        json
          ? result
          : results
              .map(
                (r) =>
                  `${r.records.namespace}: ${r.records.saved} records received in ${(r.records.recordsMs / 1000).toFixed(2)}s (SQLite ${(r.records.sqliteMs / 1000).toFixed(3)}s)${r.files ? `; ${r.files.downloaded}/${r.files.catalogued} files downloaded in ${(r.files.filesMs / 1000).toFixed(2)}s` : "; files skipped"}`,
              )
              .join("\n") +
              `\nTotal ${(result.totalMs / 1000).toFixed(2)}s. Known missing files: ${result.coverage.missingFiles.length}.` +
              results
                .flatMap((r) => r.files?.errors ?? [])
                .map((e) => `\nError: ${e}`)
                .join(""),
        json,
      );
      if (results.some((r) => r.files?.errors.length)) process.exitCode = 1;
      return;
    }
    const summary: any = store.summary();
    if (command === "status") {
      const coverage = completeness(store);
      print(
        json
          ? { ...summary, coverage }
          : table(summary.cursors) +
              "\n\n" +
              table(summary.files) +
              `\n\nKnown missing files: ${coverage.missingFiles.length}. API coverage: ${coverage.complete ? "complete" : "partial"}.`,
        json,
      );
      return;
    }
    if (command === "namespace") {
      const rows = NAMESPACES.map((namespace) => ({
        namespace,
        records: summary.tables
          .filter((t: any) => t.namespace === namespace)
          .reduce((n: number, t: any) => n + t.records, 0),
        coverage: summary.cursors.some(
          (c: any) =>
            c.namespace === namespace && c.selection === "*" && c.complete,
        )
          ? "full namespace"
          : "partial / not synced",
        last_success:
          summary.cursors.find(
            (c: any) => c.namespace === namespace && c.selection === "*",
          )?.last_success ?? "never",
      }));
      print(json ? rows : table(rows), json);
      return;
    }
    if (command === "table") {
      const rows = summary.tables.filter(
        (t: any) => !v.namespace || v.namespace.includes(t.namespace),
      );
      print(json ? rows : table(rows), json);
      return;
    }
    if (command === "tree") {
      if (json) {
        print(summary, json);
        return;
      }
      for (const ns of v.namespace ?? NAMESPACES) {
        const cursor = summary.cursors.find(
          (c: any) => c.namespace === ns && c.selection === "*",
        );
        console.log(
          `${ns} · ${cursor?.complete ? "full namespace" : "partial / not synced"} · last success ${cursor?.last_success ?? "never"}`,
        );
        const tables = summary.tables.filter((t: any) => t.namespace === ns);
        tables.forEach((t: any, i: number) =>
          console.log(
            `${i === tables.length - 1 ? "└──" : "├──"} ${t.table_name ?? "(opaque key)"}  ${t.records} records (${t.tombstones} tombstones)`,
          ),
        );
      }
      return;
    }
    if (spacedApply) {
      const token = getCredential(origin, directory);
      if (!token) throw Error("Not signed in. Run wb auth login.");
      await spacedApplyCommand({ store, origin, token, directory, file: resolve(id), apply: !!v.apply, json, model: v.model, effort: v.effort });
      return;
    }
    if (command === "spaced") {
      const result = buildSpaced(store.db, join(directory, "spaced.sqlite"));
      print(
        json
          ? result
          : `${result.path}\n${result.cards} cards (${result.active} active) in ${result.decks} decks; ${result.reviews} reviews.`,
        json,
      );
      return;
    }
    if (command === "db") {
      const rows = store.db
        .query<{ name: string; sql: string }, []>(
          "SELECT name,sql FROM sqlite_schema WHERE sql IS NOT NULL ORDER BY type,name",
        )
        .all()
        .filter((r) => !v.table || v.table.includes(r.name));
      print(json ? rows : rows.map((r) => r.sql + ";").join("\n\n"), json);
      return;
    }
    if (command === "snapshot" || command === "export") {
      if (command === "export" && !v.output)
        throw Error("export requires --output DIRECTORY");
      const result = snapshot(
        store,
        command === "export" ? resolve(v.output!) : undefined,
      );
      print(
        json
          ? result
          : `Verified snapshot: ${result.path}\n${result.files.length} files. API coverage: ${result.coverage.complete ? "complete" : "partial"}.`,
        json,
      );
      return;
    }
  } finally {
    store?.close();
    unlock();
  }
}
main().catch((error) => {
  console.error(
    `wb: ${error instanceof Error ? error.message : String(error)}`,
  );
  // A failed Arctic run may leave a browser behind; it must not hold wb.
  return exitWhenWritten(Number(process.exitCode) || 1);
});
