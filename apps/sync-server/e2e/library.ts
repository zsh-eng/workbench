import { expect, type Page } from "@playwright/test";

// A sign-in can replace the entire document while the test is waiting.
export async function waitForLibrary(
  page: Page,
  app: "reader" | "spaced",
  userId?: string,
  timeout = 15000,
) {
  await expect(async () => {
    const owner = await page.evaluate(async (app) => {
      const path =
        app === "reader"
          ? "/src/lib/sync-v2/client-state.ts"
          : "/src/lib/db/persistence.ts";
      const module = await import(path);
      const state =
        app === "reader"
          ? module.readSyncClientState()
          : module.stateStore.read();
      const engine =
        app === "reader"
          ? "/src/lib/sync-service.ts"
          : "/src/lib/sync/engine.ts";
      const service = await import(engine);
      const { auth, running } = (
        service.syncService ?? service.spacedSync
      ).getSnapshot();
      return (
        !running &&
        auth.confirmed &&
        auth.user?.userId === state?.scope?.userId &&
        state?.bootstrapped &&
        state.scope.userId
      );
    }, app);
    expect(owner).toEqual(userId ?? expect.any(String));
  }).toPass({ timeout });
}

/** Use the real app adapters so edits pass through the outbox. */
export function libraryRecord(app: "reader" | "spaced", id: string) {
  return (tab: Page, title?: string) =>
    tab.evaluate(
      async ({ app, id, title }) => {
        const path =
          app === "reader"
            ? "/src/lib/sync-v2/db.ts"
            : "/src/lib/db/persistence.ts";
        const module = await import(path);
        if (app === "reader") {
          const db = module.syncV2Db;
          if (title)
            await db.notes.put({
              id,
              bookId: "fixture",
              text: title,
              isDeleted: false,
              createdAt: 1,
              updatedAt: 1,
            });
          return {
            title: (await db.notes.get(id))?.text,
            pending: await db._sync_outbox.count(),
          };
        }
        await module.persistenceReady;
        const db = module.db;
        if (title) {
          const records = "/src/lib/sync/records.ts";
          await db.operations.put(
            (await import(records)).toStoredOperation({
              type: "cardContent",
              payload: { cardId: id, front: title, back: "back" },
              timestamp: 1000,
            }),
          );
        }
        return {
          title: (await db.operations.get(JSON.stringify(["cardContent", id])))
            ?.payload.front,
          pending: await db._sync_outbox.count(),
        };
      },
      { app, id, title },
    );
}
