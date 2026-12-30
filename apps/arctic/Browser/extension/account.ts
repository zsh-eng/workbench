import { checkAccount, rememberedAccount } from "../src/api";
import { Session } from "../src/sync/session";

// The browser supplies the API's HttpOnly cookie. Only this origin stores
// the account ID, local clock and unsent changes. There is no bearer token.
const binding = "arctic:connected";
const connectionError = "Connect the extension to your signed-in Arctic account.";
let session: Session | undefined;
const stored = JSON.parse(localStorage.getItem(binding) || "null");
let lease: string | null =
  stored?.owner === rememberedAccount()?.userId ? (stored?.lease ?? null) : null;
export const generation = () => lease;

let revision = 0;
export function lock() {
  revision++;
  const revoked = lease;
  lease = null;
  localStorage.removeItem(binding);
  localStorage.removeItem("arctic:account");
  const old = session;
  session = undefined;
  old?.close();
  if (revoked) void chrome.runtime.sendMessage({ target: "revoke", revoked }).catch(() => {});
}

// Only an action on the exact Arctic web origin can grant a new profile.
// Offline edits stay in its database. Another signed-in account cannot
// inherit the first one's pending changes, open pages or reader grants.
export async function profile(mode: "connect" | "read" | "edit" = "read") {
  if (mode === "edit" && session && lease) return session;
  const connect = mode === "connect";
  let started = revision;
  if (!connect && !lease) throw Error(connectionError);
  const remembered = rememberedAccount();
  const checked = await checkAccount().catch((error) => {
    if (
      !connect &&
      lease &&
      remembered &&
      (error instanceof TypeError || error.name === "TimeoutError")
    )
      return { account: remembered, scope: undefined };
    throw error;
  });
  if (started !== revision) throw Error(connectionError);
  if (!checked) {
    lock();
    throw Error(connectionError);
  }
  if (lease && remembered?.userId !== checked.account.userId) {
    lock();
    if (!connect) throw Error(connectionError);
    started = revision;
    localStorage.setItem("arctic:account", JSON.stringify(checked.account));
  }
  if (!session) {
    if (!localStorage.getItem("arctic:device")?.startsWith("arctic-chrome-"))
      localStorage.setItem("arctic:device", "arctic-chrome-" + crypto.randomUUID());
    const active = await Session.open(checked.account, checked.scope, { deferUploads: true });
    if (started !== revision) {
      active.close();
      throw Error(connectionError);
    }
    session = active;
    active.controller.subscribe(() => {
      if (session === active && active.controller.getSnapshot().auth.status === "expired") lock();
    });
    active.controller.confirmSignedIn(checked.account);
    active.controller.start();
    if (active.restoring || !active.copiesRestored) {
      const result = await active.sync();
      if (result.outcome !== "synced") {
        lock();
        throw Error("Connect to Arctic while online to restore your library.");
      }
    }
  }
  if (!session || started !== revision) throw Error(connectionError);
  if (!lease) {
    lease = crypto.randomUUID();
    localStorage.setItem(binding, JSON.stringify({ owner: checked.account.userId, lease }));
  }
  return session;
}
