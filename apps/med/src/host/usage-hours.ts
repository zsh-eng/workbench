import { z } from "zod";
import { canonicalModel, requestCost } from "../shared/model-usage";
import { usageRowSchema, type UsageRow } from "../shared/usage-report";
import { newRead, type Read, type Request } from "./session-usage";

export type Kind = "claude" | "codex" | "acp" | "pi" | "agy";

export function localDay(at: number) {
  const date = new Date(at);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

// An instant identifying the local clock hour, including its UTC offset.
// The two 01:00 hours on a fall-back day stay distinct.
function hourOf(at: number) {
  const offset = new Date(at).getTimezoneOffset() * 60_000;
  return Math.floor((at - offset) / 3_600_000) * 3_600_000 + offset;
}

export const hourSchema = usageRowSchema.extend({ hour: z.number().int() });
export type Hour = z.infer<typeof hourSchema>;

type Sums = Map<string, Hour>;
export function merge(sums: Sums, row: Hour, byDay = false) {
  const key = `${byDay ? row.day : row.hour}\n${row.agent}\n${row.model}`;
  const total = sums.get(key);
  if (!total) {
    sums.set(key, { ...row });
    return;
  }
  total.requests += row.requests;
  total.input += row.input;
  total.output += row.output;
  total.cacheRead += row.cacheRead;
  total.cacheWrite += row.cacheWrite;
  total.cost += row.cost;
  total.unpriced += row.unpriced;
  total.agentPriced += row.agentPriced;
}

export function byDay(hours: Hour[], from: string, to: string): UsageRow[] {
  const sums: Sums = new Map();
  for (const hour of hours) if (hour.day >= from && hour.day <= to) merge(sums, hour, true);
  return [...sums.values()]
    .map((row) => usageRowSchema.parse(row))
    .sort(
      (a, b) => a.day.localeCompare(b.day) || b.cost - a.cost || a.model.localeCompare(b.model),
    );
}

// Price at request granularity before folding: e.g. one long-context request
// and several short requests with the same token sum need not cost the same.
export function addRequest(sums: Sums, agent: string, request: Request, at: number) {
  const { tokens } = request;
  const listed = requestCost(request.model, tokens, {
    at,
    ...(request.whole ? { whole: true } : {}),
  });
  const cost = listed ?? request.agentCost?.cost;
  merge(sums, {
    hour: hourOf(at),
    day: localDay(at),
    agent,
    model: canonicalModel(request.model),
    requests: 1,
    input: tokens.input,
    output: tokens.output,
    cacheRead: tokens.cacheRead,
    cacheWrite: tokens.cacheWrite5m + tokens.cacheWrite1h,
    cost: cost ?? 0,
    unpriced: cost === undefined ? 1 : 0,
    agentPriced: listed === undefined && cost !== undefined ? 1 : 0,
  });
}

// Only parser state needed to continue at a line boundary. Never save
// raw JSON, prompts, partial lines, agent replies or provider identifiers.
const counter = z.number().nonnegative().catch(0);
const totalsSchema = z.object({
  input_tokens: counter,
  cached_input_tokens: counter,
  cache_write_input_tokens: counter,
  output_tokens: counter,
  total_tokens: counter,
});
const cursorSchema = z.object({
  boundary: z.string(),
  model: z.string().optional(),
  totals: totalsSchema.optional(),
  lines: z.number().int().nonnegative().optional(),
  agent: z.string().optional(),
});
type Cursor = z.infer<typeof cursorSchema>;
export function checkpoint(read: Read): Cursor | undefined {
  const { boundary } = read;
  if (!boundary) return undefined;
  if (read.codex)
    return { boundary, model: read.codex.model, totals: totalsSchema.parse(read.codex.totals) };
  if (read.acp) return { boundary, lines: read.acp.lines, agent: read.acp.agent };
  return { boundary };
}
export function resume(cursor: Cursor, offset: number) {
  const read = newRead();
  read.offset = offset;
  read.boundary = cursor.boundary;
  read.replacedTotals = new Set();
  if (cursor.totals)
    read.codex = { file: 0, model: cursor.model, totals: cursor.totals, children: new Set() };
  if (cursor.lines !== undefined) read.acp = { lines: cursor.lines, agent: cursor.agent };
  return read;
}

export const stampSchema = z.object({
  file: z.string(),
  identity: z.string(),
  size: z.number().int().nonnegative(),
  modified: z.number(),
  changed: z.number(),
});
export type Stamp = z.infer<typeof stampSchema>;
export const activeSchema = stampSchema.extend({
  hours: z.array(hourSchema),
  dependsOn: z.array(z.string()),
  // Unordered membership for files that are still active. No times,
  // amounts or other per-request data are associated with these hashes.
  keys: z.array(z.number().int()),
  cursor: cursorSchema.optional(),
});
export type Active = z.infer<typeof activeSchema>;
