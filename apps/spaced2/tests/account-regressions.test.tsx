import { createSyncClientState } from "@zsh-eng/local-sync";
import { deckRecord, streamResponse } from "./sync-fixtures";
import { beforeEach, afterEach, expect, test, spyOn } from "bun:test";
import { act } from "react";
import { MemoryRouter, Route, Routes } from "react-router";
import { render, click, input, until } from "./dom";
import * as utils from "@/lib/utils";
import { LoginForm } from "@/components/form/login-form";
import { RegisterForm } from "@/components/form/register-form";
import VerifyOtpForm from "@/components/form/verify-otp-form";
import { ThemeProvider } from "@/components/theme/theme-provider";
import { useTheme } from "@/components/theme/theme-context";
import { login, register, registerClient } from "@/lib/auth";
import { getClientId, setClientId } from "@/lib/sync/meta";
import SyncEngine, { spacedSync } from "@/lib/sync/engine";
import SessionExpiredBanner from "@/components/session-expired-banner";
import { db, rawDb, stateStore } from "@/lib/db/persistence";
import MemoryDB from "@/lib/db/memory";
import LoginSuccessRoute from "@/routes/LoginSuccessRoute";

const originalFetch = globalThis.fetch;
const originalMatchMedia = window.matchMedia;
const originalOnline = Object.getOwnPropertyDescriptor(navigator, "onLine");
const views: Awaited<ReturnType<typeof render>>[] = [];
async function mount(node: Parameters<typeof render>[0]) {
  const view = await render(node);
  views.push(view);
  return view;
}
async function settle(ms = 20) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
const ada = { name: "Ada Lovelace", email: "ada@example.test" };
/** The server's answer to the account check; the pull has nothing new. */
function answerMe(me: () => Response) {
  globalThis.fetch = Object.assign(async (url: Parameters<typeof fetch>[0]) => {
    if (String(url).endsWith("/me")) return me();
    const cursor = stateStore.read()?.pullCursor ?? 0;
    return streamResponse({
      records: [],
      cursor,
      head: cursor,
      hasMore: false,
    });
  }, { preconnect: originalFetch.preconnect });
}
/** A sync that the server answers for this user, as after signing in. */
async function signedInAs(user: typeof ada) {
  answerMe(() => Response.json({ userId: "test-user", user }));
  await SyncEngine.syncFromServer();
}
function goOffline() {
  Object.defineProperty(navigator, "onLine", {
    value: false,
    configurable: true,
  });
  window.dispatchEvent(new Event("offline"));
  globalThis.fetch = Object.assign(async () => {
    throw new TypeError("Failed to fetch");
  }, { preconnect: originalFetch.preconnect });
}
function goOnline() {
  Object.defineProperty(navigator, "onLine", {
    value: true,
    configurable: true,
  });
}
async function mountProfile() {
  const { default: ProfileRoute } = await import("@/routes/ProfileRoute");
  return mount(
    <ThemeProvider storageKey="account-test-theme">
      <MemoryRouter initialEntries={["/profile"]}>
        <ProfileRoute />
      </MemoryRouter>
    </ThemeProvider>,
  );
}
// Other test files can leave writes in the shared fake IndexedDB connection.
beforeEach(async () => {
  await Promise.all([
    rawDb.metadataKv.clear(),
    rawDb.operations.clear(),
    rawDb._sync_outbox.clear(),
    rawDb.reviewLogOperations.clear(),
  ]);
});
afterEach(async () => {
  for (const view of views.splice(0)) await view.unmount();
  globalThis.fetch = originalFetch;
  window.matchMedia = originalMatchMedia;
  if (originalOnline)
    Object.defineProperty(navigator, "onLine", originalOnline);
  else Reflect.deleteProperty(navigator, "onLine");
  for (const deck of MemoryDB.getDecks())
    MemoryDB.putDeck({ ...deck, deleted: true });
  MemoryDB.notify();
  localStorage.removeItem("account-test-theme");
  document.documentElement.classList.remove("dark", "light");
  await Promise.all([
    rawDb.metadataKv.clear(),
    rawDb.operations.clear(),
    rawDb._sync_outbox.clear(),
    rawDb.reviewLogOperations.clear(),
  ]);
});

