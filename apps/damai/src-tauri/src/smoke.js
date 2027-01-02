(() => {
  // Never change the installed application's plugin choices.
  const preferences = "damai.desktop.disabled-plugins.v1";
  let disabled = null;
  const read = Storage.prototype.getItem;
  const save = Storage.prototype.setItem;
  Storage.prototype.getItem = function (key) {
    return key === preferences ? disabled : read.call(this, key);
  };
  Storage.prototype.setItem = function (key, value) {
    if (key === preferences) disabled = value;
    else save.call(this, key, value);
  };
  const issues = [];
  const fail = (message) => {
    document.title = "dm-fail:" + String(message);
  };
  window.addEventListener("error", (e) => issues.push(e.message));
  window.addEventListener("unhandledrejection", (e) =>
    issues.push(e.reason?.message || String(e.reason)),
  );
  if (window.IDBFactory)
    IDBFactory.prototype.open = () => {
      issues.push("IndexedDB");
      throw Error("unexpected IndexedDB");
    };
  const wait = async (fn) => {
    for (let i = 0; i < 125; i++) {
      if (fn()) return;
      await new Promise((resolve) => setTimeout(resolve, 80));
    }
    throw Error(
      "Timed out " +
        String(fn) +
        " " +
        document.body.innerText.slice(0, 220) +
        " " +
        issues.join(","),
    );
  };
  window.addEventListener("DOMContentLoaded", async () => {
    try {
      if (!(await window.__TAURI__.core.invoke("current"))) {
        await wait(() => document.querySelector("button")?.textContent.includes("Open folder"));
        if (issues.length) throw Error(issues.join(","));
        document.title = "dm-open";
        return;
      }
      const editor = () => document.querySelector("[data-focused] .cm-content");
      await wait(() => editor()?.textContent.includes("Before"));
      if (document.body.innerText.includes("Journal")) throw Error("Journal enabled");
      const find = (selector, text) =>
        [...document.querySelectorAll(selector)].find((el) => el.textContent.includes(text));
      const folder = () => find('[role="treeitem"]', "Walks");
      await wait(folder);
      folder().dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2 }));
      const pin = () => find('[role="menuitem"]', "Pin as guide");
      await wait(pin);
      pin().click();
      await wait(() => document.querySelector(".guide-prose")?.textContent.includes("Before"));
      document.querySelector(".guide-toggle").click();
      await wait(() => document.querySelector('.guide[aria-label="Article"]'));
      document.querySelector('.guide [aria-label="Edit note"]').click();
      await wait(() => editor()?.textContent.includes("Before"));
      const inline = () => editor()?.querySelector("[data-properties=inline]");
      await wait(() => inline());
      window.damaiShortcut("Comma");
      const plugins = () => document.querySelector('[data-page="plugins"]');
      await wait(() => plugins());
      plugins().click();
      const toggle = (name) =>
        document.querySelector('.pm [role=switch][aria-label="' + name + '"]');
      await wait(() => toggle("Properties"));
      for (const name of ["Properties", "PDF viewer", "Formatter", "ZIP export"]) {
        if (toggle(name)?.getAttribute("aria-checked") !== String(name === "Properties"))
          throw Error("Unexpected default for " + name);
      }
      toggle("Properties").click();
      await wait(() => !inline());
      toggle("Formatter").click();
      window.damaiShortcut("Comma");
      await wait(() => !plugins());
      const command = (id) =>
        window.dispatchEvent(new CustomEvent("damai:command", { detail: { id } }));
      command("editor.formatNote");
      await wait(() => editor()?.textContent.includes("tide(n: number)"));
      const panes = () => document.querySelectorAll("[data-pane]");
      command("pane.right");
      await wait(() => panes().length === 2);
      command("pane.right");
      await wait(() => panes().length === 3);
      await wait(() => {
        const widths = Array.from(panes(), (pane) => pane.getBoundingClientRect().width);
        return Math.min(...widths) > 0 && Math.max(...widths) - Math.min(...widths) <= 1;
      });
      window.damaiShortcut("KeyW");
      await wait(() => panes().length === 2);
      window.damaiShortcut("KeyW");
      await wait(() => panes().length === 1);
      const api = window.__TAURI__.core;
      // Snapshot exported by loro-crdt/nodejs 1.21.3 from getText("markdown").
      const base =
        "bG9ybwAAAAAAAAAAAAAAAHYBnx8AA44AAABMT1JPAAAHAAcBEAEHAAAAAAAAAAEBAAAAAAAFAQAAAQAGAQQBAgAACQhtYXJrZG93bgAOAQQCAQACAQACAQUCAQcACwpIZWxsbyDwn4yKAAIAZnIBBwwAAgB2dgEHDgAASgBSAAMAe492iQEAAAAFAAAADAAAAAAAAAAABwAAAAAAAgB2driiCZBrAAAAXQAAAExPUk8AAgEACkhlbGxvIPCfjIoBBwAAAAAAAAADBAIBAAIBAAIBAAIBDgAAAAABAIpzBcIBAAAABQAAAAoAgghtYXJrZG93bgAKAIIIbWFya2Rvd25QijAFNAAAAAAAAAA=";
      const sync = await api.invoke("native_sync", { base, local: null, peer: null }).catch((e) => {
        if (window.hasNativeSync) throw e;
        return null;
      });
      if (window.hasNativeSync ? sync?.text !== "Hello 🌊" : sync !== null)
        throw Error("Native Loro feature mismatch");
      const { epoch } = await api.invoke("current");
      const page = await api.invoke("changes", { after: 0, epoch, rescan: true });
      if (page.items.length !== 1 || !page.folders.includes("Empty"))
        throw Error("unexpected folder scan");
      const data = new Uint8Array([0, 1, 3, 255]);
      const digest = await api.invoke("stage", data, { headers: { "x-damai-epoch": epoch } });
      await api.invoke("commit", {
        epoch,
        revision: null,
        entry: {
          id: crypto.randomUUID(),
          kind: "asset",
          asset: { digest },
          text: "",
          deleted: false,
          path: "Image.png",
        },
      });
      const received = new Uint8Array(await api.invoke("blob", { epoch, digest }));
      if (String(received) !== String(data)) throw Error("asset differs");
      editor().focus();
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, "From WebKit 🌊");
      await wait(() => editor()?.textContent === "From WebKit 🌊");
      document.title = "dm-save";
      await wait(() => editor()?.textContent === "Outside write");
      if (issues.length) throw Error(issues.join(","));
      if (performance.getEntriesByType("resource").some((r) => r.name.match(/^https?:/)))
        throw Error("unexpected network request");
      editor().focus();
      document.execCommand("selectAll", false);
      document.execCommand("insertText", false, "Edit at quit");
      document.title = "dm-pass";
    } catch (e) {
      fail(e);
    }
  });
})();
