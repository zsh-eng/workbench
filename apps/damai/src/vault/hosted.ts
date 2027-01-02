import { mergeEntries, openNote, parseMetadata, pack, sha, unpack, validateEntry } from "./records";
import { account, watch, workbenchOrigin } from "./hosted-auth";
import { RemoteLocked, type Remote } from "./remote";
import type { Entry, Hub } from "./types";
import type { Binding, Vault } from "./store";

export { signInUrl } from "./hosted-auth";

type Packet = { id: string; data: string };
type Content = { entry: Entry; delta?: string; blobs?: string[]; blobId?: string };
type Manifest = { generation: string; id: string; blobs: string[] };
type Upload = { token: string; generation: string; packet: Packet; version?: string };
type Receipt = { generation: string; version?: string };
const encoder = new TextEncoder();
const json = (value: unknown) => encoder.encode(JSON.stringify(value));
const parse = (bytes: Uint8Array) =>
  JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
const chunkSize = 8 * 1024 * 1024;
class BlockedFile extends Error {}
const maxBytes = 128 * 1024 * 1024;
const keyCheck = "Damai vault key v1";
const pendingKey = (id: string) => "encrypted-pending:" + id;
const assetKey = (digest: string) => "encrypted-asset:" + digest;
const vectorKey = (id: string) => "encrypted-base:" + id;
export const newVaultKey = () => pack(crypto.getRandomValues(new Uint8Array(32)));

export async function encodeChange(entry: Entry, version?: string) {
  if (!entry.snapshot) return { content: { entry }, version: undefined };
  const note = await openNote(entry);
  const current = note.doc.version();
  try {
    const next = pack(current.encode());
    if (version) {
      const base = note.decodeVersion(version);
      try {
        const order = current.compare(base);
        if (order !== undefined && order >= 0) {
          const delta = pack(note.doc.export({ mode: "update", from: base }));
          return {
            content: { entry: { ...entry, text: "", snapshot: undefined }, delta },
            version: next,
          };
        }
      } finally {
        base.free();
      }
    }
    return { content: { entry }, version: next };
  } finally {
    current.free();
    note.close();
  }
}

// Import a contiguous run of updates in one Loro document. A page can
// contain full snapshots from other writers between runs. Fold their
// metadata independently, and never apply an update without its dependencies.
export async function foldChanges(changes: Content[], base?: Entry) {
  // A concurrent snapshot at the start of this page may not descend
  // from the prior page. A later delta can still depend on that prior state.
  let row = changes.some((change) => change.delta !== undefined) ? base : undefined;
  for (let i = 0; i < changes.length;) {
    const change = changes[i];
    if (change.delta === undefined) {
      const entry = await validateEntry(change.entry);
      row = row ? await mergeEntries(row, entry) : entry;
      i++;
      continue;
    }
    if (!row?.snapshot) throw Error("Missing note history.");
    const note = await openNote(row);
    try {
      // Only metadata participates in this merge. The Loro document
      // above already contains the base, including concurrent local edits.
      let merged: Entry = { ...row, text: "", snapshot: undefined };
      do {
        const incoming = changes[i++];
        const meta = parseMetadata(incoming.entry);
        if (meta.kind !== "note" || meta.text || meta.asset || meta.snapshot !== undefined)
          throw Error("Invalid note update.");
        merged = await mergeEntries(merged, meta);
        if (note.doc.import(unpack(incoming.delta!)).pending?.size)
          throw Error("Incomplete note update.");
      } while (i < changes.length && changes[i].delta !== undefined);
      row = {
        ...merged,
        text: note.text.toString(),
        snapshot: pack(note.doc.export({ mode: "snapshot" })),
      };
      if (row.text.includes("\r") || !row.text.isWellFormed()) throw Error("Invalid merged text.");
    } finally {
      note.close();
    }
  }
  if (!row) throw Error("Missing encrypted record.");
  return row;
}

