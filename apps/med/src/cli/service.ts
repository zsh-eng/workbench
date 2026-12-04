import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { mkdir, open, readdir, readFile, writeFile, unlink, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { connect, type Socket } from "node:net";
import { join, resolve } from "node:path";
import type { Duplex } from "node:stream";
import { parseArgs } from "node:util";
import { setTimeout as delay } from "node:timers/promises";
import {
  clientPort,
  defaultStateDirectory,
  getPersistentToken,
  getStateDirectory,
  livePorts,
  publishConnection,
  readConnection,
  servicePort,
  type RunningConnection,
} from "../host/runtime/connection";
import { instanceOptions, medCommand } from "../host/runtime/med-command";
import { selfCommand } from "../host/service/self";
import type { RunningHost } from "../host/server";
import type { ServiceManager } from "../host/service/manager";
import { NotFoundError, UsageError } from "./exit-status";

const exec = promisify(execFile);

const OPTIONS = "Options: --port <port> (or MED_PORT), --state-dir <path> (or MED_STATE_DIR)";

/** The help of each server command: med <command> --help. */
export const serviceHelp: Readonly<Record<string, string>> = {
  web: `Usage: med web [--no-open]

Starts Med's server in the background, if it does not run, and opens Med in
the browser. The server keeps running when you close the terminal or the
browser. --no-open opens no browser and prints the address with its sign-in
token.

Med's own state folder, ~/.local/state/med, uses port 6330. A server of
another state folder takes a free port and prints it; --port chooses one.
${OPTIONS}`,
  add: `Usage: med add <path> [--type repo|vault] [--wait]

Registers a repository or a vault, and starts the server if it does not run.
A folder with an .obsidian folder is a vault, and any other is a repository;
--type chooses. Med then watches the folder. --wait waits until the first
index of a vault is ready.
${OPTIONS}`,
  list: `Usage: med list [--json]

Prints the registered sources: each one's ID, name, and folder, and a vault's
index. --json prints them as JSON.
${OPTIONS}`,
  remove: `Usage: med remove <source-id|path|name>

Stops watching a source and removes its registration. The folder and its
cache stay.
${OPTIONS}`,
  index: `Usage: med index [<source>] [--wait]

Indexes a vault again now; without <source>, every vault. Med watches its
vaults, so you need this only after changes that it did not see. --wait waits
until the index is ready.
${OPTIONS}`,
  status: `Usage: med status [--json]

Prints whether the server runs, where, and its sources. It also says when the
installed agent skill is out of date. --json prints the server's state as
JSON, or {"running":false}.
${OPTIONS}`,
  stop: `Usage: med stop

Stops the server. Registrations, saved reviews, and indexes stay, and the next
med web watches the same sources. The agents that Med started keep working:
med agents stop --all stops them.
${OPTIONS}`,
  restart: `Usage: med restart [--open] [--json]

Restarts the background server using the current build on disk (or starts it if
it is not running). The agents that Med started keep working. --open also opens
Med in the browser.
${OPTIONS}`,
  serve: `Usage: med serve

Runs Med's server in the foreground, for a service manager of your own.
med web starts the same server in the background.
${OPTIONS}

Older foreground modes open Med without the background server:
  med [<folder>...]         Review the changes of these repositories
  med --registered          Review the changes of every registered repository
  med --patch <file|->      Review a patch; - reads it from standard input
  med --files <old> <new>   Compare two files
  med --editor              Browse and edit files, without a repository
  med --setup-search        Build the pinned Zoekt search tools once (needs Go)
They take --port, --state-dir, and --no-open. Another state folder than
~/.local/state/med takes a free port.
med sources and med vault change registrations without a server:
med sources --help.`,
};

/** A source as the server's status lists it. */
interface ListedSource {
  id: string;
  kind: "repo" | "vault";
  name: string;
  path: string;
  index?: { state: string; error?: string; result?: { files?: number } };
  watching?: boolean;
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** A vault's index, in words: "ready, 6,707 files", "indexing", or the error. */
function indexText(index: ListedSource["index"]) {
  if (!index) return "not indexed yet";
  if (index.state === "error") return `index failed: ${index.error ?? "no reason given"}`;
  const files = index.result?.files;
  return index.state === "ready" && files !== undefined
    ? `ready, ${files.toLocaleString("en")} ${files === 1 ? "file" : "files"}`
    : index.state;
}

/** med status: where the server runs, and its sources. */
function statusText(
  connection: RunningConnection,
  status: { pid?: number; sources?: ListedSource[] },
  stateDir: string,
) {
  const sources = status.sources ?? [];
  const repos = sources.filter((source) => source.kind === "repo").length;
  const vaults = sources.filter((source) => source.kind === "vault");
  return [
    `Med is running at ${connection.origin}${status.pid ? ` (process ${status.pid})` : ""}.`,
    ...(resolve(stateDir) === defaultStateDirectory() ? [] : [`State folder: ${stateDir}`]),
    `Sources: ${count(repos, "repository", "repositories")} and ${count(vaults.length, "vault", "vaults")}.`,
    ...vaults.map(
      (vault) =>
        `  ${vault.name}: ${indexText(vault.index)}${vault.watching === false ? "; not watched, so Med checks it every 60 s" : ""}`,
    ),
  ].join("\n");
}

/** med list: one line per source, with the ID that remove and index take. */
function sourcesText(sources: ListedSource[], instance: { port: number; stateDir: string }) {
  if (!sources.length)
    return `No sources are registered. Register one: ${medCommand(instance, "add", "<path>")}`;
  const width = (pick: (source: ListedSource) => string) =>
    Math.max(...sources.map((source) => pick(source).length));
  const id = width((source) => source.id);
  const name = width((source) => source.name);
  return sources
    .map((source) =>
      [
        source.id.padEnd(id),
        source.name.padEnd(name),
        source.path,
        ...(source.kind === "vault" ? [`(${indexText(source.index)})`] : []),
      ].join("  "),
    )
    .join("\n");
}

const MAX_LOCAL_RESPONSE_BYTES = 8 * 1024 * 1024;

function decodeChunked(raw: Buffer): { body: Buffer; complete: boolean } {
  const parts: Buffer[] = [];
  let offset = 0;
  while (offset < raw.length) {
    const lineEnd = raw.indexOf("\r\n", offset);
    if (lineEnd === -1) return { body: Buffer.concat(parts), complete: false };
    const sizeText = raw.subarray(offset, lineEnd).toString("ascii").split(";")[0]!.trim();
    const size = Number.parseInt(sizeText, 16);
    if (!Number.isFinite(size) || size < 0) return { body: Buffer.concat(parts), complete: false };
    offset = lineEnd + 2;
    if (size === 0)
      return { body: Buffer.concat(parts), complete: raw.indexOf("\r\n\r\n", lineEnd) !== -1 };
    if (offset + size + 2 > raw.length) return { body: Buffer.concat(parts), complete: false };
    parts.push(raw.subarray(offset, offset + size));
    offset += size + 2;
  }
  return { body: Buffer.concat(parts), complete: false };
}

function tryParseHttpResponse(
  raw: Buffer,
  eof: boolean,
): { ok: boolean; status: number; data: any } | Error | null {
  const sep = raw.indexOf("\r\n\r\n");
  if (sep === -1) return eof ? new Error("Malformed HTTP response from local server.") : null;
  const headerText = raw.subarray(0, sep).toString("latin1");
  const statusMatch = /^HTTP\/\d\.\d\s+(\d{3})\b/.exec(headerText);
  if (!statusMatch) return new Error("Malformed HTTP status line from local server.");
  const status = Number(statusMatch[1]);
  let bodyBytes: Buffer = raw.subarray(sep + 4);
  const lengthMatch = /^content-length:\s*(\d+)/im.exec(headerText);
  if (lengthMatch) {
    const expected = Number(lengthMatch[1]);
    if (bodyBytes.length < expected)
      return eof ? new Error("Truncated HTTP response from local server.") : null;
    bodyBytes = bodyBytes.subarray(0, expected);
  } else if (/^transfer-encoding:\s*[^\r\n]*chunked/im.test(headerText)) {
    const decoded = decodeChunked(bodyBytes);
    if (!decoded.complete)
      return eof ? new Error("Truncated chunked response from local server.") : null;
    bodyBytes = decoded.body;
  } else if (!eof) {
    return null;
  }
  const ok = status >= 200 && status < 300;
  try {
    const data = JSON.parse(bodyBytes.toString("utf8"));
    return { ok, status, data };
  } catch (error) {
    if (!ok) return { ok, status, data: undefined };
    return error instanceof Error ? error : new Error("Invalid JSON response.");
  }
}

/** Lean HTTP/1.1 POST to the local Med daemon over node:net, avoiding undici/node:http cold-start. */
function localPost(
  origin: string,
  pathname: string,
  token: string,
  body: string,
  timeoutMs: number,
): Promise<{ ok: boolean; status: number; data: any }> {
  const url = new URL(origin);
  const port = Number(url.port);
  const host = url.hostname;
  const payload = Buffer.from(body, "utf8");
  const requestHead =
    `POST ${pathname} HTTP/1.1\r\n` +
    `Host: ${host}:${port}\r\n` +
    `Authorization: Bearer ${token}\r\n` +
    `Content-Type: application/json\r\n` +
    `Content-Length: ${payload.length}\r\n` +
    `Connection: close\r\n\r\n`;
  return new Promise((resolvePromise, reject) => {
    const socket = connect({ host, port });
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let headerEnd = -1;
    let expectedTotal = -1;
    let settled = false;
    const done = (error?: Error, result?: { ok: boolean; status: number; data: any }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      socket.destroy();
      if (error) reject(error);
      else resolvePromise(result!);
    };
    const inspect = (eof: boolean) => {
      if (settled) return;
      if (!eof && expectedTotal > 0 && totalBytes < expectedTotal) return;
      const raw = chunks.length === 1 ? chunks[0]! : Buffer.concat(chunks, totalBytes);
      if (headerEnd === -1) {
        headerEnd = raw.indexOf("\r\n\r\n");
        if (headerEnd !== -1) {
          const lengthMatch = /^content-length:\s*(\d+)/im.exec(
            raw.subarray(0, headerEnd).toString("latin1"),
          );
          if (lengthMatch) expectedTotal = headerEnd + 4 + Number(lengthMatch[1]);
        }
      }
      if (!eof && expectedTotal > 0 && totalBytes < expectedTotal) return;
      const parsed = tryParseHttpResponse(raw, eof);
      if (parsed === null) return;
      if (parsed instanceof Error) done(parsed);
      else done(undefined, parsed);
    };
    const timer = setTimeout(() => done(new Error("Request timed out.")), timeoutMs);
    timer.unref();
    socket.once("error", (error) => done(error));
    socket.once("connect", () => {
      socket.write(requestHead);
      if (payload.length) socket.write(payload);
    });
    socket.on("data", (chunk: Buffer) => {
      totalBytes += chunk.byteLength;
      if (totalBytes > MAX_LOCAL_RESPONSE_BYTES) {
        done(new Error("Response from local server exceeded size limit."));
        return;
      }
      chunks.push(chunk);
      inspect(false);
    });
    socket.once("end", () => inspect(true));
    socket.once("close", () => done(new Error("Connection closed before response completed.")));
  });
}

async function rpc(connection: RunningConnection, action: string, body: object = {}) {
  const response = await localPost(
    connection.origin,
    `/api/service/${action}`,
    connection.token,
    JSON.stringify(body),
    10_000,
  );
  if (!response.ok) {
    const data = response.data ?? {};
    const message =
      data.error?.message ?? data.message ?? `Server request failed (${response.status}).`;
    throw response.status === 404 ? new NotFoundError(message) : new Error(message);
  }
  return response.data;
}
interface ServiceStatus {
  service?: string;
  pid?: number;
  launchd?: boolean;
  sources?: ListedSource[];
}

function processAlive(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

async function connectedStatus(
  stateDir: string,
  port: number,
): Promise<{ connection: RunningConnection; status: ServiceStatus } | undefined> {
  let connection: RunningConnection;
  try {
    connection = await readConnection(stateDir, port);
  } catch {
    return undefined;
  }
  let response: { ok: boolean; status: number; data: any };
  try {
    response = await localPost(
      connection.origin,
      "/api/service/status",
      connection.token,
      "{}",
      1500,
    );
  } catch {
    return undefined;
  }
  if (!response.ok)
    throw new Error(
      `The host on port ${port} is not a managed Med server. Keep it running and choose another --port and --state-dir, or stop it before migrating.`,
    );
  const status = response.data as ServiceStatus;
  if (status.service !== "med") throw new Error("The selected port belongs to another service.");
  return { connection, status };
}

async function connected(stateDir: string, port: number) {
  return (await connectedStatus(stateDir, port))?.connection;
}

async function acquire(stateDir: string, replacePid?: number) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const path = join(stateDir, "service.lock");
  const identity = JSON.stringify({ pid: process.pid, nonce: randomBytes(12).toString("hex") });
  const deadline = replacePid ? Date.now() + 5_000 : 0;
  for (let attempt = 0; attempt < 600; attempt++) {
    try {
      const handle = await open(path, "wx", 0o600);
      try {
        await handle.writeFile(identity);
      } finally {
        await handle.close();
      }
      let released = false;
      return async () => {
        if (released) return;
        released = true;
        try {
          if ((await readFile(path, "utf8")) === identity) await unlink(path);
        } catch {}
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      let text: string;
      try {
        text = await readFile(path, "utf8");
      } catch (readError) {
        if ((readError as NodeJS.ErrnoException).code === "ENOENT") continue;
        throw readError;
      }
      let owner: { pid: number };
      try {
        owner = JSON.parse(text);
      } catch {
        if (replacePid && Date.now() < deadline) {
          await delay(10);
          continue;
        }
        throw new Error("Med is starting. Retry shortly.");
      }
      if (processAlive(owner.pid)) {
        if (replacePid && owner.pid === replacePid && Date.now() < deadline) {
          await delay(10);
          continue;
        }
        throw new Error("A Med server already owns this state directory.");
      }
      try {
        if ((await readFile(path, "utf8")) === text) await unlink(path);
      } catch {}
    }
  }
  throw new Error("Could not acquire the Med service lock.");
}

function writeJson(response: ServerResponse, status: number, body: unknown) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(payload),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  response.end(payload);
}

async function readBootstrapBody(request: IncomingMessage) {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const data of request) {
    const chunk = Buffer.isBuffer(data) ? data : Buffer.from(data);
    bytes += chunk.byteLength;
    if (bytes > 128 * 1024)
      throw Object.assign(new Error("The request body exceeds its size limit."), {
        status: 413,
        code: "payload-too-large",
      });
    chunks.push(chunk);
  }
  const text = Buffer.concat(chunks).toString("utf8");
  if (!text) return {};
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw Object.assign(new Error("The request body must be JSON."), {
      status: 400,
      code: "invalid-json",
    });
  }
}

