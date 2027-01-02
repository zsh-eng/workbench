(() => {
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
