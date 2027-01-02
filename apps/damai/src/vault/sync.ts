import { RemoteLocked, type Remote } from "./remote";
import { AgentFeed } from "./agent-feed";
import { sha, validateEntry } from "./records";
import { validateSettings, type Settings } from "./settings";
import type { Binding, Vault } from "./store";
import type { Changes, Entry, Hub } from "./types";

type Pair = { origin: string; token?: string };
type Preferences = { version: 1; revision: number; settings: Settings };
type Phase = "private" | "syncing" | "saved" | "offline" | "locked" | "error";
export type SyncStatus = { phase: Phase; message?: string; binding?: Binding; last?: number };

function isLoopback(url: URL) {
  return url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname);
}
export function pairWith(address: string, secret: string): Pair {
  const url = new URL(address || location.origin);
  if ((url.protocol !== "https:" && !isLoopback(url)) || url.origin + "/" !== url.href)
    throw Error("Use the exact HTTPS or loopback origin of the hub.");
  if (window.damaiNative && window.damaiNative.hubOrigin !== url.origin)
    throw Error("Choose the hub configured for this installation.");
  if (url.origin === location.origin && !window.damaiNative && isLoopback(url))
    return { origin: url.origin };
  const token = secret.trim();
  if (!/^[a-zA-Z0-9_-]{32,256}$/.test(token)) throw Error("Check the pairing key.");
  return { origin: url.origin, token };
}