export async function serve(stateDir: string, port: number, replacePid?: number) {
  const release = await acquire(stateDir, replacePid);
  const [{ createServer }, { ServiceManager }, { createCodeCheck }, { serviceLabel }, token] =
    await Promise.all([
      import("node:http"),
      import("../host/service/manager"),
      import("../host/runtime/build"),
      import("../host/service/login-item"),
      getPersistentToken(stateDir),
    ]);
  let manager: ServiceManager | undefined;
  let clearConnection: (() => Promise<void>) | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  const sockets = new Set<Socket>();
  try {
    manager = await ServiceManager.open(stateDir);
    const label =
      process.platform === "darwin" && process.env.XPC_SERVICE_NAME === serviceLabel(stateDir)
        ? process.env.XPC_SERVICE_NAME
        : undefined;
    manager.launchd = Boolean(label);
    const tokenDigest = createHash("sha256").update(token).digest();
    const instance = randomBytes(8).toString("hex");
    const codeChanged = createCodeCheck();
    let boundPort = port;
    let closing = false;
    let restarting = false;
    let fullHostStarted = false;
    let fullHostWanted = false;
    let runningHost: RunningHost | undefined;
    let hostPromise: Promise<RunningHost | undefined> | undefined;
    let fullHandle: ((request: IncomingMessage, response: ServerResponse) => void) | undefined;
    let fullUpgrade: ((request: IncomingMessage, socket: Duplex, head: Buffer) => void) | undefined;
    let resolveHostReady!: () => void;
    let rejectHostReady!: (error: unknown) => void;
    const hostReady = new Promise<void>((resolvePromise, rejectPromise) => {
      resolveHostReady = resolvePromise;
      rejectHostReady = rejectPromise;
    });
    hostReady.catch(() => {});

    const startFullHost = () => {
      fullHostWanted = true;
      if (fullHostStarted || closing || !clearConnection) return;
      fullHostStarted = true;
      hostPromise = (async () => {
        try {
          const [{ startHost }, { ownCommand }] = await Promise.all([
            import("../host/server"),
            import("../host/thread-agents"),
          ]);
          if (closing) return undefined;
          const host = await startHost({
            repo: stateDir,
            fileMode: true,
            port: boundPort,
            stateDir,
            service: manager,
            cli: ownCommand(),
            replacePid,
            onPortReleased: () => release(),
            // Another Med lists only its own threads, until the reader shows the rest.
            foundSessions: resolve(stateDir) === defaultStateDirectory(),
            basePull: resolve(stateDir) === defaultStateDirectory(),
            prebound: {
              server: server!,
              sockets,
              port: boundPort,
              token,
              instance,
              clearConnection: clearConnection!,
              attach: (handle, upgrade) => {
                fullHandle = handle;
                fullUpgrade = upgrade;
              },
            },
          });
          runningHost = host;
          resolveHostReady();
          return host;
        } catch (error) {
          rejectHostReady(error);
          console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
          if (!closing) {
            closing = true;
            await clearConnection?.().catch(() => {});
            await manager?.close().catch(() => {});
            await release().catch(() => {});
            server?.close();
            for (const socket of sockets) socket.destroy();
            process.exit(1);
          }
          return undefined;
        }
      })();
    };

    const bootstrapHandle = (request: IncomingMessage, response: ServerResponse) => {
      if (fullHandle) {
        fullHandle(request, response);
        return;
      }
      const host = request.headers.host;
      if (host !== `127.0.0.1:${boundPort}` && host !== `localhost:${boundPort}`) {
        writeJson(response, 403, {
          error: { code: "forbidden-host", message: "The local host rejected this Host header." },
        });
        return;
      }
      if (request.headers.origin && request.headers.origin !== `http://${host}`) {
        writeJson(response, 403, {
          error: { code: "forbidden-origin", message: "Cross-origin requests are not allowed." },
        });
        return;
      }
      let url: URL;
      try {
        url = new URL(request.url ?? "/", `http://${host}`);
      } catch {
        writeJson(response, 400, {
          error: { code: "invalid-request", message: "The request URL is invalid." },
        });
        return;
      }
      const isControl =
        (url.pathname === "/api/build" && request.method === "GET") ||
        (request.method === "POST" &&
          (url.pathname === "/api/service/status" ||
            url.pathname === "/api/service/stop" ||
            url.pathname === "/api/service/restart"));
      if (isControl) {
        void (async () => {
          const authorization = request.headers.authorization;
          const bearer = authorization?.startsWith("Bearer ") ? authorization.slice(7) : undefined;
          const cookie = request.headers.cookie
            ?.split(";")
            .map((entry) => entry.trim())
            .find((entry) => entry.startsWith(`med_session_${boundPort}=`))
            ?.slice(`med_session_${boundPort}=`.length);
          const provided = bearer ?? cookie ?? "";
          if (!timingSafeEqual(tokenDigest, createHash("sha256").update(provided).digest())) {
            writeJson(response, 401, {
              error: {
                code: "unauthorized",
                message: "Open the launch URL with its access token.",
              },
            });
            return;
          }
          if (url.pathname === "/api/build") {
            writeJson(response, 200, {
              stale: await codeChanged(),
              entry: null,
              restart: manager!.canRestart,
              instance,
            });
            return;
          }
          const action = url.pathname.slice("/api/service/".length);
          const deferred: (() => void)[] = [];
          const result = await manager!.request(action, await readBootstrapBody(request), (work) =>
            deferred.push(work),
          );
          if (deferred.length) {
            response.setHeader("connection", "close");
            let ran = false;
            const run = () => {
              if (ran) return;
              ran = true;
              for (const work of deferred) work();
            };
            response.once("finish", () => {
              const sock = response.socket;
              if (sock && !sock.destroyed) sock.once("close", run);
              setTimeout(run, 20).unref();
            });
            setTimeout(run, 50).unref();
          }
          writeJson(
            response,
            200,
            action === "restart" ? { ...(result as object), instance } : result,
          );
        })().catch((error: any) => {
          if (response.headersSent) {
            response.end();
            return;
          }
          const status = typeof error?.status === "number" ? error.status : 500;
          const code = typeof error?.code === "string" ? error.code : "internal-error";
          const message =
            error instanceof Error ? error.message : "The host could not complete the request.";
          writeJson(response, status, { error: { code, message } });
        });
        return;
      }
      startFullHost();
      void hostReady.then(
        () => {
          if (closing || response.writableEnded || !fullHandle) return;
          fullHandle(request, response);
        },
        (error) => {
          if (response.headersSent || response.writableEnded) return;
          writeJson(response, 500, {
            error: {
              code: "internal-error",
              message: error instanceof Error ? error.message : "The host failed to start.",
            },
          });
        },
      );
    };

    server = createServer(bootstrapHandle);
    server.on("connection", (socket: Socket) => {
      sockets.add(socket);
      socket.once("close", () => sockets.delete(socket));
    });
    server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
      if (fullUpgrade) {
        fullUpgrade(request, socket, head);
        return;
      }
      startFullHost();
      void hostReady.then(
        () => {
          if (closing || socket.destroyed || !fullUpgrade) return;
          fullUpgrade(request, socket, head);
        },
        () => {
          if (!socket.destroyed)
            socket.end("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
        },
      );
    });
    server.requestTimeout = 35_000;
    server.headersTimeout = 10_000;

    const listenOnce = () =>
      new Promise<void>((resolvePromise, reject) => {
        const onError = (error: Error) => {
          server!.removeListener("listening", onListening);
          reject(error);
        };
        const onListening = () => {
          server!.removeListener("error", onError);
          resolvePromise();
        };
        server!.once("error", onError);
        server!.once("listening", onListening);
        server!.listen(port, "127.0.0.1");
      });
    if (replacePid && port) {
      const deadline = Date.now() + 5_000;
      while (true) {
        try {
          await listenOnce();
          break;
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "EADDRINUSE" || Date.now() >= deadline)
            throw error;
          await delay(10);
        }
      }
    } else {
      await listenOnce();
    }
    const address = server.address();
    if (!address || typeof address === "string")
      throw new Error("The local server did not open a TCP port.");
    boundPort = address.port;
    manager.port = boundPort;

    const close = (next?: () => Promise<unknown>) => {
      if (closing) return;
      closing = true;
      const teardown = (async () => {
        const activeHost =
          runningHost ?? (hostPromise ? await hostPromise.catch(() => undefined) : undefined);
        if (activeHost) {
          await activeHost.close();
          return;
        }
        await Promise.all([
          clearConnection?.(),
          manager?.close(),
          new Promise<void>((resolvePromise) => {
            let settled = false;
            const finish = () => {
              if (settled) return;
              settled = true;
              resolvePromise();
            };
            server?.close(finish);
            server?.closeAllConnections();
            for (const socket of sockets) socket.destroy();
            setTimeout(finish, 50).unref();
          }),
        ]);
      })();
      void teardown.finally(async () => {
        await release();
        await next?.();
        // A watcher that chokidar did not close can keep a stopped service alive.
        process.exit();
      });
    };
    manager.onStop = () => close();
    // launchd restarts its own agent; otherwise spawn the detached replacement
    // concurrently with shutdown so its boot overlaps port release.
    manager.onRestart = async (after) => {
      await checkStartable();
      const trigger = () => {
        if (closing || restarting) return;
        restarting = true;
        if (label) {
          spawn("launchctl", ["kickstart", "-k", `gui/${process.getuid!()}/${label}`], {
            detached: true,
            stdio: "ignore",
          }).unref();
          return;
        }
        // Start the replacement immediately with --replace-pid so it boots in
        // parallel while this process frees the TCP port and lock in milliseconds.
        // Wait for spawn to finish before process.exit() so a fast close never
        // terminates the process before the child has detached.
        const launched = startDetached(stateDir, boundPort, process.pid).catch(() => undefined);
        close(() => launched);
      };
      if (after) after(trigger);
      else setTimeout(trigger, 25);
    };
    process.once("SIGTERM", () => close());
    process.once("SIGINT", () => close());

    clearConnection = await publishConnection(stateDir, {
      origin: `http://127.0.0.1:${boundPort}`,
      token,
      pid: process.pid,
      version: 1,
    });
    if (closing) {
      await clearConnection().catch(() => {});
      return;
    }
    console.log(`Med server: http://127.0.0.1:${boundPort}/sources`);

    // Yield briefly so the caller's immediate /api/service/status probe is answered
    // before the main thread parses the full server bundle; any non-control request
    // that already arrived (or arrives early) triggers startFullHost() immediately.
    if (fullHostWanted) startFullHost();
    else setTimeout(startFullHost, 15).unref();
  } catch (error) {
    await clearConnection?.().catch(() => {});
    server?.close();
    for (const socket of sockets) socket.destroy();
    await manager?.close().catch(() => {});
    await release().catch(() => {});
    throw error;
  }
}

