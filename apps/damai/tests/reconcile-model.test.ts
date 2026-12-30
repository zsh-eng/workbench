import { strict as assert } from "node:assert";
import { it } from "vite-plus/test";
import { reconcileText } from "@workbench/markdown-editor/reconcile";

// Plain length oracle, independent of the sparse production algorithm.
const lcs = (a: string[], b: string[]) => {
  let row = Array(a.length + 1).fill(0);
  for (const y of b) {
    const alt = [0];
    for (let i = 0; i < a.length; i++)
      alt.push(a[i] === y ? row[i] + 1 : Math.max(alt[i], row[i + 1]));
    row = alt;
  }
  return row[a.length];
};
const pool = Array.from("abcabcde🌎🌏雪水⛆🕊💡\n餘👍🏾\u0301𠮷𠮶");
function compare(seed: number) {
  let state = (Math.imul(seed, 1746883) ^ 999999) >>> 0;
  const rnd = (n: number) =>
    Math.floor(((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296) * n);
  const word = () => Array.from({ length: rnd(50) }, () => pool[rnd(pool.length)]);
  const a = word(),
    b = word(),
    at = rnd(b.length + 1);
  // Padding uses a character absent from the original. It forces a large
  // edit without changing the independent oracle or making it expensive.
  const small = a.join(""),
    large = b.slice(0, at).join("") + "Δ".repeat(2049 + rnd(14)) + b.slice(at).join("");
  const retained = lcs(a, b);
  for (const [s, t] of [
    [small, large],
    [large, small],
  ]) {
    let value = s,
      old = Array.from(s).length,
      limit = s.length;
    const check = (at: number, to = at) => {
      assert.ok(0 <= at && at <= to && to <= limit);
      limit = at;
    };
    const model: Parameters<typeof reconcileText>[0] = {
      delete(pos, n) {
        check(pos, pos + n);
        const part = value.slice(pos, pos + n);
        assert.equal(part.isWellFormed(), true);
        old -= Array.from(part).length;
        value = value.slice(0, pos) + value.slice(pos + n);
      },
      insert(pos, c) {
        check(pos);
        assert.equal(c.isWellFormed(), true);
        value = value.slice(0, pos) + c + value.slice(pos);
      },
      update() {
        throw Error("unexpected fallback");
      },
    };
    reconcileText(model, s, t);
    assert.equal(value, t);
    assert.equal(old, retained);
  }
}

const count = Number(process.env.DAMAI_MODEL_CASES ?? 256);
const start = Number(process.env.DAMAI_MODEL_SEED ?? 0);
if (start >>> 0 !== start || !Number.isInteger(count) || count < 1 || count > 50000)
  throw Error("Invalid comparison model seed or count");
it("retains a maximum-length Unicode subsequence over both edit directions", () => {
  for (let i = 0; i < count; i++) {
    const seed = (start + i) >>> 0;
    try {
      compare(seed);
    } catch (cause) {
      throw Error("DAMAI_MODEL_SEED=" + seed, { cause });
    }
  }
}, 30000);
