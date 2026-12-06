import App from "@/App";
import { MemorySyncServer } from "@/features/sync-lab/core/memory-server";
import {
  createSyncClientState,
  writeSyncClientState,
} from "@/lib/sync-v2/client-state";
import { syncV2Db, syncV2SyncDb } from "@/lib/sync-v2/db";
import { SCREENS, type FrameStage } from "../frames";
import type { FrameStart } from "./boot";
import { FrameDriver } from "./driver";
import { loadFrameBooks } from "./load";

/**
 * The second half of a frame's start (boot.tsx has the first), loaded once
 * the frame's runtime is in place. It imports the whole app, not only the
 * modules it uses: so the bundler adds this file to every module of the
 * app alike, and splits none of the app's files for it. The home page and
 * the Reader load no more for a frame.
 *
 * The app's modules are loaded by now, but nothing of the app has run: it
 * syncs and reads its books only once it renders.
 */

/** The frame's sync and file server, in its memory (see boot.tsx). */
export const frameServer = () => new MemorySyncServer();

export async function startFrame({
  start,
  stage,
  storage,
  databaseName,
}: {
  start: FrameStart;
  stage: FrameStage;
  storage: Storage;
  databaseName: string;
}) {
  // The frame writes to its own database, or it does not start.
  if (syncV2Db.name !== databaseName || syncV2SyncDb.name !== databaseName)
    throw new Error("A Design frame must have a database of its own");

  // The database goes with the frame. The app still saves as the page goes
  // (the Reader's place and its session), so the frame does not close the
  // database under it: the browser deletes it once the page has closed its
  // connections, as it goes. A frame kept for Back keeps it; a frame that
  // cannot delete it leaves it to the next sweep.
  window.addEventListener("pagehide", (event) => {
    if (!event.persisted) indexedDB.deleteDatabase(databaseName);
  });

  // This frame's library has been here all along: no restore to show.
  writeSyncClientState(
    { ...createSyncClientState(start.deviceId), bootstrapped: true },
    storage,
  );

  const books = start.screen
    ? await loadFrameBooks(start, start.screen, start.state, start.data)
    : null;

  // Where the app opens: the screen's own address, or the specimen's.
  const route = !start.screen
    ? location.pathname + location.search
    : SCREENS[start.screen].route.replace(
        ":book",
        books?.readerBookId ?? "elements-walden",
      );
  storage.setItem("sync-lab-location", route);

  return (
    <App>
      <FrameDriver start={start} initialStage={stage} />
    </App>
  );
}
