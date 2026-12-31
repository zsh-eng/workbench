import { timingSafeEqual } from "node:crypto";
import { readFileSync, realpathSync } from "node:fs";
import { parseArgs } from "node:util";
import { Fault, JournalDB, maxObject, privatePath, outsideProject } from "./journal-db";

export interface JournalOptions {
  home: string;
  tokenFile: string;
  allowedOrigins: string[];
  port?: number;
}
const route = "/api/journal";
const binary = /^\/api\/journal\/objects\/([a-f0-9]{64})$/;
const allowed = ["authorization", "content-type", "x-damai", "x-damai-hub", "x-damai-history"];
const denied = () => new Fault(403, "Access denied.");

function pairing(options: JournalOptions) {
  const origins = new Set(options.allowedOrigins);
  if (!origins.size || !options.tokenFile)
    throw new Fault(400, "Provide --allow-origin and --token-file.");
  for (const value of origins) {
    if (value.includes("*") || !URL.canParse(value)) throw new Fault(400, "Invalid origin.");
    const url = new URL(value);
    const loopback =
      url.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    if (url.origin !== value || (url.protocol !== "https:" && !loopback))
      throw new Fault(400, "Allow only exact HTTPS or loopback origins.");
  }
  const file = options.tokenFile;
  outsideProject(file);
  outsideProject(realpathSync(file));
  if (privatePath(file).size > 512)
    throw new Fault(400, "Choose a separate private token file outside the app.");
  const token = readFileSync(file, "utf8").trim();
  if (!/^[A-Za-z0-9_-]{32,256}$/.test(token)) throw new Fault(400, "Invalid journal pairing key.");
  const expected = Bun.SHA256.hash("Bearer " + token);
  return { origins, valid: (header: string) => timingSafeEqual(Bun.SHA256.hash(header), expected) };
}

function cursor(query: URLSearchParams) {
  const number = (key: string) => {
    const value = query.get(key);
    if (value === null) return;
    if (
      !/^\d+$/.test(value) ||
      !Number.isSafeInteger(Number(value)) ||
      query.getAll(key).length !== 1
    )
      throw new Fault(400, "Invalid cursor.");
    return Number(value);
  };
  const after = number("after"),
    before = number("before"),
    limit = number("limit") ?? 64;
  if (
    limit < 1 ||
    limit > 128 ||
    (after !== undefined && before !== undefined) ||
    [...query.keys()].some((key) => !["before", "after", "limit"].includes(key))
  )
    throw new Fault(400, "Invalid journal page.");
  return { after, before, limit };
}

async function batch(req: Request) {
  if (req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json")
    throw new Fault(415, "Expected JSON.");
  const max = 4 * 1024 * 1024;
  if (Number(req.headers.get("content-length")) > max) throw new Fault(413, "Batch exceeds 4 MiB.");
  // Chunked POSTs do not carry Content-Length. Stop at the metadata
  // limit before buffering a whole object-sized request.
  if (!req.body) throw new Fault(400, "Missing batch.");
  const reader = req.body.getReader(),
    chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new Fault(413, "Batch exceeds 4 MiB.");
    }
    chunks.push(value);
  }
  const data = Buffer.concat(chunks, size);
  try {
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data));
    if (
      parsed &&
      typeof parsed === "object" &&
      "events" in parsed &&
      Object.keys(parsed).length === 1
    )
      return parsed.events;
  } catch {
    // Never echo submitted content in errors.
  }
  throw new Fault(400, "Expected a UTF-8 journal event batch.");
}

