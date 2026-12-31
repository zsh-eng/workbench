// Packaged ahead of the app module. Never included in the browser build.
(() => {
  const { platform, hubOrigin, journalOrigin } = document.currentScript.dataset;
  if (window !== window.top || !["macos", "ios", "android"].includes(platform)) return;

  // Android sends a private MessagePort to the exact packaged origin once loaded.
  // No JS interface is exposed to subframes or to arbitrary network documents.
  const connection =
    platform === "android"
      ? new Promise((resolve) => {
          function connect(event) {
            if (event.data !== "damai.connect" || event.ports.length !== 1) return;
            window.removeEventListener("message", connect);
            resolve(event.ports[0]);
          }
          window.addEventListener("message", connect);
        })
      : null;

  if (connection && typeof MutationObserver !== "undefined") {
    void connection.then((port) => {
      const root = document.documentElement;
      const apply = () =>
        port.postMessage(
          JSON.stringify({
            op: "appearance",
            theme: root.dataset.theme ?? "system",
          }),
        );
      new MutationObserver(apply).observe(root, {
        attributes: true,
        attributeFilter: ["data-theme"],
      });
      apply();
    });
  }

  // One operation and one in-flight message. Awaiting each reply provides backpressure
  // even when the importer is doing asynchronous document indexing between batches.
  async function request(op, payload = {}) {
    if (!connection) return window.webkit.messageHandlers.damai.postMessage({ op, ...payload });
    const port = await connection;
    return new Promise((resolve, reject) => {
      port.onmessage = (event) => {
        try {
          const response = JSON.parse(event.data);
          if (response.error) reject(new Error(response.error));
          else resolve(response.result);
        } catch (error) {
          reject(error);
        }
      };
      port.postMessage(JSON.stringify({ op, ...payload }));
    });
  }

  function decode(base64) {
    if (Uint8Array.fromBase64) return Uint8Array.fromBase64(base64);
    const data = atob(base64);
    const bytes = new Uint8Array(data.length);
    for (let i = 0; i < data.length; i++) bytes[i] = data.charCodeAt(i);
    return bytes;
  }

  function encode(bytes) {
    if (bytes.toBase64) return bytes.toBase64();
    let data = "";
    for (let j = 0; j < bytes.length; j += 8192) {
      data += String.fromCharCode(...bytes.subarray(j, j + 8192));
    }
    return btoa(data);
  }

  let busy = false;
  function begin() {
    if (busy) throw new Error("Finish the current file transfer first.");
    busy = true;
  }

  async function* pick(folder, signal, camera) {
    signal?.throwIfAborted();
    begin();
    try {
      const journal = camera !== undefined;
      const opened = journal
        ? await request("journalPhotos", { camera })
        : await request("pick", { folder });
      if (!opened) return;
      let chunks = [];
      let batch = [];
      let bytes = 0;
      for (;;) {
        signal?.throwIfAborted();
        const packet = await request("read");
        signal?.throwIfAborted();
        for (const part of packet.parts) {
          if (journal && part.error) throw new Error(part.error);
          if (part.data) chunks.push(decode(part.data));
          if (part.more) continue;
          const file = new File(part.error ? [] : chunks, part.path.split("/").pop(), {
            type: part.type,
            lastModified: part.modified,
          });
          // A provider can report an oversize or changing file before bytes arrive.
          // Preserve its path and size for the web import report. Never import an
          // empty note in place of a failed read.
          if (part.error) {
            const unavailable = () => {
              throw new Error(part.error);
            };
            Object.defineProperties(file, {
              size: { value: part.size },
              arrayBuffer: { value: async () => unavailable() },
              text: { value: async () => unavailable() },
              bytes: { value: async () => unavailable() },
              stream: { value: unavailable },
              slice: { value: unavailable },
            });
          }
          chunks = [];
          Object.defineProperty(file, "webkitRelativePath", { value: folder ? part.path : "" });
          bytes += file.size;
          batch.push(
            journal
              ? {
                  file,
                  preview: part.preview
                    ? new Blob([decode(part.preview)], { type: "image/jpeg" })
                    : undefined,
                  takenAt: part.takenAt,
                  width: part.width,
                  height: part.height,
                }
              : file,
          );
          if (batch.length >= 128 || bytes >= 2 * 1024 * 1024) {
            yield batch;
            batch = [];
            bytes = 0;
          }
        }
        if (packet.done) {
          if (chunks.length) throw new Error("The file transfer was interrupted.");
          if (batch.length) yield batch;
          return;
        }
      }
    } finally {
      try {
        await request("reset");
      } finally {
        busy = false;
      }
    }
  }

  async function collect(folder, camera) {
    const files = [];
    for await (const batch of pick(folder, undefined, camera)) files.push(...batch);
    return files;
  }

  const backupName = (name) => !name.includes("\0") && /^[^./\\][^/\\]*\.tar$/i.test(name);

  // Keep the WebView's disk-backed File. Large backups must be sliceable
  // without first sending the entire archive over the document bridge.
  async function pickJournalBackup(signal) {
    signal?.throwIfAborted();
    if (!window.navigator.userActivation?.isActive)
      throw new Error("Tap Restore to choose a Journal backup.");
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/x-tar";
    input.hidden = true;
    begin();
    try {
      const event = await new Promise((resolve) => {
        input.onchange = input.oncancel = resolve;
        signal?.addEventListener("abort", resolve);
        window.addEventListener("pagehide", resolve);
        document.body.append(input);
        input.click();
      });
      signal?.throwIfAborted();
      if (event.type !== "change") return;
      const files = input.files;
      if (!files?.length) return;
      const file = files[0];
      if (
        files.length !== 1 ||
        !backupName(file.name) ||
        !Number.isSafeInteger(file.size) ||
        file.size <= 0
      )
        throw new Error("Choose one nonempty .tar Journal backup.");
      return file;
    } finally {
      signal?.removeEventListener("abort", input.onchange);
      window.removeEventListener("pagehide", input.onchange);
      input.onchange = input.oncancel = null;
      input.remove();
      busy = false;
    }
  }

  async function save(blob, filename, signal, journalBackup, publishing) {
    signal?.throwIfAborted();
    const size = blob.size;
    if (!Number.isSafeInteger(size) || size < 0) throw new Error("Invalid export size.");
    if (journalBackup && (!backupName(filename) || !size))
      throw new Error("Choose one nonempty .tar Journal backup.");
    begin();
    try {
      await request("begin", journalBackup ? { filename, journalBackup } : { filename });
      const step = 192 * 1024;
      for (let offset = 0; offset < size; offset += step) {
        signal?.throwIfAborted();
        const end = Math.min(size, offset + step);
        const bytes = new Uint8Array(await blob.slice(offset, end).arrayBuffer());
        signal?.throwIfAborted();
        if (bytes.byteLength !== end - offset) throw new Error("The export was interrupted.");
        await request("write", { data: encode(bytes) });
      }
      signal?.throwIfAborted();
      // After this point the native picker and file provider own the write.
      // Keep the result visible, including failures during partial-file cleanup.
      publishing?.();
      return await request("save", { size });
    } finally {
      try {
        await request("reset");
      } finally {
        busy = false;
      }
    }
  }

  Object.defineProperty(window, "damaiNative", {
    value: Object.freeze({
      platform,
      ...(hubOrigin ? { hubOrigin } : {}),
      ...(platform !== "ios" && journalOrigin ? { journalOrigin } : {}),
      async openWeb(text) {
        // No navigation or prefetched links while rendering untrusted Markdown.
        if (!window.navigator.userActivation.isActive || !/^https?:\/\//i.test(text)) return false;
        let url;
        try {
          url = new URL(text);
        } catch {
          return false;
        }
        if (!url.hostname || url.username || url.password || url.href.length > 8192) return false;
        if (connection) {
          // The shared port may be waiting on a file transfer. This is one-way.
          (await connection).postMessage(JSON.stringify({ op: "web", url: url.href }));
          return true;
        }
        return request("web", { url: url.href });
      },
      async haptic(kind) {
        if (connection) {
          // This must not take the outstanding file picker's reply slot.
          if (kind !== "prepare")
            (await connection).postMessage(JSON.stringify({ op: "haptic", kind }));
        } else if (platform === "ios") await request("haptic", { kind });
      },
      async setBindings(bindings) {
        if (connection) {
          // One-way, like appearance. A file transfer may already be awaiting a reply.
          const port = await connection;
          port.postMessage(JSON.stringify({ op: "bindings", bindings }));
        } else await request("bindings", { bindings });
      },
      ...(connection && {
        async pickJournalPhotos(camera) {
          if (!window.navigator.userActivation?.isActive)
            throw new Error("Tap the photo button to continue.");
          return collect(false, !!camera);
        },
      }),
      ...(platform !== "ios" && {
        pickJournalBackup,
        saveJournalBackup: (blob, name, signal, publishing) =>
          save(blob, name, signal, true, publishing),
      }),
      pickFolder: () => collect(true),
      pickFiles: () => collect(false),
      pickFolderBatches: (signal) => pick(true, signal),
      pickFileBatches: (signal) => pick(false, signal),
      saveBlob: (blob, name, signal) => save(blob, name, signal, false),
    }),
  });
})();
