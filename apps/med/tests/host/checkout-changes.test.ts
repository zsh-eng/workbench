import { execFileSync } from "node:child_process";
import { expect, test } from "vite-plus/test";

test("closing checkout counts with a read in flight and another queued lets the host exit", () => {
  // The regression starves timers as well as shutdown. Keep the deadline
  // outside the process that drains the queue.
  const result = execFileSync(
    "bun",
    [
      "-e",
      `
        import { createCheckoutChanges } from "./src/host/checkout-changes.ts";
        const reads = [];
        const counts = createCheckoutChanges({
          state: async path => { reads.push(path); },
        });
        counts.get("active");
        counts.get("queued");
        counts.close();
        counts.get("late");
        await counts.settle();
        console.log(JSON.stringify(reads));
      `,
    ],
    {
      cwd: new URL("../../", import.meta.url),
      encoding: "utf8",
      timeout: 3000,
      killSignal: "SIGKILL",
    },
  );
  expect(JSON.parse(result)).toEqual(["active"]);
});
