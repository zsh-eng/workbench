import { maintenance } from "../lab/maintenance";
import { it, expect } from "vitest";
import { generate, shrink, simulate, type Schedule } from "../lab/simulator";

it("replays the stale-ack schedule through a restart and a second tab", () => {
  const schedule: Schedule = [
    { node: 0, tab: 0, op: "edit", key: "k", value: "first", wall: 20 },
    {
      node: 0,
      tab: 0,
      op: "push",
      delay: 0,
      returnDelay: 2,
      link: "duplicate",
    },
    { node: 0, tab: 1, op: "edit", key: "k", value: "second", wall: 1 },
    { node: 0, tab: 0, op: "restart" },
  ];
  expect(simulate(schedule)).toMatchObject({
    stale: 1,
    duplicates: 1,
    restarts: 1,
    writes: 2,
  });
});

it("replays all event ordering exactly and reduces a schedule while preserving the target", () => {
  const a: string[] = [],
    b: string[] = [];
  const schedule = generate(42, 300);
  const result = simulate(schedule, a);
  expect(result).toEqual(simulate(JSON.parse(JSON.stringify(schedule)), b));
  expect(a).toEqual(b);
  expect(result.torn).toBeGreaterThan(0);
  const reduced = shrink(schedule, (s) => simulate(s).stale > 0);
  expect(reduced.length).toBeLessThan(schedule.length);
  expect(simulate(reduced).stale).toBeGreaterThan(0);
});

it("converges across partitions, duplicate responses, rollback and torn writes", () => {
  for (let seed = 1; seed <= 64; seed++) simulate(generate(seed, 100));
});

it("heals hand-authored traces longer than two pages", () => {
  const schedule: Schedule = Array.from({ length: 12 }, (_, i) => ({
    op: "edit",
    node: 0,
    tab: 0,
    key: "k" + i,
    value: "v",
    wall: i + 1,
  }));
  expect(simulate(schedule).head).toBe(12);
});

it("reopens and retries maintenance across two tabs and crash boundaries", async () => {
  for (let seed = 1; seed <= 64; seed++) await maintenance(seed);
});
