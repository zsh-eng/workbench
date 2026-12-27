import { groupDevices, modelFor } from "@/features/devices/device-list";
import type { SyncDevice } from "@/features/sync-history/device-names";
import { expect, it } from "vite-plus/test";

const day = 86_400_000;
function device(clientId: string, time: number | null): SyncDevice {
  return {
    clientId,
    label: "iPhone",
    browser: "Safari",
    deviceType: "mobile",
    lastActiveAt: time === null ? null : new Date(time).toISOString(),
  };
}
const id = (device: SyncDevice) => device.clientId;

it.each(["2026-02-14T12:00:00-08:00", "2026-10-15T12:00:00-07:00"])(
  "uses 720 elapsed hours across clock changes from %s",
  (start) => {
    const at = Date.parse(start);
    const rows = [device("here", 0), device("phone", at)];
    const cutoff = at + 720 * 3600000;
    const exact = groupDevices(rows, "here", cutoff);
    expect(exact.current).toBe(rows[0]);
    expect(exact.recent.map(id)).toEqual(["phone"]);
    expect(exact.nextChange).toBe(cutoff + 1);
    const later = groupDevices(rows, "here", exact.nextChange);
    expect(later.older.map(id)).toEqual(["phone"]);
    expect(later.nextChange).toBe(Infinity);
  },
);

it("keeps undated clients visible and never guesses a current device by name", () => {
  const rows = [
    device("c", null),
    { ...device("b", null), lastActiveAt: "broken" },
    device("a", 0),
  ];
  const result = groupDevices(rows, "missing", 0);
  expect(result.current).toBeUndefined();
  expect(result.recent.map(id)).toEqual(["a", "b", "c"]);
  expect(modelFor({ label: "Mac or iPad", deviceType: "desktop" })).toBe("other");
  expect(modelFor({ label: "", deviceType: null })).toBe("other");
});

it("fuzzes tied times, future activity, missing dates, order and the cutoff against a reference partition", () => {
  let seed = 0x30da7;
  const pick = (n: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * n);
  };
  const now = Date.UTC(2026, 11, 15);
  for (let round = 0; round < 256; round++) {
    const count = pick(128);
    const stamps = Array.from(
      { length: count },
      () => [null, now + pick(day), now - 30 * day + pick(3) - 1, now - pick(200) * day][pick(4)],
    );
    const rows = stamps.map((stamp, i) => device(String(i), stamp));
    const local = String(pick(count + 1));
    const expected = rows
      .filter((row) => row.clientId !== local)
      .sort(
        (a, b) =>
          (b.lastActiveAt ?? "").localeCompare(a.lastActiveAt ?? "") ||
          a.clientId.localeCompare(b.clientId),
      );
    const active = (row: SyncDevice) =>
      row.lastActiveAt === null || now - Number(stamps[Number(row.clientId)]) <= 30 * day;
    const result = groupDevices(rows, local, now);
    expect(result.current).toBe(rows[Number(local)]);
    expect(result.recent.map(id)).toEqual(expected.filter(active).map(id));
    expect(result.older.map(id)).toEqual(expected.filter((row) => !active(row)).map(id));
    expect(groupDevices([...rows].reverse(), local, now)).toEqual(result);
  }
});

it("simulates sleeping, clock corrections, delayed refreshes and returning devices", () => {
  let now = Date.UTC(2026, 2, 1);
  const contact = new Map([
    ["this", now],
    ["phone", now],
    ["tablet", now - day],
  ]);
  let snapshot = new Map(contact);
  let scheduled = Infinity;
  let sleeping = false;
  let sawReturn = false;
  let transitions = 0;
  for (let step = 0; step < 480; step++) {
    // A simulated client wakes on a deadline or visibility change. Only
    // completed refreshes expose the server's latest activity.
    if (step % 19 === 5) sleeping = true;
    const wake = step % 19 === 11;
    if (wake) sleeping = false;
    if (step % 41 === 10) contact.set("phone", now);
    if (step % 73 === 40) contact.set("tablet", now);
    const refresh = !sleeping && step % 7 === 0;
    if (refresh) {
      if (now - snapshot.get("phone")! > 30 * day && now - contact.get("phone")! <= 30 * day)
        sawReturn = true;
      snapshot = new Map(contact);
    }
    if (!sleeping && (refresh || wake || scheduled <= now)) {
      const result = groupDevices(
        Array.from(snapshot, ([key, time]) => device(key, time)),
        "this",
        now,
      );
      expect(result.current?.clientId).toBe("this");
      const expected = [...snapshot]
        .filter(([key, time]) => key !== "this" && now - time > 30 * day)
        .map(([key]) => key);
      expect(result.older.map(id).sort()).toEqual(expected.sort());
      const pending = [...snapshot].filter(
        ([key, time]) => key !== "this" && now - time <= 30 * day,
      );
      expect(result.nextChange).toBe(Math.min(...pending.map(([, time]) => time + 30 * day + 1)));
      scheduled = result.nextChange;
      if (Number.isFinite(scheduled)) transitions++;
    }
    now += step % 53 === 2 ? -2 * day : day;
  }
  expect(sawReturn).toBe(true);
  expect(transitions).toBeGreaterThan(20);
});