/** Loads the server modules on disk in a separate process, so a broken build
 * never replaces a working server. */
async function checkStartable() {
  const command = selfCommand(["__check-startable"]);
  try {
    await exec(command.executable, command.args, { timeout: 15_000 });
  } catch (error) {
    // Node prints the stack, then its version; the error line names the cause.
    const stderr = String((error as { stderr?: string }).stderr ?? "");
    const detail = (/^(?:\w*Error|error):.*$/m.exec(stderr)?.[0] ?? stderr.trim().split("\n")[0])
      ?.trim()
      .slice(0, 300);
    const { HostError } = await import("../host/runtime/errors");
    throw new HostError(
      "restart-failed",
      `The new build does not start${detail ? ` (${detail})` : ""}. Med keeps running the current one.`,
      409,
    );
  }
}

/** Starts the background server from the code on disk. */
async function startDetached(stateDir: string, port: number, replacePid?: number) {
  await mkdir(stateDir, { recursive: true, mode: 0o700 });
  const log = join(stateDir, "service.log");
  try {
    if ((await stat(log)).size > 4 * 1024 * 1024) await writeFile(log, "");
  } catch {}
  const output = await open(log, "a", 0o600);
  const command = selfCommand([
    "serve",
    "--state-dir",
    stateDir,
    "--port",
    String(port),
    ...(replacePid ? ["--replace-pid", String(replacePid)] : []),
  ]);
  const child = spawn(command.executable, command.args, {
    detached: true,
    stdio: ["ignore", output.fd, output.fd],
  });
  let launchError: Error | undefined;
  child.once("error", (error) => {
    launchError = error;
  });
  child.unref();
  await output.close();
  return { child, log, failed: () => launchError };
}