class Failure extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
class Api {
  supportsAgents = false;
  constructor(
    private pair: Pair,
    private signal: AbortSignal,
    private connection?: { vault: Vault; binding: Binding },
  ) {}
  async call(path: string, value?: Blob | object, method?: string, transfer?: AbortSignal) {
    const headers = new Headers({ "X-Damai": "1" });
    const body = value instanceof Blob ? value : JSON.stringify(value);
    if (this.connection) {
      // Another window can disconnect during a file upload. Check the
      // durable binding before each request, including settings changes.
      const { vault, binding } = this.connection;
      if ((await vault.binding())?.generation !== binding.generation)
        throw new Failure("The connection changed in another window. Reopen this vault.", 409);
      headers.set("X-Damai-Hub", binding.hub.id);
    }
    if (this.pair.token) headers.set("Authorization", "Bearer " + this.pair.token);
    if (value && !(value instanceof Blob)) headers.set("Content-Type", "application/json");
    const signals = [this.signal, AbortSignal.timeout(90_000)];
    if (transfer) signals.push(transfer);
    const signal = AbortSignal.any(signals);
    signal.throwIfAborted();
    const response = await fetch(this.pair.origin + "/api/" + path, {
      method: method ?? (value ? "PUT" : "GET"),
      headers,
      body,
      credentials: "omit",
      cache: "no-store",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
    if (!response.ok) {
      const reason =
        response.status === 409
          ? "The hub or its revision changed. Check the connection."
          : response.status === 403
            ? "This hub rejected the pairing key."
            : response.status === 413
              ? "The upload exceeds the hub’s size limit."
              : "The hub could not complete the request.";
      throw new Failure(reason, response.status);
    }
    return response;
  }
  async identify(): Promise<Hub> {
    const response = await this.call("hub");
    if (!response.headers.get("content-type")?.includes("application/json"))
      throw Error("No Damai hub found here.");
    const { id, label } = (await response.json()) as Hub;
    if (typeof label !== "string" || typeof id !== "string" || !id || id.length > 128)
      throw Error("Invalid Damai hub.");
    return { id, label };
  }
  async config(value?: Preferences): Promise<Preferences> {
    const result = (await (await this.call("config", value)).json()) as Preferences;
    if (result.version !== 1 || !Number.isSafeInteger(result.revision))
      throw Error("Unsupported configuration.");
    return { ...result, settings: validateSettings(result.settings) };
  }
}
const maxAsset = 128 * 1024 * 1024;
const maxPost = 32 * 1024 * 1024;
const envelopeSize = JSON.stringify({ items: [] }).length;
async function forFiles(
  rows: Entry[],
  work: (digest: string, size: number, signal: AbortSignal) => Promise<void>,
) {
  const assets = new Map<string, number>();
  for (const { asset } of rows) if (asset) assets.set(asset.digest, asset.size);
  if (!assets.size) return;
  const queue = assets.entries(),
    stop = new AbortController();
  const run = async () => {
    try {
      for (const [id, size] of queue) {
        if (stop.signal.aborted) return;
        await work(id, size, stop.signal);
      }
    } catch (error) {
      stop.abort(error);
    }
  };
  // Don't let sibling transfers outlive a failed exchange and race its retry.
  await Promise.all([run(), run(), run(), run()]);
  stop.signal.throwIfAborted();
}
async function pull(api: Api, vault: Vault, binding: Binding) {
  for (;;) {
    const response = await api.call("changes?after=" + binding.cursor);
    api.supportsAgents = response.headers.get("X-Damai-Presence") === "1";
    const page = (await response.json()) as Changes;
    if (
      !Array.isArray(page.items) ||
      page.items.length > 100 ||
      typeof page.more !== "boolean" ||
      !Number.isSafeInteger(page.cursor) ||
      page.cursor < binding.cursor ||
      ((page.more || page.items.length) && page.cursor === binding.cursor)
    )
      throw Error("Invalid hub cursor.");
    if (page.items.length === 0) {
      if (page.more || page.cursor !== binding.cursor) throw Error("A change page was skipped.");
      break;
    }
    const items: Entry[] = [];
    for (const item of page.items) items.push(await validateEntry(item));
    await forFiles(items, async (digest, size, signal) => {
      if (size > maxAsset) throw Error("Attachment exceeds the transfer limit.");
      if (await vault.has(digest)) return;
      const data = await (await api.call("blob/" + digest, undefined, "GET", signal)).arrayBuffer();
      if (data.byteLength !== size || (await sha(data)) !== digest)
        throw Error("Incomplete file. Sync will retry.");
      // It is safe to cache a verified immutable blob before its row.
      // Bound peak memory to the four active downloads, even on a large page.
      await vault.cacheObject(digest, new Blob([data]));
    });
    await vault.commit(items, {
      origin: "pull",
      position: { generation: binding.generation, before: binding.cursor, after: page.cursor },
    });
    binding.cursor = page.cursor;
    if (!page.more) break;
  }
}
async function push(api: Api, vault: Vault, binding: Binding) {
  let sent = false,
    after: string | undefined,
    blocked: string | undefined;
  const encoder = new TextEncoder();
  for (;;) {
    const batch = await vault.queued(binding.generation, 96, after);
    if (!batch.length) break;
    let size = envelopeSize;
    const sentRows: typeof batch = [];
    for (const row of batch) {
      // The wire limit includes escaped JSON and the editing history.
      // Leave oversized rows pending without starving later keys.
      const bytes = encoder.encode(JSON.stringify(row.entry)).byteLength;
      if (bytes + envelopeSize > maxPost || (row.entry.asset?.size ?? 0) > maxAsset) {
        after = row.id;
        blocked ??= row.entry.path;
        continue;
      }
      if (sentRows.length && size + bytes + 1 > 4 * 1024 * 1024) break;
      size += bytes + (sentRows.length ? 1 : 0);
      sentRows.push(row);
    }
    if (!sentRows.length) continue;
    const items = sentRows.map((r) => r.entry);
    await forFiles(
      sentRows.filter((r) => !r.uploaded).map((r) => r.entry),
      async (digest, _size, signal) => {
        const file = await vault.object(digest);
        if (!file) throw Error("Missing local attachment.");
        const result = (await (await api.call("blob/" + digest, file, "PUT", signal)).json()) as {
          ok: boolean;
        };
        if (result.ok !== true) throw Error("The hub did not confirm the attachment.");
      },
    );
    const result = (await (await api.call("changes", { items }, "POST")).json()) as { ok: boolean };
    if (result.ok !== true) throw Error("The hub did not confirm the changes.");
    await vault.acknowledge(binding.generation, sentRows);
    sent = true;
  }
  return { sent, blocked };
}

export async function exchange(
  vault: Vault,
  generation: string,
  pair: Pair,
  signal: AbortSignal,
  capabilities?: (agents: boolean) => void,
) {
  const binding = await vault.binding();
  if (!binding || binding.generation !== generation || binding.origin !== pair.origin)
    throw Error("This vault is now connected elsewhere.");
  const api = new Api(pair, signal, { vault, binding });
  await pull(api, vault, binding);
  const { sent, blocked } = await push(api, vault, binding);
  if (sent) await pull(api, vault, binding);
  if (blocked)
    throw new Failure(
      blocked + " exceeds the hub’s upload limit. Its changes remain on this device.",
      413,
    );
  capabilities?.(api.supportsAgents);
  return binding;
}

// The local protocol can supply transient agent selections. Reopen that
// channel on the next exchange if the long poll ended or the tab was hidden.
function localRemote(hub: Hub, pair: Pair): Remote {
  const remote: Remote = {
    hub,
    origin: pair.origin,
    async exchange(vault, generation, signal) {
      let agents = false;
      const result = await exchange(vault, generation, pair, signal, (flag) => {
        agents = flag;
      });
      if (agents)
        remote.watchAgents = (feed, changed) => {
          const api = new Api(pair, signal, { vault, binding: result });
          feed.open(async (version, stop) => {
            const response = await api.call(
              "presence" + (version ? "?after=" + version : ""),
              undefined,
              "GET",
              stop,
            );
            const data: unknown = await response.json();
            // A second window can rebind the vault during the long poll.
            if ((await vault.binding())?.generation !== result.generation)
              throw new Failure("Connection changed.", 409);
            return data;
          }, changed);
        };
      return result;
    },
  };
  return remote;
}

type Review = { hub: Hub; pair: Pair; remote?: Remote };
export class Sync {
  private remote?: Remote;
  private stopBinding?: () => void;
  private recheck = () => {
    if (!this.aborter.signal.aborted)
      void this.init().catch(() =>
        this.set({
          ...this.state,
          phase: "error",
          message: "Could not check the vault connection.",
        }),
      );
  };
  private unwatch?: () => void;
  private stopWatching() {
    this.unwatch?.();
    this.unwatch = undefined;
    this.agents.stop();
  }
  private changed = (high: number) => {
    if (high <= (this.state.binding?.cursor ?? 0)) return;
    if (this.task) this.catchUp = Math.max(this.catchUp, high);
    else this.schedule(0);
  };
  readonly agents = new AgentFeed();
  private catchUp = 0;
  private state: SyncStatus = { phase: "private" };
  private listeners = new Set<() => void>();
  private aborter = new AbortController();
  private timer?: number;
  private task?: Promise<void>;
  private dirty = false;
  private failures = 0;
  private key: string;
  private readonly release: () => void;
  get vault() {
    if (!this.managed) throw Error("This vault uses files on disk.");
    return this.managed;
  }
  constructor(private readonly managed?: Vault) {
    if (!managed) {
      this.key = "";
      this.release = () => {};
      return;
    }
    const vault = managed;
    this.key = "damai.key:" + vault.key;
    this.release = vault.subscribe((_, local) => {
      if (local) {
        this.dirty = true;
        this.schedule(170);
      }
    });
    this.stopBinding = vault.onBinding?.(this.recheck);
    window.addEventListener("focus", this.recheck);
    window.addEventListener("online", this.wake);
    document.addEventListener("visibilitychange", this.wake);
  }
  destroy() {
    this.release();
    this.stopBinding?.();
    window.removeEventListener("focus", this.recheck);
    clearTimeout(this.timer);
    this.aborter.abort();
    this.stopWatching();
    this.catchUp = 0;
    window.removeEventListener("online", this.wake);
    document.removeEventListener("visibilitychange", this.wake);
  }
  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => {
      this.listeners.delete(fn);
    };
  };
  snapshot = () => this.state;
  private set(status: SyncStatus) {
    this.state = status;
    for (const f of this.listeners) f();
  }
  private wake = () => {
    if (!document.hidden) {
      this.recheck();
      this.schedule(0);
    } else {
      this.stopWatching();
      if (this.dirty) void this.now();
    }
  };
  private schedule(delay: number) {
    if (!this.state.binding || this.state.phase === "locked" || this.aborter.signal.aborted) return;
    clearTimeout(this.timer);
    this.timer = window.setTimeout(() => {
      void this.now();
    }, delay);
  }
  private pair(binding: Binding) {
    return pairWith(
      binding.origin,
      sessionStorage.getItem(this.key + "." + binding.generation) ?? "",
    );
  }
  async init() {
    if (!this.managed) return;
    const previous = this.state.binding;
    const signal = this.aborter.signal;
    const binding = await this.vault.binding();
    if (
      signal.aborted ||
      previous?.generation !== this.state.binding?.generation ||
      previous?.generation === binding?.generation
    )
      return;
    if (previous) {
      // Another tab changed the destination. Stop using the previous
      // session immediately, including any connected presence channel.
      this.aborter.abort();
      this.stopWatching();
      clearTimeout(this.timer);
      this.remote = undefined;
      this.catchUp = 0;
      this.failures = 0;
      this.aborter = new AbortController();
      sessionStorage.removeItem?.(this.key + "." + previous.generation);
    }
    if (!binding) this.set({ phase: "private" });
    if (binding) {
      if (binding.hub.hosted) {
        this.set({
          phase: "locked",
          binding,
          message: "Unlock " + binding.hub.label + " with your vault key.",
        });
        return;
      }
      try {
        this.pair(binding);
      } catch {
        this.set({ phase: "locked", binding, message: "Enter your pairing key for this session." });
        return;
      }
      this.set({ phase: "syncing", binding });
      if (this.task) await this.task;
      this.schedule(0);
    }
  }
  async check(address: string, key: string): Promise<Review> {
    const pair = pairWith(address, key);
    const hub = await new Api(pair, new AbortController().signal).identify();
    return { hub, pair };
  }
  async attach({ hub, pair, remote }: Review) {
    const previous = this.state.binding;
    if (
      previous &&
      (previous.hub.id !== hub.id ||
        previous.origin !== pair.origin ||
        !!previous.hub.hosted !== !!hub.hosted)
    )
      throw Error("Disconnect this vault before changing its hub.");
    if (remote && (remote.origin !== pair.origin || remote.hub.id !== hub.id))
      throw Error("Connection does not match the reviewed vault.");
    await remote?.initialize?.(this.aborter.signal);
    this.aborter.abort();
    this.stopWatching();
    this.catchUp = 0;
    await this.task;
    this.aborter = new AbortController();
    const binding = await this.vault.connect(hub, pair.origin, previous?.generation);
    if (previous) sessionStorage.removeItem(this.key + "." + previous.generation);
    this.remote = remote;
    if (pair.token) sessionStorage.setItem(this.key + "." + binding.generation, pair.token);
    this.set({ phase: "syncing", binding });
    await this.now();
  }
  async detach() {
    const binding = this.state.binding;
    if (!binding) return;
    clearTimeout(this.timer);
    this.aborter.abort();
    this.stopWatching();
    this.catchUp = 0;
    await this.task;
    await this.vault.disconnect(binding.generation);
    this.remote = undefined;
    sessionStorage.removeItem(this.key + "." + binding.generation);
    this.aborter = new AbortController();
    this.set({ phase: "private" });
  }
  async config(value?: Preferences) {
    const { binding } = this.state;
    if (!binding || binding.hub.hosted) throw new Failure("Connect a local hub first.", 409);
    return new Api(this.pair(binding), this.aborter.signal, { vault: this.vault, binding }).config(
      value,
    );
  }
  now() {
    clearTimeout(this.timer);
    const { binding } = this.state;
    if (!binding || this.aborter.signal.aborted || (binding.hub.hosted && !this.remote))
      return Promise.resolve();
    if (this.task) return this.task;
    const generation = binding.generation,
      signal = this.aborter.signal;
    const run = async () => {
      if (document.hidden && !this.dirty) return;
      const remote = this.remote ?? localRemote(binding.hub, this.pair(binding));
      this.dirty = false;
      const delay = window.setTimeout(() => {
        if (!signal.aborted) this.set({ ...this.state, phase: "syncing", message: undefined });
      }, 350);
      try {
        const cycle = () => remote.exchange(this.vault, generation, signal);
        const result = navigator.locks
          ? await navigator.locks.request("damai.exchange." + this.vault.key, { signal }, cycle)
          : await cycle();
        this.failures = 0;
        if (!signal.aborted) {
          this.set({ phase: "saved", binding: result, last: Date.now() });
          if (remote.watchAgents && !document.hidden) {
            remote.watchAgents(this.agents, this.changed);
          } else if (remote.watch && !document.hidden) {
            this.unwatch ??= remote.watch(this.changed);
          } else this.stopWatching();
        }
      } finally {
        clearTimeout(delay);
      }
    };
    this.task = run()
      .catch((error: unknown) => {
        if (signal.aborted) return;
        this.stopWatching();
        this.failures++;
        const offline = error instanceof TypeError || !navigator.onLine;
        const locked =
          error instanceof RemoteLocked ||
          (error instanceof Failure && (error.status === 409 || error.status === 403));
        this.set({
          ...this.state,
          phase: locked ? "locked" : offline ? "offline" : "error",
          message: offline
            ? "Changes are saved on this device."
            : error instanceof Error
              ? error.message
              : "Could not sync.",
        });
      })
      .finally(() => {
        this.task = undefined;
        const behind = this.catchUp > (this.state.binding?.cursor ?? 0);
        this.catchUp = 0;
        if (!signal.aborted && (!document.hidden || this.dirty))
          this.schedule(
            this.failures
              ? Math.min(60_000, 1500 * 2 ** this.failures)
              : behind
                ? 0
                : this.dirty
                  ? 90
                  : this.unwatch
                    ? 60_000
                    : 2500,
          );
      });
    return this.task;
  }
}
