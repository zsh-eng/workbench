import type { Row } from "@zsh-eng/local-sync/opfs";

// Runs in the page. Synthetic shapes only. Do not use a production profile.
export async function scaleInPage({
  model,
  total,
}: {
  model: "reader" | "spaced";
  total: number;
}) {
  const clock = () => performance.now();
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(crypto.randomUUID(), 1);
    request.onupgradeneeded = () =>
      request.result.createObjectStore("rows", { keyPath: "key" });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  function done(tx: IDBTransaction) {
    return new Promise<void>((resolve, reject) => {
      tx.oncomplete = () => resolve();
      tx.onabort = () => reject(tx.error);
    });
  }
  const table = model === "reader" ? "books" : "operations";
  const prefix = '["' + table + '","';
  const priority = Math.floor(total * (model === "reader" ? 0.01 : 0.1));
  const key = (i: number) =>
    JSON.stringify([
      i < priority
        ? table
        : model === "reader"
          ? "highlights"
          : "reviewLogOperations",
      String(i).padStart(12, "0"),
    ]);
  function row(i: number): Row {
    const size = i < priority ? 700 : model === "reader" ? 400 : 128;
    const isDeleted = i % 101 === 100;
    return {
      key: key(i),
      value: isDeleted ? "" : JSON.stringify({ id: i, text: "x".repeat(size) }),
      schemaVersion: 1,
      deviceId: "other",
      serverSeq: i + 1,
      isDeleted,
      hlc: { wallTimeMs: 1000, counter: i },
    };
  }
  const writes: number[] = [];
  let wireBytes = 0;
  const encoder = new TextEncoder();
  for (let offset = 0; offset < total; offset += 500) {
    const records = Array.from({ length: 500 }, (_, j) => row(offset + j));
    wireBytes += encoder.encode(JSON.stringify(records)).length;
    const start = clock();
    await window.run({ op: "receive", records });
    writes.push(clock() - start);
    const tx = db.transaction("rows", "readwrite");
    const store = tx.objectStore("rows");
    for (const record of records) store.put(record);
    await done(tx);
  }
  const idbRead = async (keys: string[]) => {
    const tx = db.transaction("rows");
    const store = tx.objectStore("rows");
    const requests = keys.map((k) => store.get(k));
    await done(tx);
    return requests.map((r) => r.result as Row);
  };
  const idbScan = async () => {
    const tx = db.transaction("rows");
    const req = tx
      .objectStore("rows")
      .getAll(IDBKeyRange.bound(prefix, prefix + "\uffff"), 500);
    await done(tx);
    return req.result as Row[];
  };
  const scan = () => window.run({ op: "scan", prefix, limit: 500 });
  function verify(a: Row[], b: Row[]) {
    if (
      a.length !== b.length ||
      a.some(
        (v, i) =>
          v.key !== b[i]!.key ||
          v.value !== b[i]!.value ||
          v.serverSeq !== b[i]!.serverSeq ||
          v.deviceId !== b[i]!.deviceId ||
          v.isDeleted !== b[i]!.isDeleted ||
          v.schemaVersion !== b[i]!.schemaVersion ||
          v.hlc.wallTimeMs !== b[i]!.hlc.wallTimeMs ||
          v.hlc.counter !== b[i]!.hlc.counter,
      )
    )
      throw new Error("Mismatched values");
  }
  const first = await idbScan();
  if (first.length !== 500) throw Error("Missing first page");
  const url = "/index.js";
  const { connect, bind } = await import(url);
  async function reopen() {
    window.closeWorker();
    const start = clock();
    const { db, close } = connect(new Worker("/entry.js", { type: "module" }));
    window.db = db;
    window.closeWorker = close;
    const { profile } = window.stream;
    const lease = await db({ op: "join", profile });
    window.run = bind(db, { ...window.stream, ...lease });
    const ready = clock() - start;
    const stats = await window.run({ op: "stats" });
    const metadata = clock() - start;
    const values = await scan();
    const useful = clock() - start;
    verify(first, values);
    if (stats.rows + stats.tombstones !== total) throw Error("Wrong row count");
    return { ready, metadata, useful, bytes: stats.fileBytes };
  }
  async function reads() {
    const trials = [];
    let next = 0;
    // 7919 is coprime with both dataset sizes. No point key repeats
    // across first passes. The immediate repeat measures the warm cache.
    for (const n of [0, 1, 500, 4096]) {
      const idb: number[] = [],
        opfs: number[] = [],
        repeat: number[] = [];
      for (let t = 0; t < 6; t++) {
        const keys = Array.from({ length: n }, (_, i) =>
          key(((next + i) * 7919) % total),
        );
        next += n;
        const left = async () => {
          const start = clock();
          const rows = n ? await idbRead(keys) : await idbScan();
          idb.push(clock() - start);
          return rows;
        };
        const right = async (times: number[]) => {
          const start = clock();
          const rows = n
            ? await window.run({ op: "read", keys })
            : await scan();
          times.push(clock() - start);
          return rows;
        };
        const a = t % 2 ? await left() : await right(opfs);
        const b = t % 2 ? await right(opfs) : await left();
        verify(a, b);
        verify(a, await right(repeat));
      }
      trials.push({ n, idb, opfs, repeat });
    }
    return trials;
  }
  const logOpen = [];
  for (let i = 0; i < 3; i++) logOpen.push(await reopen());
  const inMemory = await reads();
  const start = clock();
  const compact = await window.db({ op: "compact", stream: window.stream });
  const compactMs = clock() - start;
  const indexedOpen = [];
  for (let i = 0; i < 5; i++) indexedOpen.push(await reopen());
  const indexed = await reads();
  // Fixed cost of worker messaging, profile lock, generation check and
  // handle lifecycle. No values are fetched or copied in this control.
  const emptyRead = [];
  for (let t = 0; t < 6; t++) {
    const t0 = clock();
    for (let i = 0; i < 16; i++) await window.run({ op: "read", keys: [] });
    emptyRead.push((clock() - t0) / 16);
  }
  const sparse = Array.from({ length: 50 }, (_, i) => ({
    key: key(priority + i * 17),
    value: "changed",
  }));
  await window.run({ op: "edit", edits: sparse, now: 2000 });
  const tailOpen = await reopen();
  const outboxStart = clock();
  const pending = await window.run({ op: "pending" });
  const outboxMs = clock() - outboxStart;
  if (pending.length !== 50 || pending.some((c) => c.value !== "changed"))
    throw Error("Lost outbox");
  const hotEdits = [];
  for (let i = 0; i < 32; i++) {
    const before = clock();
    await window.run({
      op: "edit",
      now: 2001,
      edits: [{ key: key(priority), value: "progress" + i }],
    });
    hotEdits.push(clock() - before);
  }
  db.close();
  return {
    model,
    total,
    priority,
    wireBytes,
    writes,
    inMemory,
    logOpen,
    compact,
    compactMs,
    indexedOpen,
    indexed,
    emptyRead,
    tailOpen,
    outboxMs,
    hotEdits,
  };
}