/** The server of this state folder, on `port` or, when another command
 * started it first, on the port that it chose. */
async function anyConnected(stateDir: string, port: number) {
  const first = await connected(stateDir, port);
  if (first) return first;
  for (const live of await livePorts(stateDir)) {
    const connection = live === port ? undefined : await connected(stateDir, live);
    if (connection) return connection;
  }
  return undefined;
}

function pollInterval(attempt: number) {
  return attempt < 40 ? 10 : attempt < 80 ? 30 : 100;
}

/** Connects to the background server, starting it first if needed. */
export async function ensureService(stateDir: string, port: number) {
  const existing = await anyConnected(stateDir, port);
  if (existing) return existing;
  const { log, failed } = await startDetached(stateDir, port);
  const deadline = Date.now() + 10_000;
  for (let attempt = 0; Date.now() < deadline; attempt++) {
    await delay(attempt === 0 ? 15 : pollInterval(attempt));
    const connection = await anyConnected(stateDir, port);
    if (connection) return connection;
    // A command that started at the same time may own the server instead.
    const launchError = failed();
    if (launchError) throw launchError;
  }
  throw new Error(`Med did not start. See ${log}. The port may already be occupied.`);
}

function openBrowser(url: string) {
  const opener =
    process.platform === "darwin"
      ? "open"
      : process.platform === "win32"
        ? "explorer.exe"
        : "xdg-open";
  const child = spawn(opener, [url], { stdio: "ignore", detached: true });
  child.once("error", () => console.error("Could not open a browser."));
  child.unref();
}