test("the first pull returns the active promise and resolves only after local application", async () => {
  // A first pull starts from cursor 0, even when a rerun left a cursor.
  stateStore.write(createSyncClientState(crypto.randomUUID()));
  await setClientId("pull-client");
  const response = deferred<Response>();
  globalThis.fetch = Object.assign(async (url: Parameters<typeof fetch>[0]) =>
    String(url).endsWith("/me")
      ? Response.json({ userId: "test-user" })
      : response.promise, { preconnect: originalFetch.preconnect });
  const first = SyncEngine.syncFromServer();
  expect(first).toBeInstanceOf(Promise);
  expect(SyncEngine.syncFromServer()).toBe(first);
  let finished = false;
  void first.then(() => {
    finished = true;
  });
  await settle();
  expect(finished).toBe(false);
  response.resolve(
    streamResponse({
      records: [deckRecord("pulled-deck", "Pulled", 7)],
      cursor: 7,
      head: 7,
      hasMore: false,
    }),
  );
  await first;
  expect(MemoryDB.getDeckById("pulled-deck")?.name).toBe("Pulled");
  expect(stateStore.read()?.pullCursor).toBe(7);
  expect(await db.operations.count()).toBe(1);
});

test("client registration waits for the local client ID write", async () => {
  globalThis.fetch = Object.assign(async () =>
    Response.json({ clientId: "registered-client" }), { preconnect: originalFetch.preconnect });
  const gate = deferred<void>();
  const put = db.metadataKv.put.bind(db.metadataKv);
  const spy = spyOn(db.metadataKv, "put").mockImplementation(
    (...args) =>
      gate.promise.then(() => put(...args)) as ReturnType<typeof put>,
  );
  try {
    let finished = false;
    const registering = registerClient().then(() => {
      finished = true;
    });
    await settle();
    expect(finished).toBe(false);
    gate.resolve();
    await registering;
    expect(await getClientId()).toBe(stateStore.read()!.deviceId);
  } finally {
    spy.mockRestore();
  }
});

for (const mode of ["login", "register"] as const) {
  test(`${mode} keeps fields and restores submission after a transport exception`, async () => {
    let calls = 0;
    globalThis.fetch = Object.assign(async () => {
      calls++;
      throw new TypeError("Network failed");
    }, { preconnect: originalFetch.preconnect });
    const onSubmit = async (values: { email: string; password: string }) => {
      await (mode === "login" ? login : register)(
        values.email,
        values.password,
      );
    };
    const view = await mount(
      mode === "login" ? (
        <LoginForm onSubmit={onSubmit} />
      ) : (
        <RegisterForm onSubmit={onSubmit} />
      ),
    );
    const fields = [...view.container.querySelectorAll("input")];
    await input(fields[0], "person@example.com");
    for (const field of fields.slice(1)) await input(field, "test-password");
    await act(async () => {
      view.container
        .querySelector("form")!
        .dispatchEvent(
          new Event("submit", { bubbles: true, cancelable: true }),
        );
    });
    expect(
      view.container.querySelector('[role="alert"]')?.textContent,
    ).toContain("try again");
    expect(fields.map((field) => field.value)).toEqual(
      mode === "login"
        ? ["person@example.com", "test-password"]
        : ["person@example.com", "test-password", "test-password"],
    );
    expect(view.container.querySelector("button")!.disabled).toBe(false);
    await click(view.container.querySelector("button")!);
    expect(calls).toBe(2);
  });
}

test("OTP submits once while pending, keeps a failed code, and permits an explicit retry", async () => {
  const request = deferred<void>();
  let calls = 0;
  const onSubmit = async () => {
    calls++;
    await request.promise;
  };
  const view = await mount(<VerifyOtpForm onSubmit={onSubmit} />);
  const field = view.container.querySelector("input")!;
  await input(field, "abcd1234");
  expect(calls).toBe(1);
  expect(field.disabled).toBe(true);
  await act(async () => {
    view.container
      .querySelector("form")!
      .dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
  });
  await view.rerender(
    <VerifyOtpForm
      onSubmit={async () => {
        calls++;
        throw new Error("Still offline");
      }}
    />,
  );
  expect(calls).toBe(1);
  await act(async () => {
    request.reject(new TypeError("Network failed"));
  });
  await settle();
  expect(calls).toBe(1);
  expect(field.value).toBe("ABCD1234");
  expect(field.disabled).toBe(false);
  expect(view.container.querySelector('[role="alert"]')?.textContent).toContain(
    "try again",
  );
  await click(view.container.querySelector("button")!);
  expect(calls).toBe(2);
  await settle();
  expect(calls).toBe(2);
});