export function serveJournal(options: JournalOptions) {
  const port = options.port ?? 4278;
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Fault(400, "Invalid port.");
  const pair = pairing(options);
  const db = new JournalDB(options.home);
  try {
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port,
      reusePort: false,
      development: false,
      maxRequestBodySize: maxObject,
      idleTimeout: 60,
      async fetch(req, server) {
        const headers = new Headers({
          "Cache-Control": "no-store",
          Vary: "Origin",
          "X-Content-Type-Options": "nosniff",
          "Referrer-Policy": "no-referrer",
          "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
        });
        const reply = (value: unknown, status = 200) => Response.json(value, { status, headers });
        try {
          const host = req.headers.get("host"),
            origin = req.headers.get("origin");
          if (
            (host !== "127.0.0.1:" + server.port && host !== "localhost:" + server.port) ||
            !origin ||
            !pair.origins.has(origin)
          )
            throw denied();
          headers.set("Access-Control-Allow-Origin", origin);
          const { pathname, search, searchParams } = new URL(req.url);
          const discovery = pathname === route,
            changes = pathname === route + "/changes";
          const events = pathname === route + "/events",
            digest = binary.exec(pathname)?.[1];
          const methods =
            discovery || changes
              ? ["GET"]
              : events
                ? ["POST"]
                : digest
                  ? ["PUT", "GET", "HEAD"]
                  : [];
          if (req.method === "OPTIONS") {
            const requested = (req.headers.get("access-control-request-headers") ?? "")
              .toLowerCase()
              .split(",")
              .map((s) => s.trim());
            if (
              !methods.includes(req.headers.get("access-control-request-method") ?? "") ||
              !requested.includes("authorization") ||
              !requested.includes("x-damai") ||
              (!discovery && !requested.includes("x-damai-hub")) ||
              requested.some((key) => !allowed.includes(key))
            )
              throw denied();
            headers.set("Access-Control-Allow-Headers", allowed.join(", "));
            headers.set("Access-Control-Allow-Methods", methods.join(", "));
            return new Response(null, { status: 204, headers });
          }
          if (
            req.headers.get("x-damai") !== "1" ||
            !pair.valid(req.headers.get("authorization") ?? "")
          )
            throw denied();
          if (!methods.includes(req.method) || (!changes && search))
            throw new Fault(404, "Unknown route.");
          // A v2 client must stop at discovery before reading a reply.
          if (discovery) return reply({ id: db.id, version: 3 });
          if (req.headers.get("x-damai-hub") !== db.id)
            throw new Fault(409, "Journal identity changed.");
          const history = req.headers.get("X-Damai-History");
          if (changes) {
            const { after, before, limit } = cursor(searchParams);
            return reply(db.changes(after, before, limit, history));
          }
          db.checkHistory(history);
          if (events) return reply({ ok: true, history: db.append(await batch(req), history) });
          if (digest && req.method !== "PUT") {
            headers.set("Content-Type", "application/octet-stream");
            if (req.method === "HEAD") {
              headers.set("Content-Length", String(db.verifiedSize(digest)));
              return new Response(null, { headers });
            }
            return new Response(db.object(digest), { headers });
          } else if (digest) {
            const bytes = new Uint8Array(await req.arrayBuffer());
            db.checkHistory(history);
            db.put(digest, bytes);
          }
          return reply({ ok: true });
        } catch (error) {
          const fault = error instanceof Fault ? error : new Fault(500, "Journal request failed.");
          return reply({ error: fault.message }, fault.status);
        }
      },
    });
    return {
      url: "http://127.0.0.1:" + server.port,
      id: db.id,
      async stop() {
        await server.stop(true);
        db.close();
      },
    };
  } catch (error) {
    db.close();
    throw error;
  }
}

if (import.meta.main) {
  try {
    const { values } = parseArgs({
      args: process.argv.slice(2),
      options: {
        home: { type: "string" },
        port: { type: "string" },
        "token-file": { type: "string" },
        "allow-origin": { type: "string", multiple: true },
      },
    });
    if (
      !values.home ||
      !values["token-file"] ||
      !values["allow-origin"] ||
      (values.port !== undefined && !/^\d+$/.test(values.port))
    )
      throw new Fault(
        400,
        "Usage: journal-hub.ts --home DIR --token-file FILE --allow-origin ORIGIN [--port PORT]",
      );
    const hub = serveJournal({
      home: values.home,
      tokenFile: values["token-file"],
      allowedOrigins: values["allow-origin"],
      port: Number(values.port ?? 4278),
    });
    console.log(JSON.stringify({ url: hub.url }));
    const stop = () => void hub.stop();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  } catch (error) {
    console.error(error instanceof Fault ? error.message : "Could not start the journal hub.");
    process.exitCode = 1;
  }
}
