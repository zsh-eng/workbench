import {
  fixtureFiles,
  removeFixture,
} from "../../../../packages/local-sync/lab/fixture";
import { test, expect } from "./helpers/fixtures";
import {
  DEFAULT_BACKUP_DIR,
  readBackupSnapshot,
} from "../../scripts/local-data/backup-api";

const fixture = {
  key: JSON.stringify(["books", "fixture"]),
  deviceId: "other",
  serverSeq: 1,
  schemaVersion: 1,
  hlc: { wallTimeMs: 1, counter: 0 },
  isDeleted: false,
  value: JSON.stringify({
    id: "fixture",
    isDeleted: false,
    fileHash: "0123456789abcdef",
    title: "Fixture",
  }),
};

for (const engine of ["chromium", "webkit"] as const) {
  test(
    "Reader storage projection and tombstones in " + engine,
    async ({ playwright, baseURL }) => {
      test.setTimeout(120_000);
      const real = process.env.READER_REPLICA_MIRROR === "1";
      const records = real
        ? [
            ...(
              await readBackupSnapshot(
                process.env.READER_BACKUP_DIR || DEFAULT_BACKUP_DIR,
              )
            ).records.values(),
          ]
        : [fixture];
      const origin = new URL(baseURL!).origin;
      // A disposable profile also gives WebKit persistent file handles.
      const context = await playwright[engine].launchPersistentContext("", {
        serviceWorkers: "block",
      });
      const profile = {
        app: "reader-test-" + crypto.randomUUID(),
        origin,
        owner: { kind: "account" as const, id: "isolated" },
      };
      const names = await fixtureFiles({
        profile,
        generation: 1,
        namespace: "reader",
        epoch: "test",
      });
      try {
        await context.route("**/*", (route) => {
          const url = new URL(route.request().url());
          if (url.origin !== origin || route.request().method() !== "GET")
            return route.abort();
          if (url.pathname === "/__replica")
            return route.fulfill({
              contentType: "text/html",
              body: "<!doctype html>",
            });
          return route.continue();
        });
        const page = await context.newPage();
        await page.goto(origin + "/__replica");
        try {
          const report = await page.evaluate(
            async ({ records, profile }) => {
              const path = "/test/e2e/kit/replica-rehearsal.ts";
              const { rehearse } = await import(path);
              let phase = "start";
              try {
                return await rehearse(records, profile, (name: string) => {
                  phase = name;
                });
              } catch (error) {
                // Do not put private row values or IDs in a CI report.
                throw Error(
                  "Replica rehearsal failed during " +
                    phase +
                    ": " +
                    (error instanceof Error ? error.name : "unknown") +
                    (error instanceof Error && "code" in error
                      ? " " + error.code
                      : ""),
                );
              }
            },
            { records, profile },
          );
          expect(report.projected).toBe(records.length);
          expect(report.checked).toBe(records.length);
          console.log(
            "READER_REPLICA " + JSON.stringify({ engine, ...report }),
          );
        } finally {
          await page.evaluate(removeFixture, names);
        }
      } finally {
        await context.close();
      }
    },
  );
}