// The server only sees random message IDs, encrypted envelopes and digests
// of encrypted chunks. Scope every ciphertext to this vault, type and slot.
class Hosted implements Remote {
  private reconciled?: string;
  constructor(
    readonly origin: string,
    readonly hub: Hub,
    private key: CryptoKey,
    private url: string,
  ) {}
  watch(changed: (high: number) => void) {
    return watch(this.origin, this.hub, changed);
  }
  private async seal(slot: string, bytes: Uint8Array<ArrayBuffer>) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const encrypted = await crypto.subtle.encrypt(
      { name: "AES-GCM", iv, additionalData: this.context(slot) },
      this.key,
      bytes,
    );
    const result = new Uint8Array(iv.length + encrypted.byteLength);
    result.set(iv);
    result.set(new Uint8Array(encrypted), iv.length);
    return result;
  }
  private context(slot: string) {
    return json([
      "damai",
      1,
      this.origin,
      this.hub.hosted?.userId,
      this.hub.hosted?.slug,
      this.hub.id,
      slot,
    ]);
  }
  private async open(slot: string, data: Uint8Array<ArrayBuffer>) {
    try {
      return new Uint8Array(
        await crypto.subtle.decrypt(
          {
            name: "AES-GCM",
            iv: data.subarray(0, 12),
            additionalData: this.context(slot),
          },
          this.key,
          data.subarray(12),
        ),
      );
    } catch {
      throw new RemoteLocked(
        "Wrong vault key or damaged encrypted data. No progress was acknowledged for this page.",
      );
    }
  }
  async verify(value: string) {
    if (parse(await this.open("key", unpack(value))) !== keyCheck)
      throw new RemoteLocked("Check the vault key.");
  }
  private async request(signal: AbortSignal, route: string, method = "GET", body?: BodyInit) {
    const response = await fetch(this.url + route, {
      method,
      body,
      credentials: "include",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(90_000)]),
      headers: {
        "X-Damai-Hub": this.hub.id,
        ...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
      },
    });
    if ([401, 403, 409].includes(response.status))
      throw new RemoteLocked("Check your Workbench account and vault connection.");
    if (!response.ok) throw Error("Workbench sync failed (" + response.status + ").");
    return response;
  }
  async initialize(signal: AbortSignal) {
    const data = pack(await this.seal("key", json(keyCheck)));
    const check = await (await this.request(signal, "key", "PUT", JSON.stringify({ data }))).json();
    await this.verify(check.data);
  }
  private async upload(
    signal: AbortSignal,
    slot: string,
    file: Blob,
    current: () => Promise<Binding>,
  ) {
    if (file.size > maxBytes) throw new BlockedFile("exceeds the encrypted transfer limit");
    const hashes: string[] = [];
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const data = await this.seal(
        slot + "/" + hashes.length,
        new Uint8Array(await file.slice(offset, offset + chunkSize).arrayBuffer()),
      );
      const digest = await sha(data.buffer);
      await current();
      const result = await (await this.request(signal, "blob/" + digest, "PUT", data)).json();
      if (result.ok !== true) throw Error("Unconfirmed encrypted chunk.");
      hashes.push(digest);
    }
    return hashes;
  }
  private async download(signal: AbortSignal, slot: string, hashes: string[]) {
    if (!Array.isArray(hashes) || hashes.length > maxBytes / chunkSize)
      throw Error("Invalid encrypted file.");
    const bytes: Uint8Array<ArrayBuffer>[] = [];
    for (const digest of hashes) {
      if (!/^[a-f0-9]{64}$/.test(digest)) throw Error("Invalid chunk digest.");
      const ciphertext = await (await this.request(signal, "blob/" + digest)).arrayBuffer();
      if (ciphertext.byteLength > chunkSize + 28 || (await sha(ciphertext)) !== digest)
        throw Error("Corrupt encrypted chunk.");
      bytes.push(await this.open(slot + "/" + bytes.length, new Uint8Array(ciphertext)));
    }
    return new Blob(bytes);
  }
  private async read(signal: AbortSignal, { id, data }: Packet) {
    const payload = await this.open("record/" + id, unpack(data));
    const message = parse(payload);
    return (
      message.chunks
        ? parse(
            new Uint8Array(
              await (await this.download(signal, "large/" + id, message.chunks)).arrayBuffer(),
            ),
          )
        : message
    ) as Content;
  }
  private async pull(vault: Vault, binding: Binding, signal: AbortSignal) {
    for (;;) {
      const page = await (await this.request(signal, "changes?after=" + binding.cursor)).json();
      if (
        !Array.isArray(page.items) ||
        page.items.length > 100 ||
        typeof page.more !== "boolean" ||
        !Number.isSafeInteger(page.cursor) ||
        page.cursor !== binding.cursor + page.items.length ||
        (!page.items.length && page.more)
      )
        throw Error("Invalid encrypted change page.");
      if (!page.items.length) return;
      const grouped = new Map<string, Content[]>();
      let weight = 0,
        count = 0;
      // A small encrypted pointer can expand into a very large note. Commit
      // bounded prefixes and move the cursor with each durable prefix.
      const flush = async () => {
        if (!count) return;
        const rows: Entry[] = [];
        const bases = [...grouped]
          .filter(([, group]) => group.some((m) => m.delta !== undefined))
          .map(([id]) => id);
        if (bases.length) await vault.refresh(bases);
        for (const [id, messages] of grouped)
          rows.push(await foldChanges(messages, vault.entries.get(id)));
        const after = binding.cursor + count;
        await vault.commit(rows, {
          origin: "pull",
          position: { generation: binding.generation, before: binding.cursor, after },
        });
        binding.cursor = after;
        grouped.clear();
        weight = count = 0;
      };
      // Group by file without changing the order within each history.
      for (const packet of page.items as Packet[]) {
        const message = await this.read(signal, packet);
        const { id, asset } = message.entry;
        if (asset && !(await vault.has(asset.digest))) {
          const slot = message.blobId ?? packet.id;
          const file = await this.download(signal, "asset/" + slot, message.blobs!);
          if (file.size !== asset.size || (await sha(await file.arrayBuffer())) !== asset.digest)
            throw Error("Incomplete attachment.");
          await vault.cacheObject(asset.digest, file);
          await vault.setMeta(assetKey(asset.digest), {
            generation: binding.generation,
            id: slot,
            blobs: message.blobs,
          });
        }
        const group = grouped.get(id) ?? [];
        group.push(message);
        grouped.set(id, group);
        count++;
        const base = group.length === 1 ? vault.entries.get(id) : undefined;
        weight +=
          (message.delta?.length ?? 0) +
          message.entry.text.length +
          (message.entry.snapshot?.length ?? 0) +
          (base?.snapshot?.length ?? 0) +
          (base?.text.length ?? 0);
        if (weight >= 4 * 1024 * 1024) await flush();
      }
      await flush();
      if (!page.more) return;
    }
  }
  private async prepare(
    vault: Vault,
    generation: string,
    signal: AbortSignal,
    entry: Entry,
    token: string,
    current: () => Promise<Binding>,
  ) {
    const slot = pendingKey(entry.id);
    const previous = await vault.meta<Upload>(slot);
    if (previous?.token === token && previous.generation === generation) return previous;
    const receipt = await vault.meta<Receipt>(vectorKey(entry.id));
    const { content, version } = await encodeChange(
      entry,
      receipt?.generation === generation ? receipt.version : undefined,
    );
    const id = crypto.randomUUID();
    const message: Content = content;
    if (entry.asset) {
      // Chunks are immutable and scoped to this key and vault generation.
      // Renames, Trash and additional paths only need a fresh envelope.
      const key = assetKey(entry.asset.digest);
      const existing = await vault.meta<Manifest>(key);
      if (existing?.generation === generation) {
        message.blobId = existing.id;
        message.blobs = existing.blobs;
      } else {
        const blob = await vault.object(entry.asset.digest);
        if (
          !blob ||
          blob.size !== entry.asset.size ||
          (await sha(await blob.arrayBuffer())) !== entry.asset.digest
        )
          throw new BlockedFile("is missing or damaged");
        message.blobs = await this.upload(signal, "asset/" + id, blob, current);
        await vault.setMeta(key, { generation, id, blobs: message.blobs });
      }
    }
    let payload = json(message);
    if (payload.length > 180 * 1024)
      payload = json({
        chunks: await this.upload(signal, "large/" + id, new Blob([payload]), current),
      });
    const data = pack(await this.seal("record/" + id, payload));
    // Persist exact ciphertext before POST. If the response is lost, replay
    // the same ID and bytes, never encrypt different data with a reused IV.
    const ready: Upload = { token, generation, packet: { id, data }, version };
    await vault.setMeta(slot, ready);
    return ready;
  }
  async exchange(vault: Vault, generation: string, signal: AbortSignal) {
    const current = async () => {
      const binding = await vault.binding();
      if (
        binding?.generation !== generation ||
        binding.origin !== this.origin ||
        binding.hub.id !== this.hub.id
      )
        throw new RemoteLocked("Vault connection changed.");
      return binding;
    };
    const binding = await current();
    // Reconcile a new session before publishing anything. In a warm
    // session a delta depends only on the writer's last durable receipt.
    // We can send first and consume both writers' envelopes in one pull.
    const cold = this.reconciled !== generation;
    this.reconciled = undefined;
    if (cold) await this.pull(vault, binding, signal);
    let sent = false;
    let after: string | undefined, blocked: string | undefined;
    for (;;) {
      const rows = await vault.queued(generation, 64, after);
      if (!rows.length) break;
      const batch: Upload[] = [];
      const included: typeof rows = [];
      let size = 0;
      for (const row of rows) {
        let item: Upload;
        try {
          item = await this.prepare(vault, generation, signal, row.entry, row.token, current);
        } catch (error) {
          if (!(error instanceof BlockedFile)) throw error;
          after = row.id;
          blocked ??= row.entry.path + " " + error.message + ". Its changes remain on this device.";
          continue;
        }
        size += item.packet.data.length + 100;
        if (size > 2 * 1024 * 1024 - 512) break;
        batch.push(item);
        included.push(row);
      }
      if (!batch.length) continue;
      await current();
      const result = await (
        await this.request(
          signal,
          "changes",
          "POST",
          JSON.stringify({ items: batch.map((b) => b.packet) }),
        )
      ).json();
      if (result.ok !== true) throw Error("Missing upload receipt.");
      await vault.acknowledge(
        generation,
        included.map(({ id, token }, i) => ({
          id,
          token,
          metadata: {
            set: vectorKey(id),
            value: { generation, version: batch[i].version },
            remove: pendingKey(id),
          },
        })),
      );
      sent = true;
    }
    if (sent || !cold) await this.pull(vault, binding, signal);
    this.reconciled = generation;
    if (blocked) throw Error(blocked);
    return binding;
  }
}

export async function reviewHosted(
  origin: string,
  slug: string,
  secret: string,
  signal: AbortSignal,
) {
  origin = workbenchOrigin(origin);
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(slug))
    throw Error("Use a short vault name with letters, numbers, hyphens or underscores.");
  const user = await account(origin, signal);
  if (!user) throw Error("Sign in to Workbench first.");
  const url = origin + "/api/damai/" + slug + "/";
  const response = await fetch(url + "hub", {
    credentials: "include",
    redirect: "error",
    cache: "no-store",
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
  });
  if (!response.ok) throw Error("Cannot find this Workbench vault.");
  const info = await response.json();
  if (!info.id || info.userId !== user.userId || (!info.key && info.head !== 0))
    throw Error("Account or vault changed.");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(secret.trim()))
    throw Error("Enter the generated 32-byte vault key.");
  const key = await crypto.subtle.importKey("raw", unpack(secret.trim()), "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const hub = {
    id: info.id,
    label: slug + " · " + user.email,
    hosted: { userId: user.userId, slug },
  };
  const remote = new Hosted(origin, hub, key, url);
  if (info.key !== undefined) await remote.verify(info.key);
  return { hub, pair: { origin }, remote };
}
