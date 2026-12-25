/// <reference types="bun-types" />
/** Read-only, resource-wide Cloudflare statistics. No query text or user identifiers. */
import { unstable_readConfig } from "wrangler";

const config = "wrangler.production.jsonc";
const resources: {
  d1_databases: { binding: string; database_id?: string; database_name?: string }[];
  r2_buckets: { binding: string; bucket_name?: string }[];
} = unstable_readConfig({ config });
const database = resources.d1_databases.find((db) => db.binding === "DATABASE");
const bucket = resources.r2_buckets.find((r2) => r2.binding === "FILES");
if (!database?.database_id || !database.database_name || !bucket?.bucket_name)
  throw new Error("Missing sync bindings");

async function wrangler<T>(...args: string[]): Promise<T> {
  const command = Bun.spawn(
    ["bun", "x", "--no-install", "wrangler", ...args, "-c", config, "--json"],
    {
      // Wrangler also writes command output to a debug log by default.
      // Keep the auth response in the pipe only.
      env: { ...process.env, WRANGLER_WRITE_LOGS: "false" },
      stdout: "pipe",
      stderr: "ignore",
    },
  );
  const body = await new Response(command.stdout).text();
  if (await command.exited) throw new Error("Check Wrangler login and access to the sync account");
  try {
    return JSON.parse(body) as T;
  } catch {
    throw new Error("Expected Wrangler JSON");
  }
}

const { accounts } = await wrangler<{ accounts: { id: string }[] }>("whoami");
const selected = process.env.CLOUDFLARE_ACCOUNT_ID;
const account = selected
  ? accounts.find((a) => a.id === selected)
  : accounts.length === 1
    ? accounts[0]
    : undefined;
if (!account) throw new Error("Select the sync account with CLOUDFLARE_ACCOUNT_ID");
const { token } = await wrangler<{ token?: string }>("auth", "token");
if (!token) throw new Error("Sign in to Wrangler or set CLOUDFLARE_API_TOKEN");

const now = new Date();
const start = new Date(now);
start.setUTCHours(0, 0, 0, 0);
start.setUTCDate(start.getUTCDate() - 6);

const query = `query SyncUsage($account:string!, $database:string!, $bucket:string!, $start:Time!, $end:Time!) {
  viewer { accounts(filter:{accountTag:$account}) {
    d1: d1AnalyticsAdaptiveGroups(limit:7,filter:{databaseId:$database,datetime_geq:$start,datetime_lt:$end},orderBy:[date_ASC]) {
      dimensions { date }
      sum { rowsRead rowsWritten readQueries writeQueries queryBatchResponseBytes }
    }
    r2: r2StorageAdaptiveGroups(limit:1,filter:{bucketName:$bucket,datetime_geq:$start,datetime_lt:$end},orderBy:[datetime_DESC]) {
      dimensions { datetime }
      max { objectCount payloadSize metadataSize }
    }
    r2TransfersAtLeast100KiB: r2BandwidthUsageAdaptiveGroups(limit:7,filter:{bucketName:$bucket,datetime_geq:$start,datetime_lt:$end},orderBy:[date_ASC]) {
      dimensions { date }
      sum { bytesUpload bytesDownload }
    }
  } }
}`;
const response = await fetch("https://api.cloudflare.com/client/v4/graphql", {
  method: "POST",
  redirect: "error",
  signal: AbortSignal.timeout(30_000),
  headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
  body: JSON.stringify({
    query,
    variables: {
      account: account.id,
      database: database.database_id,
      bucket: bucket.bucket_name,
      start: start.toISOString(),
      end: now.toISOString(),
    },
  }),
});
if (!response.ok) throw new Error("Cloudflare analytics HTTP " + response.status);
const result = (await response.json()) as {
  errors?: { message: string }[];
  data?: { viewer: { accounts: unknown[] } };
};
if (result.errors?.length) throw new Error(result.errors.map((error) => error.message).join(", "));
const usage = result.data?.viewer.accounts[0];
if (!usage) throw new Error("No analytics for this account");
// D1's response includes the database file size. Read the small ledger
// only. Never add per-account IDs, keys or stored values to this report.
const [snapshot] = await wrangler<
  { success: boolean; results: unknown[]; meta: { size_after: number } }[]
>(
  "d1",
  "execute",
  database.database_name,
  "--remote",
  "--command",
  `SELECT
    namespace, datetime('now') AS measuredUtc,
    sum(live_rows) AS liveRows, sum(record_bytes) AS recordBytes,
    sum(tombstones) AS tombstones, sum(live_files) AS liveFiles,
    sum(file_bytes) AS fileBytes, sum(retained_bytes) AS retainedBytes,
    sum(iif(day=date('now'),rows_written,0)) AS rowsWrittenToday,
    sum(iif(day=date('now'),bytes_written,0)) AS recordBytesWrittenToday,
    sum(iif(day=date('now'),uploads,0)) AS uploadsToday,
    sum(iif(day=date('now'),uploaded_bytes,0)) AS uploadedBytesToday,
    sum(iif(day=date('now'),file_deletes,0)) AS fileDeletesToday
    FROM sync_usage_daily GROUP BY namespace ORDER BY namespace`,
);
if (!snapshot?.success) throw new Error("Usage rollup unavailable");
console.log(
  JSON.stringify(
    {
      from: start,
      until: now,
      cloudflare: usage,
      d1DatabaseBytes: snapshot.meta.size_after,
      namespaces: snapshot.results,
    },
    null,
    2,
  ),
);
