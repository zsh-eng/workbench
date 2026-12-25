import type { Context } from "hono";
import type { AppEnv } from "./env";

export interface TrafficLimits {
  WRITE_RATE?: RateLimit;
}

// Only database guards can signal these errors. Other failures must stay
// visible as errors, including failures to read the policy.
export function quotaError(c: Context<AppEnv>, error: Error) {
  const dimension = /\bsync_quota_(rows|d1_bytes|r2_bytes)\b/.exec(error.message)?.[1];
  if (dimension) return c.json({ error: "quota_exceeded", dimension }, 402);
}

// A file ID names immutable bytes. Pending claims survive ambiguous R2
// errors and lost D1 replies. A retry shares the same claim. After the
// catalogue commit, even a soft-deleted object is already counted.
export async function reserveFile(c: Context<AppEnv>, id: string, size: number) {
  const db = c.env.DATABASE;
  const key = [c.get("user").id, c.get("namespace"), id];
  const [, existing] = await db.batch<{ bytes: number }>([
    db
      .prepare(`INSERT INTO sync_uploads(user_id,namespace,id,bytes,created_at)
      SELECT ?,?,?,?,? WHERE NOT EXISTS
        (SELECT 1 FROM file_storage WHERE user_id=? AND namespace=? AND id=?)
      AND NOT EXISTS
        (SELECT 1 FROM sync_uploads WHERE user_id=? AND namespace=? AND id=?)`)
      .bind(...key, size, Date.now(), ...key, ...key),
    db
      .prepare(`SELECT bytes FROM sync_uploads WHERE user_id=? AND namespace=? AND id=?
      UNION ALL SELECT file_size FROM file_storage WHERE user_id=? AND namespace=? AND id=?`)
      .bind(...key, ...key),
  ]);
  return existing.results.length === 1 && existing.results[0].bytes === size;
}
