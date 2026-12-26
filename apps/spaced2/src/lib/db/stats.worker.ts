import { Database } from "@zsh-eng/local-sync/indexed";
import { rebuildReviewDays, studyZone } from "./review-stats";

// The window supplies its already-open profile. Never create a missing database.
self.onmessage = async ({ data }: { data: { name: string; zone: string } }) => {
  const db = new Database(data.name, undefined);
  try {
    if (data.zone !== studyZone()) throw new Error("Worker time zone changed");
    const complete = await rebuildReviewDays(db, data.zone);
    self.postMessage({ complete });
  } catch {
    self.postMessage({ failed: true });
  } finally {
    db.close();
  }
};
