import { afterEach, expect, test, vi } from "vite-plus/test";
import { appendFile, mkdir, mkdtemp, readFile, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import * as sessions from "../../src/host/session-usage";
import { createUsageReport } from "../../src/host/usage-report";

const homes: string[] = [];
afterEach(async () => {
  for (const home of homes.splice(0)) await rm(home, { recursive: true, force: true });
});
const today = "2026-11-01";
const next = "2026-11-02";
const at = (hour: number, minute = 0) => new Date(2026, 10, 1, hour, minute).toISOString();
const line = (type: string, payload: object, timestamp = at(10)) =>
  JSON.stringify({ timestamp, type, payload }) + "\n";
const context = line("turn_context", { model: "gpt-6.2-sol", text: "secret prompt" });
const tokens = (n: number) => ({
  input_tokens: n * 10,
  cached_input_tokens: n * 2,
  output_tokens: n,
  total_tokens: n * 11,
});
const record = (id: string, n: number, timestamp = at(10), total = n) =>
  line(
    "token_usage_record",
    { response_id: id, usage: tokens(n), thread_token_usage: tokens(total) },
    timestamp,
  );
const count = (n: number, timestamp = at(10)) =>
  line("event_msg", { type: "token_count", info: { total_token_usage: tokens(n) } }, timestamp);
async function fixture() {
  const home = await mkdtemp(join(tmpdir(), "hourly-med-"));
  homes.push(home);
  const folder = join(home, ".codex", "sessions", "2026", "11", "01");
  await mkdir(folder, { recursive: true });
  const cachePath = join(home, "usage-hours.json");
  const file = join(folder, "rollout-private.jsonl");
  let now = Date.parse(at(12));
  const open = () => createUsageReport({ home: () => home, cachePath, now: () => now });
  const cache = async () => JSON.parse(await readFile(cachePath, "utf8"));
  const save = async (path: string, data: string | Buffer, append = false) => {
    if (append) await appendFile(path, data);
    else await writeFile(path, data);
    await utimes(path, new Date(now), new Date(now));
  };
  return {
    file,
    folder,
    open,
    save,
    cache,
    cachePath,
    tomorrow: () => {
      now = new Date(2026, 10, 2, 10).getTime();
    },
  };
}

test("hourly checkpoints survive a restart, a new hour, a corrected total and midnight", async () => {
  const { file, open, save, cache, cachePath, tomorrow } = await fixture();
  await save(file, context + record("private-one", 3) + record("private-two", 4, at(10, 50), 7));
  const read = () => open().report(today, today);
  expect(await read()).toMatchObject({ files: 1, rows: [{ requests: 2, output: 7 }] });
  expect(await read()).toMatchObject({ files: 0, rows: [{ requests: 2, output: 7 }] });
  expect((await cache()).active[0].hours).toMatchObject([{ requests: 2, output: 7 }]);
  expect(await readFile(cachePath, "utf8")).not.toMatch(/private-|secret prompt|\.codex|\.jsonl/);
  await save(file, record("three", 5, at(11), 12), true);
  expect(await read()).toMatchObject({
    files: 1,
    rows: [{ requests: 3, output: 12, model: "gpt-6.2-sol" }],
  });
  expect((await cache()).active[0].hours).toMatchObject([{ output: 7 }, { output: 5 }]);
  await save(file, count(14, at(11, 29)), true);
  expect((await read()).rows[0]).toMatchObject({ requests: 4, output: 14 });
  await save(file, record("four", 1, at(11, 30), 14), true);
  expect((await read()).rows[0]).toMatchObject({ requests: 4, output: 13 });
  tomorrow();
  await save(file, record("five", 8, new Date(2026, 10, 2, 8).toISOString(), 22), true);
  expect((await open().report(today, next)).rows).toMatchObject([{ output: 13 }, { output: 8 }]);
  expect((await cache()).rows).toMatchObject([{ output: 7 }, { output: 6 }]);
  expect((await cache()).active[0].keys).toHaveLength(5);
  expect((await read()).files).toBe(0);
});

test("a same-path rewrite that grows beyond the last cursor discards the replaced usage", async () => {
  const { file, open, save } = await fixture();
  const host = open();
  await save(file, context + record("old", 2));
  await host.report(today, today);
  await save(file, context + record("new", 4) + record("last", 8));
  expect((await host.report(today, today)).rows).toMatchObject([{ requests: 2, output: 12 }]);
  await save(file, context + record("replacement", 1));
  expect((await open().report(today, today)).rows).toMatchObject([{ requests: 1, output: 1 }]);
  await rm(file);
  expect((await open().report(today, today)).rows).toEqual([]);
});

test("a growing parent, copied prefix, and compressed archive never multiply response IDs", async () => {
  const { file, folder, open, save } = await fixture();
  const prefix = context + record("shared", 4);
  const read = () => open().report(today, today);
  await save(file, prefix);
  await read();
  await save(file, record("p", 2), true);
  const fork = join(folder, "rollout-fork.jsonl");
  await save(fork, prefix + record("fork", 7));
  const archive = file + ".zst";
  await save(archive, zstdCompressSync(prefix + record("p", 2)));
  expect((await read()).rows).toMatchObject([{ requests: 3, output: 13 }]);
  expect((await read()).files).toBe(0);
  await rm(file);
  expect((await read()).rows).toMatchObject([{ requests: 3, output: 13 }]);
  await rm(fork);
  expect((await read()).rows).toMatchObject([{ requests: 2, output: 6 }]);
});

test("a compressed file with a large media line and no final newline uses the normal token parser", async () => {
  const { file, open, save } = await fixture();
  const data =
    context +
    line("response_item", { text: "x".repeat(1024 * 1024) }) +
    record("last", 5).trimEnd();
  await save(file + ".zst", zstdCompressSync(data));
  const read = () => open().report(today, today);
  expect(await read()).toMatchObject({ files: 1, rows: [{ output: 5, input: 40, cacheRead: 10 }] });
  expect((await read()).files).toBe(0);
});

test("a damaged archive does not seal a partial day", async () => {
  const { file, open, save, tomorrow } = await fixture();
  const archive = file + ".zst";
  await save(archive, "broken");
  await save(file, context + record("valid", 1));
  tomorrow();
  const host = open();
  expect(await host.report(today, today)).toMatchObject({ files: 1, incomplete: true });
  expect(await host.report(today, today)).toMatchObject({
    files: 0,
    incomplete: true,
    rows: [{ output: 1 }],
  });
  await save(archive, zstdCompressSync(context + record("recover", 7)));
  expect(await host.report(today, today)).toMatchObject({ files: 1, rows: [{ output: 8 }] });
  expect(await open().report(today, today)).toMatchObject({ files: 0, rows: [{ output: 8 }] });
});

test("a clock change keeps both elapsed hours even when wall-clock labels repeat", async () => {
  const { file, open, save, cache } = await fixture();
  // America/New_York repeats 01:30 here. In other zones these are still two distinct hours.
  await save(
    file,
    context +
      record("early", 1, "2026-11-01T05:30:00Z") +
      record("late", 2, "2026-11-01T06:30:00Z"),
  );
  await open().report("2026-10-31", today);
  const data = await cache();
  const hours = [...data.rows, ...data.active.flatMap((a: { hours: unknown[] }) => a.hours)];
  expect(hours).toHaveLength(2);
  expect(hours[1].hour - hours[0].hour).toBe(3600000);
});

test("a delayed final block after a midnight refresh cannot bill the same request twice", async () => {
  const { file, open, save, tomorrow, cachePath } = await fixture();
  const path = join(cachePath, "..", ".claude", "projects", "demo");
  await mkdir(path, { recursive: true });
  const claude = join(path, "demo.jsonl");
  const block = (timestamp: string, output_tokens: number) =>
    JSON.stringify({
      timestamp,
      type: "assistant",
      message: {
        model: "claude-sonnet-4-6",
        id: "shared",
        usage: { input_tokens: 1, output_tokens },
      },
    }) + "\n";
  await save(claude, block(at(23, 59), 2));
  await save(file, context + count(3));
  await open().report(today, today);
  tomorrow();
  const after = new Date(2026, 10, 2, 0, 1).toISOString();
  await save(claude, "{}\n", true);
  await save(file, context, true);
  await open().report(today, next);
  await save(claude, block(after, 7), true);
  await save(file, record("settled", 3, after), true);
  expect((await open().report(next, next)).rows).toEqual([]);
  expect(
    (await open().report(today, today)).rows.map((r) => r.output).sort((a, b) => a - b),
  ).toEqual([2, 3]);
});

test("a partial line delays sealing but does not discard other files", async () => {
  const { file, folder, open, save } = await fixture();
  await save(file, context + record("a", 1));
  const b = join(folder, "second.jsonl");
  const line = record("b", 3);
  await save(b, context + line.slice(0, 25));
  const host = open();
  expect(await host.report(today, today)).toMatchObject({
    incomplete: true,
    rows: [{ output: 1 }],
  });
  await save(b, line.slice(25), true);
  expect(await host.report(today, today)).toMatchObject({ files: 1, rows: [{ output: 4 }] });
  expect((await open().report(today, today)).files).toBe(0);
});

test("a growing fork reads from its checkpoint until its source goes away", async () => {
  const { file, folder, save, open } = await fixture();
  const fork = join(folder, "fork.jsonl");
  const prefix = context + record("shared", 4);
  const base = prefix + record("fork", 1);
  const report = () => open().report(today, today);
  await save(file, prefix);
  await report();
  await save(fork, base);
  expect((await report()).rows).toMatchObject([{ output: 5 }]);
  const read = sessions.readMore;
  const offsets: number[] = [];
  const spy = vi.spyOn(sessions, "readMore").mockImplementation((...args) => {
    if (args[1] === fork) offsets.push(args[2].offset);
    return read(...args);
  });
  try {
    await save(fork, record("another", 3), true);
    expect((await report()).rows).toMatchObject([{ output: 8 }]);
    expect(offsets).toEqual([Buffer.byteLength(base)]);
    await rm(file);
    expect((await report()).rows).toMatchObject([{ output: 8 }]);
    expect(offsets).toEqual([Buffer.byteLength(base), 0]);
  } finally {
    spy.mockRestore();
  }
});
