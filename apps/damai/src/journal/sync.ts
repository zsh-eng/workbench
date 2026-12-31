import { z } from "zod/mini";
import { parseEvent, references, type JournalEvent } from "./model";
import { InvalidAttachment, historyError, sameCursor, type Cursor, type Journal } from "./store";

export type Pairing = { address: string; token: string; restored?: string };
const limit = 48;
const invalid = () => Error("Invalid response from the journal hub.");
const incompatible = () => Error("Update the journal hub before syncing.");

function endpoint(address: string) {
  if (URL.canParse(address)) {
    const url = new URL(address);
    const local =
      url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
    if (
      (local || url.protocol === "https:") &&
      !address.includes("*") &&
      (address === url.origin || address === url.origin + "/")
    )
      return url.origin + "/api/journal";
  }
  throw Error("Use an HTTPS or loopback journal hub address.");
}

// Enforce the same bounds for chunked transfers and known lengths. Do
// not echo a malformed response (it may contain personal writing).
async function bounded(response: Response, maximum: number, tooLarge = invalid) {
  if (Number(response.headers.get("content-length")) > maximum) {
    await response.body?.cancel();
    throw tooLarge();
  }
  const reader = response.body?.getReader();
  const parts: BlobPart[] = [];
  let size = 0;
  if (reader)
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maximum) {
        await reader.cancel();
        throw tooLarge();
      }
      parts.push(value);
    }
  return new Blob(parts);
}
async function json(response: Response, maximum = 1024) {
  const bytes = await (await bounded(response, maximum)).arrayBuffer();
  try {
    const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    if (value && typeof value === "object" && !Array.isArray(value))
      return value as Record<string, unknown>;
  } catch {
    /* reported below */
  }
  throw invalid();
}

// The receipt is the log tip observed in the transaction that served the
// page or committed the batch. It never substitutes for a fetched cursor.
function receipt(value: unknown, prior: string | undefined, minimum: number) {
  if (typeof value !== "string" || !/^(?:0|[1-9]\d{0,15}:[a-f0-9]{32})$/.test(value))
    throw invalid();
  const seq = Number(value.split(":")[0]),
    previous = Number(prior?.split(":")[0] ?? 0);
  if (!Number.isSafeInteger(seq)) throw invalid();
  if (seq < previous || (seq === previous && prior && value !== prior)) throw historyError();
  if (seq < minimum) throw invalid();
  return value;
}

type Direction = "newest" | "before" | "after";
function checkPage(value: Record<string, unknown>, direction: Direction, edge: number | undefined) {
  const { events, low, high, more } = value;
  if (
    !Array.isArray(events) ||
    events.length > limit ||
    typeof more !== "boolean" ||
    typeof low !== "number" ||
    typeof high !== "number" ||
    !Number.isSafeInteger(low) ||
    !Number.isSafeInteger(high)
  )
    throw invalid();
  if (!events.length) {
    if (more || low !== 0 || high !== 0 || direction === "before") throw invalid();
  } else if (
    low < 1 ||
    high - low < events.length - 1 ||
    (events.length === 1 && low !== high) ||
    (direction === "after" && low <= edge!) ||
    (direction === "before" && high >= edge!) ||
    (direction !== "after" && more && low === 1) ||
    new Set(events.map((e) => e?.id)).size !== events.length
  )
    throw invalid();
  // Journal.receive parses each event and validates parent links in both
  // directions, so newest-first pages can safely include a child first.
  return { events: events as JournalEvent[], low, high, more, history: value.history };
}

