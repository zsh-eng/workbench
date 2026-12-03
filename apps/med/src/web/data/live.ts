import { readServerEvents } from "./sse";

/**
 * The browser's own fetch. Event streams through it share one connection per
 * page (see `liveStream`); a fetch that a test or demo gives keeps separate
 * streams.
 */
export const browserFetch: typeof fetch = (...args) => globalThis.fetch(...args);

/** A live stream carries every channel, so it allows the largest channel event. */
const LIVE_EVENT_BYTES = 8 * 1024 * 1024;
const encoder = new TextEncoder();

interface Live {
  token: string;
  /** The stream's ID, or undefined when the host does not offer live streams. */
  id: Promise<string | undefined>;
  channels: Map<string, ReadableStreamDefaultController<Uint8Array>>;
  closed: boolean;
}

let current: Live | undefined;
let sequence = 0;

const headers = (token: string, input?: Record<string, string>) => {
  const result = new Headers(input);
  if (token) result.set("Authorization", `Bearer ${token}`);
  return result;
};

const close = (controller: ReadableStreamDefaultController<Uint8Array>) => {
  try {
    controller.close();
  } catch {
    /* The reader cancelled the stream. */
  }
};

/** The longest wait for a WebSocket to open before the event stream. */
const OPEN_MS = 3000;
/**
 * The page's live stream. A WebSocket takes none of the six connections that a
 * browser allows each host, so every Med window and tab can keep one; where it
 * cannot open, such as without the session cookie, an event stream does.
 */
function openStream(token: string): Promise<ReadableStream<Uint8Array> | undefined> {
  const eventStream = async () => {
    const response = await browserFetch("/api/live", {
      headers: headers(token, { Accept: "text/event-stream" }),
    });
    return response.ok && response.body ? response.body : undefined;
  };
  if (typeof WebSocket !== "function" || typeof location === "undefined") return eventStream();
  let socket: WebSocket;
  try {
    socket = new WebSocket(
      `${location.protocol === "https:" ? "wss:" : "ws:"}//${location.host}/api/live`,
    );
  } catch {
    return eventStream();
  }
  return new Promise((resolve) => {
    let opened = false;
    // A handshake that neither opens nor fails, as behind some proxies, gives way.
    const timer = setTimeout(() => {
      socket.onclose = null;
      socket.close();
      resolve(eventStream());
    }, OPEN_MS);
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        socket.onmessage = (event) => controller.enqueue(encoder.encode(String(event.data)));
        socket.onclose = () => {
          clearTimeout(timer);
          if (opened) close(controller);
          else resolve(eventStream());
        };
      },
      cancel: () => socket.close(),
    });
    socket.onopen = () => {
      clearTimeout(timer);
      opened = true;
      resolve(body);
    };
  });
}

function connect(token: string): Live {
  const live: Live = { token, id: Promise.resolve(undefined), channels: new Map(), closed: false };
  live.id = new Promise((resolve) => {
    void (async () => {
      const stream = await openStream(token);
      if (!stream) return;
      await readServerEvents(
        stream,
        (event) => {
          if (event.event === "live") {
            try {
              const parsed: unknown = JSON.parse(event.data);
              const id =
                typeof parsed === "object" &&
                parsed !== null &&
                "id" in parsed &&
                typeof parsed.id === "string"
                  ? parsed.id
                  : undefined;
              resolve(id);
            } catch {
              resolve(undefined);
            }
            return;
          }
          const split = event.event.indexOf(":");
          const key = event.event.slice(0, split);
          const name = event.event.slice(split + 1);
          const controller = live.channels.get(key);
          if (!controller) return;
          if (name === "end") {
            live.channels.delete(key);
            close(controller);
            return;
          }
          const data = event.data
            .split("\n")
            .map((line) => `data: ${line}`)
            .join("\n");
          controller.enqueue(encoder.encode(`event: ${name}\n${data}\n\n`));
        },
        undefined,
        LIVE_EVENT_BYTES,
        // An event too large for one channel ends that channel, and the
        // page's other channels go on.
        (event) => {
          const key = event.slice(0, event.indexOf(":"));
          const controller = live.channels.get(key);
          if (!controller) return;
          live.channels.delete(key);
          controller.error(new Error("The server sent an invalid event size."));
        },
      );
    })()
      .catch(() => {})
      .finally(() => {
        // Each channel ends with the stream; its reader then connects again.
        live.closed = true;
        if (current === live) current = undefined;
        for (const controller of live.channels.values()) close(controller);
        live.channels.clear();
        resolve(undefined);
      });
  });
  return live;
}

/**
 * Open an event stream as a channel of the page's live stream. Browsers open at
 * most six connections to one host over HTTP/1.1, and each open stream keeps
 * one; separate streams for windows, repository events, the inbox, agent
 * states, and sessions would leave none for other requests. The result reads
 * like a direct stream: a channel that the host refuses has the host's status
 * and error body. Without live streams, the stream is direct.
 */
export async function liveStream(token: string, url: string, signal: AbortSignal) {
  const direct = () =>
    browserFetch(url, { headers: headers(token, { Accept: "text/event-stream" }), signal });
  if (!current || current.closed || current.token !== token) current = connect(token);
  const live = current;
  const id = await live.id;
  signal.throwIfAborted();
  if (!id || live.closed) return direct();
  const key = `c${++sequence}`;
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start: (value) => {
      controller = value;
    },
    cancel: () => release(),
  });
  live.channels.set(key, controller);
  const post = (input: object) =>
    browserFetch(`/api/live/${encodeURIComponent(id)}`, {
      method: "POST",
      headers: headers(token, { "Content-Type": "application/json" }),
      body: JSON.stringify(input),
    });
  // A reply's body that nobody reads keeps its request in the browser's
  // memory until the page closes, so a close's reply is cancelled.
  const discard = (reply: Response | undefined) => void reply?.body?.cancel().catch(() => {});
  // The open request has no signal, and a close waits for it, so the host never
  // keeps a channel that the reader left during the request.
  const opening = post({ open: [{ key, path: url }] }).catch(() => undefined);
  const release = () => {
    if (!live.channels.delete(key)) return;
    close(controller);
    if (!live.closed)
      void opening
        .then(() => post({ close: [key] }))
        .then(discard)
        .catch(() => {});
  };
  signal.addEventListener("abort", release, { once: true });
  const reply = await opening;
  if (reply && !reply.ok) discard(reply);
  const result = reply?.ok
    ? ((await reply.json()) as { channels: { key: string; status: number; body?: unknown }[] })
        .channels[0]
    : undefined;
  if (!result) {
    release();
    signal.throwIfAborted();
    throw new Error("The live stream did not open the channel.");
  }
  signal.throwIfAborted();
  if (result.status !== 200) {
    live.channels.delete(key);
    return new Response(JSON.stringify(result.body ?? null), {
      status: result.status,
      headers: { "Content-Type": "application/json" },
    });
  }
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}
