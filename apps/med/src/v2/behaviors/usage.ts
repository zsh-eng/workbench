/**
 * What the Usage page shows: the range of days that the address names, and
 * the sums of the host's rows (one day of one model in one agent) by agent,
 * by model and by day. No React or DOM.
 */

export type UsagePreset = "today" | "week" | "month" | "last-month";
export type UsageRangeKey = UsagePreset | "custom";

/** A range of days, both included, as `YYYY-MM-DD`. */
export interface UsageRange {
  key: UsageRangeKey;
  from: string;
  to: string;
}

export const USAGE_RANGES: readonly { key: UsageRangeKey; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "week", label: "7 days" },
  { key: "month", label: "This month" },
  { key: "last-month", label: "Last month" },
  { key: "custom", label: "Custom" },
];

const pad = (value: number) => String(value).padStart(2, "0");
export const dayOf = (date: Date) =>
  `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
export const dateOf = (day: string) => {
  const [year, month, date] = day.split("-").map(Number) as [number, number, number];
  return new Date(year, month - 1, date);
};
/** A real day: `2026-02-30` is not one. */
export const isDay = (value: string | null): value is string =>
  !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && dayOf(dateOf(value)) === value;

export function presetRange(key: UsagePreset, now = new Date()): UsageRange {
  const [year, month, date] = [now.getFullYear(), now.getMonth(), now.getDate()];
  const today = dayOf(now);
  if (key === "today") return { key, from: today, to: today };
  if (key === "week") return { key, from: dayOf(new Date(year, month, date - 6)), to: today };
  if (key === "month") return { key, from: dayOf(new Date(year, month, 1)), to: today };
  return {
    key,
    from: dayOf(new Date(year, month - 1, 1)),
    to: dayOf(new Date(year, month, 0)),
  };
}

/** The range that an address's query names: `?range=…`, or `?from=…&to=…`. This month by default. */
export function rangeOfSearch(search: string, now = new Date()): UsageRange {
  const params = new URLSearchParams(search);
  const from = params.get("from");
  const to = params.get("to");
  if (isDay(from) && isDay(to))
    return from <= to ? { key: "custom", from, to } : { key: "custom", from: to, to: from };
  const named = USAGE_RANGES.find(
    (range) => range.key !== "custom" && range.key === params.get("range"),
  );
  return presetRange((named?.key ?? "month") as UsagePreset, now);
}

/** The query that names a range; this month has none. */
export const searchOfRange = ({ key, from, to }: UsageRange) =>
  key === "custom" ? `?from=${from}&to=${to}` : key === "month" ? "" : `?range=${key}`;

/** The range that a press on a range's button chooses. Custom keeps the days. */
export const chooseRange = (key: UsageRangeKey, shown: UsageRange, now = new Date()): UsageRange =>
  key === "custom" ? { key, from: shown.from, to: shown.to } : presetRange(key, now);

// ----------------------------------------------------------------- figures

const usd = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const usdShort = new Intl.NumberFormat("en-US", {
  style: "currency",
  currency: "USD",
  notation: "compact",
  maximumFractionDigits: 1,
});
const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumSignificantDigits: 3,
});
const whole = new Intl.NumberFormat("en-US");

/** $12.40, or <$0.01 for a spend under a cent. */
export const money = (value: number) => (value > 0 && value < 0.01 ? "<$0.01" : usd.format(value));
/** $0, $2.5, $1K: a gridline's label. */
export const moneyTick = (value: number) => (value === 0 ? "$0" : usdShort.format(value));
/** 1.11M, 8.28K, 552: a count of tokens. */
export const countShort = (value: number) => compact.format(value);
/** 1,110,422: the whole count. */
export const countWhole = (value: number) => whole.format(value);

const PERIOD = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "long",
  year: "numeric",
});
/** "December 1 – 6, 2026". */
export const periodOf = ({ from, to }: Pick<UsageRange, "from" | "to">) =>
  PERIOD.formatRange(dateOf(from), dateOf(to));

const DAY_SHORT = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" });
const DAY_LONG = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "long",
});
const MONTH_SHORT = new Intl.DateTimeFormat(undefined, { month: "short" });
const MONTH_LONG = new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" });
/** A column's label under the chart: "Dec 6", or "Dec" for a month. */
export const bucketLabel = (bucket: Bucket) =>
  (bucket.month ? MONTH_SHORT : DAY_SHORT).format(bucket.date);
/** A column's name in full: "Sun, December 6", or "December 2026". */
export const bucketTitle = (bucket: Bucket) =>
  (bucket.month ? MONTH_LONG : DAY_LONG).format(bucket.date);

// ------------------------------------------------------------------ agents

/** The agents in their fixed order, with the names that the page gives them. */
export const AGENT_NAMES: Readonly<Record<string, string>> = {
  claude: "Claude Code",
  codex: "Codex",
  agy: "Antigravity",
  pi: "Pi",
};
const ORDER = Object.keys(AGENT_NAMES);
/** An agent's place in the order; any other agent comes last. */
export const rankOf = (agent: string) =>
  ORDER.includes(agent) ? ORDER.indexOf(agent) : ORDER.length;

// -------------------------------------------------------------------- sums

/** One day of one model in one agent, as the host reads it. */
export interface UsageRowLike extends Sum {
  day: string;
  agent: string;
  model: string;
}

export interface Sum {
  requests: number;
  /** Input that no cache served. */
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** Dollars, of the requests with a price. */
  cost: number;
  /** Requests without a price. */
  unpriced: number;
  /** Requests at the agent's own price. */
  agentPriced: number;
}

const zero = (): Sum => ({
  requests: 0,
  input: 0,
  output: 0,
  cacheRead: 0,
  cacheWrite: 0,
  cost: 0,
  unpriced: 0,
  agentPriced: 0,
});

function add(sum: Sum, row: Sum) {
  sum.requests += row.requests;
  sum.input += row.input;
  sum.output += row.output;
  sum.cacheRead += row.cacheRead;
  sum.cacheWrite += row.cacheWrite;
  sum.cost += row.cost;
  sum.unpriced += row.unpriced;
  sum.agentPriced += row.agentPriced;
}

export const tokensIn = (sum: Sum) => sum.input + sum.output + sum.cacheRead + sum.cacheWrite;

/** The share of prompt tokens that a cache served. */
export const fromCache = (sum: Sum) => {
  const prompt = sum.input + sum.cacheRead + sum.cacheWrite;
  return prompt ? sum.cacheRead / prompt : 0;
};

/** A day, or a month past three months of days: its spend in all and by agent. */
export interface Bucket {
  /** The start of the day or month, for its labels. */
  date: Date;
  /** A month, not a day. */
  month: boolean;
  total: number;
  agents: Map<string, number>;
}

/** The range's days, or its months past three months of days. */
export function bucketsOf(from: string, to: string, rows: readonly UsageRowLike[]): Bucket[] {
  const start = dateOf(from);
  const end = dateOf(to);
  const days = Math.round((end.getTime() - start.getTime()) / 86_400_000) + 1;
  const month = days > 92;
  const keyOf = (day: string) => (month ? day.slice(0, 7) : day);
  const buckets = new Map<string, Bucket>();
  for (
    let date = new Date(start);
    date <= end;
    date = month
      ? new Date(date.getFullYear(), date.getMonth() + 1, 1)
      : new Date(date.getFullYear(), date.getMonth(), date.getDate() + 1)
  ) {
    const key = keyOf(dayOf(date));
    if (!buckets.has(key)) buckets.set(key, { date, month, total: 0, agents: new Map() });
  }
  for (const row of rows) {
    const bucket = buckets.get(keyOf(row.day));
    if (!bucket) continue;
    bucket.total += row.cost;
    bucket.agents.set(row.agent, (bucket.agents.get(row.agent) ?? 0) + row.cost);
  }
  return [...buckets.values()];
}

/** The rows' sums: in all, by agent and by model, the largest spend first, and by day. */
export function summarize(from: string, to: string, rows: readonly UsageRowLike[]) {
  const total = zero();
  const agents = new Map<string, Sum>();
  const models = new Map<string, Sum & { agents: Set<string> }>();
  for (const row of rows) {
    add(total, row);
    const agent = agents.get(row.agent) ?? zero();
    add(agent, row);
    agents.set(row.agent, agent);
    const model = models.get(row.model) ?? { ...zero(), agents: new Set<string>() };
    add(model, row);
    model.agents.add(row.agent);
    models.set(row.model, model);
  }
  return {
    total,
    agents: [...agents].sort(([a, x], [b, y]) => y.cost - x.cost || rankOf(a) - rankOf(b)),
    models: [...models]
      .sort(([, x], [, y]) => y.cost - x.cost || y.requests - x.requests)
      .map(
        ([model, sum]) =>
          [model, sum, [...sum.agents].sort((a, b) => rankOf(a) - rankOf(b))] as const,
      ),
    buckets: bucketsOf(from, to, rows),
    /** The rows of models without a price. */
    unpriced: rows.filter((row) => row.unpriced > 0),
    /** The rows at an agent's own price. */
    theirs: rows.filter((row) => row.agentPriced > 0),
  };
}

/** A round step for up to four gridlines over `max`. */
export function stepOf(max: number) {
  if (max <= 0) return 1;
  const power = 10 ** Math.floor(Math.log10(max / 4));
  return (
    [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((step) => max / step <= 4) ?? 10 * power
  );
}

/** The chart's scale: its top, its gridlines, and each how many columns a label shows. */
export function chartScale(buckets: readonly Bucket[]) {
  const max = Math.max(0, ...buckets.map((bucket) => bucket.total));
  const step = stepOf(max);
  const top = step * Math.max(1, Math.ceil(max / step));
  return {
    top,
    ticks: Array.from({ length: Math.round(top / step) + 1 }, (_, index) => index * step),
    // About six labels along the axis.
    every: buckets.length <= 14 ? 1 : Math.ceil(buckets.length / 6),
  };
}
