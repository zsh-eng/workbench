import { bind, connect, compact } from "@zsh-eng/local-sync/opfs";
const worker = () => new Worker("./worker.js", { type: "module" });
const profile = {
  app: "mobile-test",
  origin: location.origin,
  owner: { kind: "account" as const, id: "fixture" },
};
const total = 100_000;
const root = document.body;
async function run() {
  const initial = performance.now();
  const { db, close } = connect(worker());
  try {
    const saved = sessionStorage.getItem("run");
    const lease = await db(
      saved
        ? { op: "join", profile }
        : { op: "activate", profile, expected: 0 },
    );
    const stream = { ...lease, namespace: "library", epoch: "test" };
    const store = bind(db, stream);
    if (saved) {
      const first = await store({ op: "scan", prefix: "books/", limit: 500 });
      const firstMs = performance.now() - initial;
      const summary = await store({ op: "stats" });
      const [change] = await store({ op: "pending" });
      const prior = JSON.parse(saved);
      if (
        first.length !== 500 ||
        first[0]?.value !== "book 0" ||
        summary.rows !== total + 1 ||
        summary.pending !== 1 ||
        summary.cursor !== total ||
        change?.value !== String(prior.edits)
      )
        throw Error("Incorrect recovery after navigation");
      return { ...prior, firstMs, rows: summary.rows, cursor: summary.cursor };
    }
    const start = performance.now();
    for (let i = 0; i < total; i += 500) {
      const records = Array.from({ length: 500 }, (_, j) => {
        const n = i + j;
        return {
          key: (n < 500 ? "books/" : "history/") + n,
          serverSeq: n + 1,
          value: n < 500 ? "book " + n : "x".repeat(384),
          hlc: { wallTimeMs: n, counter: 0 },
          schemaVersion: 1,
          isDeleted: false,
          deviceId: "phone",
        };
      });
      await store({ op: "receive", records, resumeCursor: i + 500 });
      if (i % 10000 === 0) root.textContent = "Restoring " + i / 1000 + "%";
    }
    await store({ op: "checkpoint", cursor: total });
    const applyMs = performance.now() - start;
    let done = false;
    const t = performance.now();
    const job = compact(worker, stream).finally(() => {
      done = true;
    });
    root.textContent = "Compacting with concurrent edits";
    const times: number[] = [];
    while (!done) {
      const now = performance.now();
      await store({
        op: "edit",
        edits: [{ key: "position", value: String(times.length + 1) }],
        now: total,
      });
      times.push(performance.now() - now);
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    const result = await job;
    if (!result.tailFrames) throw Error("No interleaving");
    times.sort((a, b) => a - b);
    sessionStorage.setItem(
      "run",
      JSON.stringify({
        total,
        applyMs,
        ...result,
        compactMs: performance.now() - t,
        edits: times.length,
        p50: times[Math.floor(times.length / 2)],
        p99: times[Math.floor(times.length * 0.99)],
        worst: times.at(-1),
      }),
    );
    location.reload();
  } finally {
    close();
  }
}
async function report(value: unknown) {
  root.textContent = JSON.stringify(value);
  await fetch("./result", { method: "POST", body: JSON.stringify(value) });
}
run()
  .then((value) => value && report(value))
  .catch((error) => report({ error: String(error), phase: root.textContent }));
