import { lstatSync, type Stats, unlinkSync } from "node:fs";
import { createConnection, createServer, type Socket } from "node:net";
import { resolve } from "node:path";
import { z } from "zod/mini";

export const agentHint =
  "Agent cursors unavailable. Check the running hub, --home, --port and note revision. If .agent-<port> is occupied, use a different --port for both serve and the agent. The Unix socket path must be under 104 bytes.";

export const identity = z.object({
  session: z.uuid(),
  label: z.string().check(z.minLength(1), z.maxLength(48), z.regex(/^[^\p{Cc}\p{Cf}]+$/u)),
});
const notice = z.strictObject({
  ...identity.shape,
  hub: z.uuid(),
  file: z.uuid(),
  seq: z.int().check(z.positive()),
  anchor: z.int().check(z.nonnegative()),
  head: z.int().check(z.nonnegative()),
  kind: z.enum(["edit", "cursor"]),
});
export type Notice = z.infer<typeof notice>;

// The CLI and hub already share a checked, owner-only directory. A socket
// there needs no browser credentials, durable token or additional TCP port.
function address(home: string, port: number) {
  const path = resolve(home, ".agent-" + port);
  // Darwin's sockaddr_un.sun_path is 104 bytes including the terminator.
  if (process.platform !== "win32" && Buffer.byteLength(path) < 104) return path;
}

export async function announce(home: string, port: number, event: Notice): Promise<boolean> {
  try {
    const path = address(home, port);
    if (!path || !lstatSync(path, { throwIfNoEntry: false })?.isSocket()) return false;
    return await new Promise<boolean>((resolve) => {
      const socket = createConnection(path);
      const timer = setTimeout(() => finish(false), 1000);
      function finish(ok: boolean) {
        clearTimeout(timer);
        socket.destroy();
        resolve(ok);
      }
      socket.once("connect", () => socket.write(JSON.stringify(event) + "\n"));
      socket.once("data", (chunk) => finish(chunk.toString() === "1"));
      socket.once("error", () => finish(false));
      socket.once("close", () => finish(false));
    });
  } catch {
    // The edit has already committed. A missing hub cannot make it fail.
    return false;
  }
}

export function listenForAgents(
  home: string,
  port: number,
  report: (event: Notice) => Promise<boolean>,
) {
  const path = address(home, port);
  if (!path) return;
  try {
    // Never unlink an existing path, even if it looks like a stale socket.
    if (lstatSync(path, { throwIfNoEntry: false })) return;
  } catch {
    return;
  }
  const clients = new Set<Socket>();
  const server = createServer((socket) => {
    clients.add(socket);
    socket.once("close", () => clients.delete(socket));
    socket.on("error", () => socket.destroy());
    socket.setTimeout(1200, () => socket.destroy());
    socket.setEncoding("utf8");
    let input = "";
    socket.on("data", (chunk: string) => {
      input += chunk;
      if (input.length > 1024) return socket.destroy();
      if (!input.endsWith("\n")) return;
      socket.pause();
      try {
        const message = notice.parse(JSON.parse(input));
        void report(message).then(
          (ok) => socket.end(ok ? "1" : "0"),
          () => socket.destroy(),
        );
      } catch {
        socket.destroy();
      }
    });
  });
  const ready = Promise.withResolvers<boolean>();
  let bound: Stats | undefined;
  const ownsPath = () => {
    try {
      const current = lstatSync(path, { throwIfNoEntry: false });
      return !!(
        bound?.isSocket() &&
        current?.isSocket() &&
        current.dev === bound.dev &&
        current.ino === bound.ino
      );
    } catch {
      return false;
    }
  };
  const available = () => server.listening && ownsPath();
  server.maxConnections = 16;
  server.on("error", () => {
    ready.resolve(false);
    if (server.listening) server.close();
  });
  try {
    server.listen(path, () => {
      try {
        bound = lstatSync(path, { throwIfNoEntry: false });
      } catch {
        // A missing or inaccessible socket must not be advertised.
      }
      ready.resolve(available());
    });
  } catch {
    // Presence is optional even on systems without local socket support.
    return;
  }
  return {
    ready: ready.promise,
    available,
    close() {
      ready.resolve(false);
      for (const socket of clients) socket.destroy();
      if (server.listening) server.close();
      // Bun can leave the socket behind. Only clean up our own inode.
      try {
        if (ownsPath()) unlinkSync(path);
      } catch {
        // Optional cleanup cannot prevent the hub from closing SQLite.
      }
    },
  };
}
