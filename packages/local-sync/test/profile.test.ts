import { expect, it } from "vite-plus/test";
import {
  createSyncClientState,
  openBrowserSyncProfile,
  SyncScopeError,
} from "@zsh-eng/local-sync";

const origin = "https://api.test";
const scope = { origin, namespace: "reader", userId: "alice", epoch: "one" };
const base = ":shared:" + origin;

function device() {
  const values = new Map<string, string>();
  let full = false;
  const localStorage = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem(key: string, value: string) {
      if (full) throw new DOMException("Full", "QuotaExceededError");
      values.set(key, value);
    },
    removeItem: (key: string) => values.delete(key),
  };
  function open() {
    const browser = Object.assign(new EventTarget(), {
      localStorage,
      document: { documentElement: { hidden: false } },
      location: { replace() {}, reload() {} },
    });
    return openBrowserSyncProfile({
      origin,
      namespace: scope.namespace,
      legacyStateKey: "state",
      legacyStatusKey: "status",
      browser: browser as unknown as Window,
    });
  }
  return {
    open,
    values,
    fill: () => {
      full = true;
    },
  };
}

it("keeps a bound legacy library with its owner through sign-out, cursor loss and an A-B-A switch", () => {
  const { values, open } = device();
  values.set(
    "state",
    JSON.stringify({ ...createSyncClientState("device"), scope }),
  );
  values.set("status", JSON.stringify({ user: { userId: "alice" } }));
  const alice = open(),
    sleeping = open();
  expect(alice.suffix).toBe(base);
  expect(alice.requireUserId()).toBe("alice");
  alice.select(null);
  expect(alice.signal.aborted).toBe(true);
  values.delete("state");
  const guest = open();
  expect(guest.suffix).not.toBe(base);
  expect(() => guest.requireUserId()).toThrow(SyncScopeError);
  guest.select("bob");
  const bob = open();
  expect(bob.suffix).not.toBe(guest.suffix);
  expect(bob.suffix).not.toBe(base);
  bob.select("alice");
  expect(open().suffix).toBe(base);
  // A frozen document can miss all storage events while asleep.
  expect(sleeping.select("bob")).toBe(false);
  expect(sleeping.signal.aborted).toBe(true);
  expect(open().requireUserId()).toBe("alice");
});

it("keeps unowned work local, and isolates a legacy library with conflicting ownership evidence", () => {
  for (const status of [
    null,
    JSON.stringify({ user: { userId: "alice" } }),
    "corrupt",
  ]) {
    const { values, open } = device();
    values.set("state", JSON.stringify(createSyncClientState("device")));
    if (status) values.set("status", status);
    const guest = open();
    expect(guest.userId).toBeNull();
    expect(guest.usesLegacyStorage).toBe(status === null);
    guest.select("alice");
    expect(open().suffix).not.toBe(base);
  }
});

it("retires the active account on sign-out even at the storage quota", () => {
  const { open, fill } = device();
  open().select("alice");
  const page = open();
  fill();
  page.select(null);
  expect(page.signal.aborted).toBe(true);
  expect(open().userId).toBeNull();
});

it("starts as guest on expired legacy credentials and preserves the owner's database", () => {
  const { values, open } = device();
  const state = JSON.stringify({ ...createSyncClientState("device"), scope });
  values.set("state", state);
  values.set(
    "status",
    JSON.stringify({ user: { userId: "alice" }, expired: true }),
  );
  const guest = open();
  expect(guest.userId).toBeNull();
  expect(guest.usesLegacyStorage).toBe(false);
  guest.select("bob");
  const bob = open();
  expect(bob.usesLegacyStorage).toBe(false);
  bob.select("alice");
  expect(open().suffix).toBe(base);
  expect(values.get("status")).toBeUndefined();
  expect(values.get("state")).toBe(state);
});
