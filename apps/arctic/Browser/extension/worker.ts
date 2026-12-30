/// <reference types="chrome" />
import type { Request } from "./messages";
declare const ARCTIC_WEB: string;

async function badge(tabId: number, text: string, title = "Save to Arctic") {
  if (text)
    await chrome.action.setBadgeBackgroundColor({
      tabId,
      color: text === "✓" ? "#285f81" : "#a13632",
    });
  await chrome.action.setBadgeText({ tabId, text });
  await chrome.action.setTitle({ tabId, title });
}
async function activate(tab: chrome.tabs.Tab, read = false) {
  const tabId = tab.id;
  if (!tabId) return;
  try {
    const connect = tab.url && new URL(tab.url).origin === ARCTIC_WEB;
    // Only extension messages can request reader mode. Page events (including
    // synthetic clicks on the host) must never open an authenticated frame.
    const open = () => chrome.tabs.sendMessage(tabId, { target: "arctic-view" }, { frameId: 0 });
    if (!connect && (await open().catch(() => false))) return;
    await chrome.scripting.executeScript({
      target: { tabId },
      files: [connect ? "connect.js" : "page.js"],
    });
    if (read && !connect) await open();
  } catch {
    await badge(tabId, "!", "Open a public article to save with Arctic").catch(() => {});
  }
}
chrome.action.onClicked.addListener((tab) => void activate(tab));
chrome.commands.onCommand.addListener((name, tab) => {
  if (name === "read" && tab) void activate(tab, true);
});
const setups = new Set<number>();
// Keep only the setup tab ID, never the publisher URL or its contents.
const fromArticle = new Set<number>();
chrome.tabs.onRemoved.addListener((id) => {
  setups.delete(id);
  fromArticle.delete(id);
});
chrome.tabs.onUpdated.addListener((id, change, tab) => {
  if (
    change.status === "complete" &&
    tab.url &&
    new URL(tab.url).origin === ARCTIC_WEB &&
    setups.delete(id)
  ) {
    fromArticle.add(id);
    void chrome.scripting
      .executeScript({ target: { tabId: id }, files: ["connect.js"] })
      .catch(() => {});
  }
  if (change.status === "loading") void badge(id, "").catch(() => {});
});
let starting: Promise<void> | undefined;
async function start() {
  const contexts = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (!contexts.length)
    await chrome.offscreen.createDocument({
      url: "store.html",
      reasons: [chrome.offscreen.Reason.DOM_PARSER, chrome.offscreen.Reason.LOCAL_STORAGE],
      justification:
        "Extract the saved article and keep Arctic’s local profile on the extension origin.",
    });
}
async function store(message: object) {
  await (starting ??= start().finally(() => (starting = undefined)));
  return chrome.runtime.sendMessage({ target: "store", ...message });
}
const alarm = "arctic-sync";
function wake() {
  void store({ op: "wake" }).catch(() => {});
}
function schedule() {
  void chrome.alarms.create(alarm, { periodInMinutes: 1 });
  wake();
}
chrome.tabs.onActivated.addListener(({ tabId }) => {
  void chrome.action
    .getBadgeText({ tabId })
    .then((text) => {
      if (text === "✓") return store({ op: "verify" });
    })
    .catch(() => {});
});
chrome.runtime.onStartup.addListener(schedule);
chrome.runtime.onInstalled.addListener(async () => {
  schedule();
  // document_start doesn't run retroactively for a shelf tab already open
  // when the extension is installed or updated.
  for (const tab of await chrome.tabs.query({
    url: new URL(ARCTIC_WEB).protocol + "//" + new URL(ARCTIC_WEB).hostname + "/*",
  }))
    if (tab.id && tab.url && new URL(tab.url).origin === ARCTIC_WEB)
      void chrome.scripting
        .executeScript({ target: { tabId: tab.id }, files: ["identity.js"] })
        .catch(() => {});
});
chrome.alarms.onAlarm.addListener(({ name }) => {
  if (name === alarm) wake();
});
// The public frame shell can open one article only with a single-use grant
// from the activated content script. No address or article is in its URL.
const grants = new Map<string, { url: string; tabId: number; lease: string; passage?: string }>();
function grant(token: string, url: string, tabId: number, lease: string, passage?: string) {
  grants.set(token, { url, tabId, lease, passage });
  setTimeout(() => grants.delete(token), 15000);
}
async function route(url: string, request: Request, tabId: number, top: boolean, lease: string) {
  if (request.op === "clear") {
    await badge(tabId, "");
    return {};
  }
  if (request.op === "frame") {
    if (top) grant(request.token, url, tabId, lease, request.passage);
    return {};
  }
  if (request.op === "reader") {
    const token = crypto.randomUUID();
    const tab = await chrome.tabs.create({ url: "about:blank" });
    grant(token, url, tab.id!, lease);
    await chrome.tabs.update(tab.id!, { url: chrome.runtime.getURL("reader.html") + "#" + token });
    return {};
  }
  const result = await store({ url, request, lease });
  if (request.op === "remove" && !result.error) await badge(tabId, "");
  if (
    top &&
    (request.op === "restore" ||
      request.op === "save" ||
      (request.op === "read" && (result.value || result.error)))
  ) {
    if (result.error) await badge(tabId, "!", result.error);
    else if (result.value) await badge(tabId, "✓", "Saved · Open Arctic view");
  }
  return result;
}
chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (
    msg?.target === "revoke" &&
    sender.url === chrome.runtime.getURL("store.html") &&
    !sender.tab
  ) {
    grants.clear();
    void chrome.tabs.query({}).then((tabs) => {
      for (const tab of tabs)
        if (tab.id) {
          void badge(tab.id, "").catch(() => {});
          void chrome.tabs.sendMessage(tab.id, msg).catch(() => {});
        }
    });
    return;
  }
  const id = sender.tab?.id;
  if (msg?.target !== "worker" || sender.id !== chrome.runtime.id || !id) return;
  if (msg.request.op === "setup" && sender.frameId === 0) {
    void chrome.tabs.create({ url: "about:blank" }).then(async (tab) => {
      setups.add(tab.id!);
      await chrome.tabs.update(tab.id!, { url: ARCTIC_WEB + "/shelf" });
      setTimeout(() => setups.delete(tab.id!), 15000);
    });
    reply({});
    return;
  }
  if (msg.request.op === "logout" || msg.request.op === "verify") {
    if (sender.frameId !== 0 || !sender.url || new URL(sender.url).origin !== ARCTIC_WEB) return;
    store({ op: msg.request.op }).then(reply, () => reply({}));
    return true;
  }
  if (msg.request.op === "connect") {
    if (sender.frameId !== 0 || !sender.url || new URL(sender.url).origin !== ARCTIC_WEB) return;
    store({ op: "connect" }).then(
      async ({ error }) => {
        await badge(id, error ? "!" : "✓", error || "Connected to Arctic");
        reply({ error, fromArticle: !error && fromArticle.delete(id) });
      },
      () => reply({ error: "Could not connect to Arctic." }),
    );
    return true;
  }
  if (msg.request.op === "claim") {
    const grant = grants.get(msg.token);
    if (grant?.tabId !== id || !sender.url?.startsWith(chrome.runtime.getURL("reader.html#")))
      return reply({});
    grants.delete(msg.token);
    reply({ url: grant.url, passage: grant.passage, lease: grant.lease });
    return;
  }
  route(msg.url, msg.request, id, sender.frameId === 0, msg.lease).then(reply, (e) =>
    reply({ error: e.message }),
  );
  return true;
});