test("System theme follows appearance changes and removes its listener for a fixed theme", async () => {
  const media = new window.EventTarget() as MediaQueryList;
  Object.defineProperty(media, "matches", { value: false, configurable: true });
  window.matchMedia = () => media;
  function ThemeChoice() {
    const { setTheme } = useTheme();
    return <button onClick={() => setTheme("light")}>Light</button>;
  }
  const view = await mount(
    <ThemeProvider storageKey="account-test-theme">
      <ThemeChoice />
    </ThemeProvider>,
  );
  expect(document.documentElement.classList.contains("light")).toBe(true);
  Object.defineProperty(media, "matches", { value: true, configurable: true });
  await act(async () => {
    media.dispatchEvent(new Event("change"));
  });
  expect(document.documentElement.classList.contains("dark")).toBe(true);
  await click(view.container.querySelector("button")!);
  await act(async () => {
    media.dispatchEvent(new Event("change"));
  });
  expect(document.documentElement.classList.contains("light")).toBe(true);
});

test("choosing Dark on the Profile page makes the app dark, and the choice survives a reload", async () => {
  globalThis.fetch = Object.assign(async () =>
    new Response(null, { status: 401 }), { preconnect: originalFetch.preconnect });
  const theme = (view: { container: HTMLElement }, name: string) =>
    [
      ...view.container.querySelectorAll<HTMLLabelElement>(
        '[role="radiogroup"] label',
      ),
    ].find((label) => label.textContent === name)!;
  const first = await mountProfile();
  await click(theme(first, "Dark"));
  expect(document.documentElement.classList.contains("dark")).toBe(true);

  // A reload starts the app again from what this browser stored.
  await first.unmount();
  document.documentElement.classList.remove("dark", "light");
  const reloaded = await mountProfile();
  expect(theme(reloaded, "Dark").querySelector("input")?.checked).toBe(true);
  expect(document.documentElement.classList.contains("dark")).toBe(true);
});

test("the session-expired notice follows the server: a refused session shows it, being offline never does, and a new sign-in clears it", async () => {
  await signedInAs(ada);
  await mount(<SessionExpiredBanner />);
  const notice = () =>
    document.body.textContent?.includes("session has expired");

  goOffline();
  await act(() => SyncEngine.syncFromServer().catch(() => {}));
  expect(notice()).toBe(false);

  goOnline();
  answerMe(() => new Response(null, { status: 401 }));
  await act(() => SyncEngine.syncFromServer().catch(() => {}));
  expect(notice()).toBe(true);

  await act(() => signedInAs(ada));
  expect(notice()).toBe(false);
});

test("the login callback's sync button registers this device, syncs and goes home", async () => {
  const calls: string[] = [];
  globalThis.fetch = Object.assign(async (url: Parameters<typeof fetch>[0]) => {
    calls.push(String(url));
    if (String(url).endsWith("/me"))
      return Response.json({ userId: "test-user" });
    return streamResponse({
      records: [],
      cursor: stateStore.read()?.pullCursor ?? 0,
      head: stateStore.read()?.pullCursor ?? 0,
      hasMore: false,
    });
  }, { preconnect: originalFetch.preconnect });
  const view = await mount(
    <MemoryRouter initialEntries={["/login-success?clientId=callback-client"]}>
      <Routes>
        <Route path="/login-success" element={<LoginSuccessRoute />} />
        <Route path="/" element={<p>Home</p>} />
      </Routes>
    </MemoryRouter>,
  );
  const button = view.container.querySelector<HTMLButtonElement>(
    'button[aria-label="Sync account data"]',
  );
  expect(button).not.toBeNull();
  // The route holds its toast for a second after the sync; skip the wait.
  const hold = spyOn(utils, "delayAfter").mockImplementation((sync) => sync);
  try {
    await click(button!);
    await until(() => view.container.textContent === "Home");
  } finally {
    hold.mockRestore();
  }
  expect(await getClientId()).toBe(stateStore.read()!.deviceId);
  expect(calls.some((url) => url.includes("/sync/v2/pull-stream?"))).toBe(true);
});

