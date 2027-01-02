import { strict as assert } from "node:assert";
import { performance } from "node:perf_hooks";
import { encodeChange, foldChanges } from "../src/vault/hosted";
import { changeText, mergeEntries, newNote } from "../src/vault/records";
import type { Entry } from "../src/vault/types";

const note = Array.from(
  { length: 2500 },
  (_, n) => "## Reading " + n + " · Notebook\nA line of text.\n",
).join("");
const first = await changeText(newNote("Book.md", "", "desk"), note, "desk");
const messages = [await encodeChange(first)];
let current = first;
for (let i = 1; i <= 64; i++) {
  current = await changeText(current, current.text + "a", "desk", 1000 * i);
  messages.push(await encodeChange(current, messages.at(-1)?.version));
}
const payload = messages.map((m) => m.content);
const bytes = (x: unknown) => Buffer.byteLength(JSON.stringify(x));
const replay = async () => {
  let row: Entry | undefined;
  for (const change of payload) {
    const next = await foldChanges([change], row);
    row = row ? await mergeEntries(row, next) : next;
  }
  return row!;
};
// Alternate the order to reduce warm-up and background load bias.
// Check both the rendered bytes and the causal state outside the timed region.
const cases = [
  { name: "replay per change", read: replay, samples: [] as number[] },
  { name: "replay per page", read: () => foldChanges(payload), samples: [] as number[] },
];
for (let round = 0; round < 15; round++) {
  for (const { read, samples } of round % 2 ? [...cases].reverse() : cases) {
    const start = performance.now();
    const row = await read();
    const elapsed = performance.now() - start;
    assert.equal(row.text, current.text);
    assert.equal((await encodeChange(row)).version, messages.at(-1)?.version);
    if (round >= 2) samples.push(Number(elapsed.toFixed(3)));
  }
}
console.log(
  JSON.stringify(
    {
      runtime: process.versions.bun,
      platform: process.platform,
      architecture: process.arch,
      markdown: Buffer.byteLength(current.text),
      wholeEntry: bytes(current),
      delta: bytes(payload.at(-1)),
      timings: cases.map(({ name, samples }) => ({
        name,
        medianMs: [...samples].sort((a, b) => a - b)[6],
        samplesMs: samples,
      })),
    },
    null,
    2,
  ),
);