export async function syncJournal(
  journal: Journal,
  pairing: Pairing,
  signal?: AbortSignal,
  onProgress?: () => void,
): Promise<void> {
  const base = endpoint(pairing.address.trim()),
    token = pairing.token.trim();
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(token)) throw Error("Check the journal pairing key.");
  async function request(
    path: string,
    hub?: string,
    body?: string | Blob,
    method = body === undefined ? "GET" : typeof body === "string" ? "POST" : "PUT",
  ) {
    const headers = new Headers({ "X-Damai": "1", Authorization: "Bearer " + token });
    if (hub) {
      // Another window can advance the receipt while this tab is reading
      // an attachment. Fence every request with the latest durable value.
      const current = await journal.cursor();
      if (!current || current.hub !== hub) throw Error("Journal connection changed.");
      headers.set("X-Damai-Hub", hub);
      headers.set("X-Damai-History", current.history ?? "0");
    }
    if (body !== undefined)
      headers.set(
        "Content-Type",
        typeof body === "string" ? "application/json" : "application/octet-stream",
      );
    const timeout = AbortSignal.timeout(90_000);
    const active = signal ? AbortSignal.any([signal, timeout]) : timeout;
    active.throwIfAborted();
    const response = await fetch(base + path, {
      method,
      body,
      headers,
      signal: active,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
    });
    if (response.redirected) throw invalid();
    if (method === "HEAD" && response.status === 404) return response;
    if (response.status !== 200) {
      await response.body?.cancel();
      if (response.status === 412) throw historyError();
      const message = "Journal hub refused the request (HTTP " + response.status + ").";
      if (
        path.startsWith("/objects/") &&
        (response.status === 422 || (method === "GET" && response.status === 404))
      )
        throw new InvalidAttachment(message);
      throw Error(message);
    }
    return response;
  }
  const hello = await json(await request(""));
  const identity = z.uuid().safeParse(hello.id);
  if (hello.version === 1) throw incompatible();
  if ((hello.version !== 2 && hello.version !== 3) || !identity.success) throw invalid();
  const supportsReplies = hello.version === 3;
  signal?.throwIfAborted();
  const hub = identity.data;
  let cursor: Cursor = await journal.bind(hub, pairing.restored);

  async function pull(direction: Direction) {
    const edge = direction === "newest" ? undefined : cursor[direction];
    const path =
      "/changes?limit=" + limit + (direction === "newest" ? "" : "&" + direction + "=" + edge);
    const page = checkPage(
      await json(await request(path, hub), limit * 256 * 1024 + 1024),
      direction,
      edge,
    );
    signal?.throwIfAborted();
    const history = receipt(page.history, cursor.history, Math.max(page.high, cursor.after ?? 0));
    // A complete forward page and every newest page must end at the
    // witnessed tip. A partial forward page must still have unread rows.
    const tip = Number(history.split(":")[0]);
    if (
      (direction === "newest" && tip !== page.high) ||
      (direction === "after" && tip > (page.high || edge!) !== page.more)
    )
      throw invalid();
    if (!supportsReplies && page.events.some((e) => e?.v !== 1)) {
      // Malformed events and a changed history take precedence over an upgrade.
      for (const event of page.events) parseEvent(event);
      throw incompatible();
    }
    if (!page.events.length && direction === "after" && history === cursor.history) return false;
    const next: Cursor =
      direction === "after"
        ? { ...cursor, after: page.high || edge, history }
        : {
            hub,
            history,
            after: direction === "newest" ? page.high : cursor.after,
            before: page.more ? page.low : undefined,
          };
    try {
      await journal.receive(cursor, page.events, next);
      cursor = next;
    } catch (error) {
      // A slower window can finish a request against an older cursor.
      // Restart from the durable pair, never apply stale bounds.
      const latest = await journal.cursor();
      if (!latest || latest.hub !== hub || sameCursor(latest, cursor)) throw error;
      cursor = latest;
      return true;
    }
    onProgress?.();
    return direction === "after" && page.more;
  }

  const uploaded = new Set<string>();
  const deferred = new Set<string>();
  const held = new Set<string>();
  let mediaError: InvalidAttachment | undefined;
  let repliesBlocked = false;
  function defer(digest: string, error: unknown) {
    signal?.throwIfAborted();
    if (!(error instanceof InvalidAttachment)) throw error;
    deferred.add(digest);
    mediaError ??= error;
  }
  async function confirm(path: string, body: string | Blob) {
    const reply = await json(await request(path, hub, body));
    if (reply.ok !== true) throw invalid();
    signal?.throwIfAborted();
    return reply;
  }
  async function push() {
    if (repliesBlocked) return false;
    const pending = await journal.pending(64, held);
    if (!pending.length) return false;
    // Hold the entire batch before any attachment requests. A v2 hub can
    // still serve older entries and files while replies wait for an upgrade.
    if (!supportsReplies && pending.some((e) => e.v !== 1)) {
      repliesBlocked = true;
      return false;
    }
    const batch: JournalEvent[] = [];
    const encoder = new TextEncoder();
    let bytes = '{"events":[]}'.length;
    let budget = 2;
    // Outbox order is Lamport clock then ID. A parent always precedes its
    // children, so a single pass can withhold just the affected branches.
    queue: for (const event of pending) {
      const files = references(event);
      if (
        event.parents.some((id) => held.has(id)) ||
        files.some((ref) => deferred.has(ref.digest))
      ) {
        held.add(event.id);
        continue;
      }
      const size = encoder.encode(JSON.stringify(event)).byteLength + (batch.length ? 1 : 0);
      if (bytes + size > 4 * 1024 * 1024) {
        if (!batch.length) throw Error("Journal revision exceeds the upload limit.");
        break;
      }
      // Acknowledge a ready prefix before starting more uploads. After a
      // disconnect a verified HEAD lets even a partial album make progress.
      if (batch.length && files.some((ref) => !uploaded.has(ref.digest))) break;
      for (const ref of files) {
        if (uploaded.has(ref.digest)) continue;
        if (budget === 0) return true;
        budget--;
        const path = "/objects/" + ref.digest;
        try {
          const exists = await request(path, hub, undefined, "HEAD");
          if (exists.status === 404) {
            const blob = await journal.object(ref);
            if (!blob) throw new InvalidAttachment("Missing local journal attachment.");
            await confirm(path, blob);
          } else {
            const length = exists.headers.get("content-length");
            if (length === null || !/^\d+$/.test(length)) throw invalid();
            if (length !== String(ref.size))
              throw new InvalidAttachment("Journal attachment size mismatch.");
          }
        } catch (error) {
          defer(ref.digest, error);
          held.add(event.id);
          continue queue;
        }
        uploaded.add(ref.digest);
        onProgress?.();
      }
      bytes += size;
      batch.push(event);
    }
    if (batch.length) {
      const reply = await confirm("/events", JSON.stringify({ events: batch }));
      const history = receipt(reply.history, cursor.history, 1);
      cursor = await journal.acknowledge(cursor, batch, history);
      onProgress?.();
    }
    return true;
  }
  async function download(previewsOnly: boolean) {
    // Failed objects stay in the durable queue. Look beyond them on this
    // pass so one missing preview cannot starve other files on every retry.
    const needs = (await journal.needs(3 + deferred.size, previewsOnly))
      .filter((ref) => !deferred.has(ref.digest))
      .slice(0, 3);
    for (const ref of needs) {
      try {
        const blob = await bounded(
          await request("/objects/" + ref.digest, hub),
          ref.size,
          () => new InvalidAttachment("Journal attachment exceeds its expected size."),
        );
        signal?.throwIfAborted();
        await journal.download(ref, blob);
      } catch (error) {
        defer(ref.digest, error);
        continue;
      }
      uploaded.add(ref.digest);
      onProgress?.();
    }
    return needs.length > 0;
  }

  // Commit the newest page immediately. Alternate forward sync, one
  // outbox batch and one history window, with previews ahead of originals.
  // A broken thumbnail must not stall all of the remaining metadata.
  let check = true;
  for (;;) {
    signal?.throwIfAborted();
    const initial = cursor.after === undefined;
    const more = check && (await pull(initial ? "newest" : "after"));
    const sent = await push();
    const older = cursor.before !== undefined;
    if (older) await pull("before");
    const busy = initial || more || sent || older;
    const fetched = await download(busy);
    if (busy) check = true;
    else if (fetched) check = false;
    else if (!check) check = true; // One final forward check after draining media.
    else if (mediaError) throw mediaError;
    else if (repliesBlocked) throw incompatible();
    else return;
  }
}