test("offline account triggers are disabled native buttons", async () => {
  globalThis.fetch = Object.assign(async () =>
    Response.json({ success: true }), { preconnect: originalFetch.preconnect });
  Object.defineProperty(navigator, "onLine", {
    value: false,
    configurable: true,
  });
  const { LoginButton } = await import("@/components/profile/login-button");
  const { LogoutButton } = await import("@/components/profile/logout-button");
  const view = await mount(
    <>
      <LoginButton />
      <LogoutButton />
    </>,
  );
  await settle();
  const buttons = [...view.container.querySelectorAll("button")];
  expect(buttons).toHaveLength(2);
  for (const button of buttons) {
    expect(button.disabled).toBe(true);
    await click(button);
  }
  expect(
    document.querySelector('[role="dialog"], [role="alertdialog"]'),
  ).toBeNull();
  Object.defineProperty(navigator, "onLine", {
    value: true,
    configurable: true,
  });
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(buttons.every((button) => !button.disabled)).toBe(true);
});

test("offline, the profile leads with the offline notice, and the notice goes when back online", async () => {
  globalThis.fetch = Object.assign(async () =>
    new Response(null, { status: 401 }), { preconnect: originalFetch.preconnect });
  Object.defineProperty(navigator, "onLine", {
    value: false,
    configurable: true,
  });
  const { default: ProfileRoute } = await import("@/routes/ProfileRoute");
  const view = await mount(
    <ThemeProvider storageKey="account-test-theme">
      <MemoryRouter initialEntries={["/profile"]}>
        <ProfileRoute />
      </MemoryRouter>
    </ThemeProvider>,
  );
  const notice = view.container.querySelector('[role="status"]');
  expect(notice?.textContent).toContain("You're offline");
  // Not wedged between the buttons: every control on the page follows it.
  const controls = [...view.container.querySelectorAll("button, a")];
  expect(controls.length).toBeGreaterThan(0);
  for (const control of controls)
    expect(
      notice!.compareDocumentPosition(control) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();

  Object.defineProperty(navigator, "onLine", {
    value: true,
    configurable: true,
  });
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(view.container.querySelector('[role="status"]')).toBeNull();
});

test("opened offline, a signed-in account shows its user and a disabled Sign out, never Sign in", async () => {
  await signedInAs(ada);
  goOffline();
  const view = await mountProfile();
  const account = view.container.querySelector('[aria-label="Account"]');
  expect(account?.textContent).toContain("Ada Lovelace");
  expect(account?.textContent).toContain("ada@example.test");
  const buttons = [...view.container.querySelectorAll("button")];
  expect(buttons.some((button) => /Sign in/.test(button.textContent!))).toBe(
    false,
  );
  const signOut = buttons.find((button) => button.textContent === "Sign out");
  expect(signOut?.disabled).toBe(true);

  goOnline();
  await act(async () => {
    window.dispatchEvent(new Event("online"));
  });
  expect(signOut?.disabled).toBe(false);
});

test("the account button says what to do: Sign in again for an ended session, Sign in when signed out", async () => {
  await signedInAs(ada);
  answerMe(() => new Response(null, { status: 401 }));
  await SyncEngine.syncFromServer().catch(() => {});
  const view = await mountProfile();
  const labels = () =>
    [...view.container.querySelectorAll("button")].map(
      (button) => button.textContent,
    );
  expect(
    view.container.querySelector('[aria-label="Account"]')?.textContent,
  ).toContain("Ada Lovelace");
  expect(labels()).toContain("Sign in again");
  expect(labels()).toContain("Sign out");

  await act(async () => spacedSync.signOut());
  expect(view.container.querySelector('[aria-label="Account"]')).toBeNull();
  expect(labels()).toContain("Sign in");
  expect(labels()).not.toContain("Sign out");
});

test("privacy cleanup rejects failed logout, retries local failure offline, and blocks late sync writes", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--preload",
      "./tests/setup.ts",
      "./tests/fixtures/account-privacy-check.tsx",
    ],
    { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
  );
  const timeout = setTimeout(() => child.kill(), 2500);
  const [status, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  clearTimeout(timeout);
  expect({ status, stderr: status === 0 ? "" : stderr }).toEqual({
    status: 0,
    stderr: "",
  });
  expect(stdout).toContain("Privacy checks passed");
});

test("privacy wipe waits for an already-started local sync write before deleting the database", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      "--preload",
      "./tests/setup.ts",
      "./tests/fixtures/sync-wipe-write-check.ts",
    ],
    { cwd: process.cwd(), stdout: "pipe", stderr: "pipe" },
  );
  const timeout = setTimeout(() => child.kill(), 2500);
  const [status, stdout, stderr] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  clearTimeout(timeout);
  expect({ status, stderr: status === 0 ? "" : stderr }).toEqual({
    status: 0,
    stderr: "",
  });
  expect(stdout).toContain("In-flight write checks passed");
});
