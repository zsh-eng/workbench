import { execFileSync } from "node:child_process";
import { expect, test } from "vite-plus/test";

for (const [zone, hours] of Object.entries({
  "Asia/Singapore": [24],
  "America/New_York": [23, 24, 25],
  "Europe/Berlin": [23, 24, 25],
  "Australia/Lord_Howe": [23.5, 24, 24.5],
})) {
  test(`dashboard yesterday spans a local calendar day in ${zone}`, () => {
    const result = execFileSync("bun", ["tests/fixtures/calendar.mjs"], {
      cwd: new URL("../../", import.meta.url),
      env: { ...process.env, TZ: zone },
      encoding: "utf8",
      timeout: 5000,
      killSignal: "SIGKILL",
    });
    expect(JSON.parse(result)).toEqual(hours);
  });
}