export async function runServiceCommand(command: string, args: string[]) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    allowNegative: true,
    options: {
      port: { type: "string" },
      "state-dir": { type: "string" },
      "replace-pid": { type: "string" },
      type: { type: "string" },
      wait: { type: "boolean" },
      open: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values.help) {
    console.log(serviceHelp[command]);
    return;
  }
  if (
    (["web", "list", "status", "stop", "restart", "serve"].includes(command) &&
      positionals.length) ||
    (["add", "remove"].includes(command) && positionals.length !== 1) ||
    (command === "index" && positionals.length > 1)
  )
    throw new UsageError(serviceHelp[command]!);
  if (values.type && !["repo", "vault"].includes(values.type))
    throw new Error("Use --type repo or --type vault.");
  // status and stop only read; the others start the server when it is down.
  const stateDir = getStateDirectory(values["state-dir"]);
  const reads = command === "status" || command === "stop";
  const chosen = reads
    ? { port: await clientPort(stateDir, values.port), picked: false }
    : await servicePort(stateDir, values.port);
  const { picked } = chosen;
  let { port } = chosen;
  const instance = { port, stateDir };
  // Port 6330 is the user's own Med: another state folder gets a free port.
  const pickedNote = () =>
    console.error(
      `Port 6330 is for Med's own state folder, so the server of ${stateDir} uses port ${port}. Commands with ${instanceOptions(instance)} reach it. For the same address after a restart, choose a port with --port or MED_PORT.`,
    );
  if (command === "serve") {
    const replacePid = values["replace-pid"] ? Number(values["replace-pid"]) : undefined;
    await serve(
      stateDir,
      port,
      replacePid && Number.isInteger(replacePid) && replacePid > 0 ? replacePid : undefined,
    );
    if (picked) pickedNote();
    return;
  }
  // status and web say when the installed agent skill is older than Med.
  const skillNotice = async () => {
    const { skillNotice } = await import("./skills");
    const notice = await skillNotice().catch(() => undefined);
    if (notice) console.error(notice);
  };
  if (command === "status" || command === "stop") {
    const current = await connectedStatus(stateDir, port);
    // status prints a summary; --json, and stop, print JSON as before.
    const readable = command === "status" && !values.json;
    if (!current) {
      console.log(
        readable
          ? `Med is not running. Start it: ${medCommand(instance, "web")}`
          : JSON.stringify({ running: false }),
      );
      if (command === "status") await skillNotice();
      return;
    }
    const { connection } = current;
    const result = command === "status" ? current.status : await rpc(connection, "stop");
    console.log(
      readable ? statusText(connection, result, stateDir) : JSON.stringify(result, null, 2),
    );
    if (command === "status") await skillNotice();
    if (command === "stop") {
      const pid = typeof result.pid === "number" ? result.pid : current.status.pid;
      const deadline = Date.now() + 10_000;
      if (pid) {
        while (Date.now() < deadline && processAlive(pid)) await delay(5);
      } else {
        while (Date.now() < deadline && (await connected(stateDir, port))) await delay(25);
      }
      const agentEntries = await readdir(join(stateDir, "agents")).catch(() => [] as string[]);
      if (agentEntries.length) {
        const { listHolders } = await import("../host/held-agent");
        const agents = (await listHolders(join(stateDir, "agents"))).length;
        if (agents)
          console.error(
            `${agents} ${agents === 1 ? "agent keeps" : "agents keep"} working. Stop them with ${medCommand({ stateDir }, "agents stop --all")}.`,
          );
      }
    }
    return;
  }
  if (command === "restart") {
    const current = await connectedStatus(stateDir, port);
    const shouldOpen = values.open ?? false;
    if (!current) {
      const connection = await ensureService(stateDir, port);
      const started = await connectedStatus(stateDir, Number(new URL(connection.origin).port));
      if (picked) pickedNote();
      if (shouldOpen) openBrowser(`${connection.origin}/sources#token=${connection.token}`);
      console.log(
        values.json
          ? JSON.stringify(
              {
                restarted: true,
                started: true,
                origin: connection.origin,
                pid: started?.status.pid,
              },
              null,
              2,
            )
          : `Med started at ${connection.origin}${started?.status.pid ? ` (process ${started.status.pid})` : ""}.`,
      );
      return;
    }
    const oldPid = current.status.pid;
    let launchError: (() => Error | undefined) | undefined;
    let logPath = join(stateDir, "service.log");
    if (current.status.launchd) {
      await rpc(current.connection, "restart");
    } else {
      const stopped = await rpc(current.connection, "stop");
      const targetPid = typeof stopped.pid === "number" ? stopped.pid : oldPid;
      const started = await startDetached(stateDir, port, targetPid);
      launchError = started.failed;
      logPath = started.log;
    }
    const deadline = Date.now() + 10_000;
    for (let attempt = 0; Date.now() < deadline; attempt++) {
      await delay(attempt === 0 ? 15 : pollInterval(attempt));
      const next = await connectedStatus(stateDir, port);
      if (next && (!oldPid || next.status.pid !== oldPid)) {
        if (shouldOpen)
          openBrowser(`${next.connection.origin}/sources#token=${next.connection.token}`);
        console.log(
          values.json
            ? JSON.stringify(
                {
                  restarted: true,
                  origin: next.connection.origin,
                  pid: next.status.pid,
                  previousPid: oldPid,
                },
                null,
                2,
              )
            : `Med restarted at ${next.connection.origin}${next.status.pid ? ` (process ${next.status.pid})` : ""}.`,
        );
        return;
      }
      const err = launchError?.();
      if (err) throw err;
    }
    throw new Error(`Med did not restart. See ${logPath}.`);
  }
  const connection = await ensureService(stateDir, port);
  // Another command may have started the server first, on its own port.
  port = instance.port = Number(new URL(connection.origin).port);
  if (picked) pickedNote();
  if (command === "web") {
    const shouldOpen = values.open ?? true;
    const url = `${connection.origin}/sources#token=${connection.token}`;
    if (shouldOpen) openBrowser(url);
    // --no-open is an explicit request for a launch URL; never put this token in agent links.
    console.log(shouldOpen ? `${connection.origin}/sources` : url);
    await skillNotice();
    return;
  }
  if (command === "list") {
    const { sources } = await rpc(connection, "status");
    console.log(values.json ? JSON.stringify(sources, null, 2) : sourcesText(sources, instance));
    return;
  }
  const result = await rpc(
    connection,
    command,
    command === "add"
      ? { path: resolve(positionals[0]!), kind: values.type }
      : { source: positionals[0] },
  );
  if (values.wait && (command === "add" || command === "index")) {
    const ids: string[] =
      result.sources ?? (result.source.kind === "vault" ? [result.source.id] : []);
    for (let i = 0; i < 1200; i++) {
      const status = await rpc(connection, "status");
      const jobs = status.sources.filter((s: any) => ids.includes(s.id));
      if (jobs.some((s: any) => s.index?.state === "error"))
        throw new Error(jobs.find((s: any) => s.index?.state === "error").index.error);
      if (jobs.length !== ids.length) throw new Error("Source removed while waiting for indexing.");
      if (jobs.every((s: any) => s.index?.state === "ready")) {
        console.log(JSON.stringify(result, null, 2));
        return;
      }
      await delay(100);
    }
    throw new Error(
      `Indexing did not finish before the wait limit. Check ${medCommand(instance, "status")}.`,
    );
  }
  console.log(JSON.stringify(result, null, 2));
}
