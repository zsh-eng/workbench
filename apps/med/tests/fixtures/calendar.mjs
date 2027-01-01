// Run in a fresh process per zone. Changing TZ in a worker can leak into other tests.
import assert from "node:assert/strict";
import { parseRange, resolveRange, rangeLabel } from "../../src/shared/time-range.ts";

const lengths = new Set();
// Include every day in a leap cycle. Construct the expected boundaries by
// local calendar date, independently of elapsed time and the range parser.
for (let day = 1; day <= 1461; day++) {
  const date = (offset, hour = 0, minute = 0) => new Date(2024, 0, day + offset, hour, minute);
  const now = date(1, 12).getTime();
  const start = date(0);
  const end = date(1);
  const context = process.env.TZ + " " + start.toDateString();
  lengths.add((end - start) / 3_600_000);
  const yesterday = parseRange("yesterday", now);
  assert.deepEqual(resolveRange(yesterday.range, now), [+start, +end - 1], context);
  const hours = parseRange("yesterday 14:00 to 16:30", now);
  assert.deepEqual(resolveRange(hours.range, now), [+date(0, 14), +date(0, 16, 30)], context);
  const year = start.getFullYear() !== end.getFullYear() ? ", " + start.getFullYear() : "";
  const label = start.toDateString().slice(4, 7) + " " + start.getDate() + year;
  assert.equal(rangeLabel(hours.range, now), label + ", 14:00 – 16:30", context);
}
console.log(JSON.stringify([...lengths].sort((a, b) => a - b)));
