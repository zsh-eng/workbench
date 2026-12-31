import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { MessageChannel } from "node:worker_threads";

const source = readFileSync(new URL("../bridge.js", import.meta.url), "utf8");

await test("only opted-in web surfaces expose their own immutable Journal origin", () => {
  for (const platform of ["macos", "android", "ios"]) {
    for (const hubOrigin of ["", "https://notes.example"]) {
      for (const journalOrigin of ["", "https://journal.example", hubOrigin]) {
        const window = new EventTarget();
        window.top = window;
        runInNewContext(source, {
          window,
          document: { currentScript: { dataset: { platform, hubOrigin, journalOrigin } } },
        });
        const bridge = window.damaiNative;
        assert(Object.isFrozen(bridge));
        assert.equal(
          typeof bridge.pickJournalBackup,
          platform === "ios" ? "undefined" : "function",
        );
        assert.equal(
          typeof bridge.saveJournalBackup,
          platform === "ios" ? "undefined" : "function",
        );
        assert.equal(bridge.hubOrigin ?? "", hubOrigin);
        assert.equal(bridge.journalOrigin ?? "", platform === "ios" ? "" : journalOrigin);
      }
    }
  }
});

function android(t, receive, active = true) {
  const window = new EventTarget();
  window.top = window;
  window.navigator = { userActivation: { isActive: active } };
  const { port1, port2 } = new MessageChannel();
  t.after(() => {
    port1.close();
    port2.close();
  });
  port1.onmessage = async ({ data }) => {
    const packet = JSON.parse(data);
    const reply = await receive(packet);
    if (reply !== undefined) port1.postMessage(JSON.stringify(reply));
  };
  runInNewContext(source, {
    window,
    document: { currentScript: { dataset: { platform: "android" } } },
    URL,
    atob,
    btoa,
    Blob,
    File,
  });
  window.dispatchEvent(
    Object.assign(new Event("message"), { data: "damai.connect", ports: [port2] }),
  );
  return window.damaiNative;
}

await test("Android receives its port without requesting documents and emits a single bounded transfer", async (t) => {
  const calls = [];
  const exported = [];
  const payload = Buffer.alloc(512 * 1024 + 113, 0xe3);
  let packets = [];
  const native = android(t, (packet) => {
    calls.push(packet.op);
    if (packet.op === "pick") {
      const item = {
        type: "application/octet-stream",
        path: "Example/研究/binary.bin",
        modified: 42,
      };
      packets = [];
      for (let start = 0; start < payload.length; start += 16384) {
        packets.push([
          { ...item, data: payload.subarray(start, start + 16384).toString("base64"), more: true },
        ]);
      }
      packets.push([
        { ...item, more: false, data: "" },
        { ...item, path: "Example/empty.md", more: false, data: "" },
      ]);
    }
    if (packet.op === "read")
      return { result: { parts: packets.shift(), done: packets.length === 0 } };
    if (packet.op === "write") exported.push(Buffer.from(packet.data, "base64"));
    if (packet.op === "save") assert.equal(packet.size, payload.length);
    return { result: true };
  });
  assert.equal(native.platform, "android");
  assert.equal(calls.length, 0);
  const files = await native.pickFolder();
  assert.equal(files.length, 2);
  assert.equal(files[0].webkitRelativePath, "Example/研究/binary.bin");
  assert.equal(files[0].name, "binary.bin");
  assert.equal(files[0].lastModified, 42);
  assert.equal(files[1].size, 0);
  assert.equal(await native.saveBlob(files[0], "export.zip"), true);
  assert.ok(exported.every((part) => part.length <= 192 * 1024));
  assert.deepEqual(Buffer.concat(exported), payload);
  assert.deepEqual(calls.slice(-6), ["begin", "write", "write", "write", "save", "reset"]);
});

await test("Android releases a picker after cancel, early exit, transfer error or overlapping command", async (t) => {
  let choice = "cancel";
  let reset = 0;
  const native = android(t, ({ op }) => {
    if (op === "pick") return { result: choice !== "cancel" };
    if (op === "read") {
      if (choice === "error") return { error: "Provider is busy." };
      if (choice === "broken")
        return { result: { parts: [{ more: true, data: "YQ==" }], done: true } };
      const file = {
        path: "one.md",
        type: "text/markdown",
        modified: 14,
        more: false,
        data: "YQ==",
      };
      return { result: { parts: Array(128).fill(file), done: false } };
    }
    if (op === "reset") reset++;
    return { result: true };
  });
  assert.equal((await native.pickFiles()).length, 0);
  choice = "error";
  await assert.rejects(native.pickFiles(), /Provider is busy/);
  choice = "broken";
  await assert.rejects(native.pickFiles(), /interrupted/);
  choice = "normal";
  for await (const files of native.pickFileBatches()) {
    assert.equal(files.length, 128);
    assert.equal(files[0].webkitRelativePath, "");
    await assert.rejects(native.pickFolder(), /current file transfer/);
    break;
  }
  assert.equal(reset, 4);
});

await test(
  "web links, haptics and shortcut updates cannot consume an outstanding picker reply",
  { timeout: 3000 },
  async (t) => {
    const pending = Promise.withResolvers();
    const bindings = [{ id: "view.commands", title: "Commands", chord: "Mod+p" }];
    const calls = [];
    const native = android(t, (packet) => {
      calls.push(packet.op);
      if (packet.op === "pick") return pending.promise;
      if (packet.op === "web") {
        assert.equal(packet.url, "https://example.org/post#part");
        return;
      }
      if (packet.op === "haptic") {
        assert.equal(packet.kind, "tick");
        return;
      }
      if (packet.op === "bindings") {
        assert.deepEqual(packet.bindings, bindings);
        pending.resolve({ result: false });
        return;
      }
      return { result: true };
    });
    const picking = native.pickFiles();
    await native.haptic("prepare");
    await native.haptic("tick");
    assert.equal(await native.openWeb("https://example.org/post#part"), true);
    await native.setBindings(bindings);
    assert.equal((await picking).length, 0);
    assert.deepEqual(calls, ["pick", "haptic", "web", "bindings", "reset"]);
  },
);

await test("Journal photos share the document queue and retain originals separately from previews", async (t) => {
  const calls = [];
  let result = true;
  let parts = [
    { data: "YQ==", more: true },
    {
      path: "original.heic",
      type: "image/heic",
      modified: 42,
      takenAt: 31,
      width: 4032,
      height: 2268,
      data: "Yg==",
      preview: "Yw==",
    },
  ];
  const native = android(t, (packet) => {
    calls.push(packet);
    if (packet.op === "read") return { result: { parts, done: true } };
    return { result };
  });
  const picking = native.pickJournalPhotos(false);
  await assert.rejects(native.pickFiles(), /current file transfer/);
  await assert.rejects(native.saveBlob(new Blob(), "a.zip"), /current file transfer/);
  const [photo] = await picking;
  assert.equal(photo.file.name, "original.heic");
  assert.equal(photo.file.type, "image/heic");
  assert.equal(photo.file.lastModified, 42);
  assert.equal(photo.takenAt, 31);
  assert.equal(photo.width, 4032);
  assert.equal(photo.height, 2268);
  assert.equal(await photo.file.text(), "ab");
  assert.equal(photo.preview.type, "image/jpeg");
  assert.equal(await photo.preview.text(), "c");
  assert.deepEqual(calls, [
    { op: "journalPhotos", camera: false },
    { op: "read" },
    { op: "reset" },
  ]);
  parts = [{ error: "Too large" }];
  await assert.rejects(native.pickJournalPhotos(true), /Too large/);
  result = false;
  assert.equal((await native.pickJournalPhotos(true)).length, 0);
  assert.deepEqual(calls.slice(-2), [{ op: "journalPhotos", camera: true }, { op: "reset" }]);
  assert.equal((await native.pickFiles()).length, 0);
});

await test("Journal media requires a current user gesture", async (t) => {
  const native = android(t, () => assert.fail("Unexpected device request"), false);
  await assert.rejects(native.pickJournalPhotos(false), /Tap the photo button/);
  await assert.rejects(native.pickJournalBackup(), /Tap Restore/);
});

await test("Journal opens one disk-backed archive without reading it over the bridge", async () => {
  for (const platform of ["macos", "android"]) {
    const window = new EventTarget();
    window.top = window;
    window.navigator = { userActivation: { isActive: true } };
    let input;
    const document = {
      currentScript: { dataset: { platform } },
      body: {
        append(element) {
          assert.equal(input, undefined);
          input = element;
        },
      },
      createElement(tag) {
        assert.equal(tag, "input");
        return {
          click() {
            assert.equal(this.type, "file");
            assert.equal(this.accept, "application/x-tar");
            assert.ok(!this.multiple);
          },
          remove() {
            assert.equal(this.onchange, null);
            input = undefined;
          },
        };
      },
    };
    runInNewContext(source, { window, document });
    const native = window.damaiNative;
    const file = new File([], "Journal.TAR");
    Object.defineProperty(file, "size", { value: 2 ** 31 + 1 });
    file.slice = file.arrayBuffer = () => assert.fail("Picker read the archive");
    const select = (...files) => {
      const pending = native.pickJournalBackup();
      input.files = files;
      input.onchange(new Event("change"));
      return pending;
    };
    assert.equal(await select(file), file);
    await assert.rejects(select(file, file), /one nonempty/);
    await assert.rejects(select(new File([], "empty.tar")), /one nonempty/);
    await assert.rejects(select(new File(["x"], "not.tar.zip")), /one nonempty/);
    await assert.rejects(select(new File(["x"], "../outside.tar")), /one nonempty/);
    const cancelled = native.pickJournalBackup();
    await assert.rejects(native.pickFiles(), /current file transfer/);
    input.oncancel(new Event("cancel"));
    assert.equal(await cancelled, undefined);
    const controller = new AbortController();
    const picking = native.pickJournalBackup(controller.signal);
    controller.abort();
    await assert.rejects(picking, { name: "AbortError" });
    await assert.rejects(native.pickJournalBackup(controller.signal), { name: "AbortError" });
    const leaving = native.pickJournalBackup();
    window.dispatchEvent(new Event("pagehide"));
    assert.equal(await leaving, undefined);
    assert.equal(await select(file), file);
    assert.equal(input, undefined);
  }
});

await test("a subframe does not receive a native capability", () => {
  const window = { top: {} };
  runInNewContext(source, {
    window,
    document: { currentScript: { dataset: { platform: "android" } } },
  });
  assert.equal("damaiNative" in window, false);
});

await test("cancelling a staged export resets the native writer before opening Save", async (t) => {
  const operations = [];
  const controller = new AbortController();
  const native = android(t, ({ op }) => {
    operations.push(op);
    if (op === "write") controller.abort();
    return { result: true };
  });
  await assert.rejects(native.saveBlob(new Blob(["last chunk"]), "One.zip", controller.signal), {
    name: "AbortError",
  });
  assert.deepEqual(operations, ["begin", "write", "reset"]);
  assert.equal(await native.saveBlob(new Blob(["next"]), "Two.zip"), true);
  assert.deepEqual(operations.slice(3), ["begin", "write", "save", "reset"]);
});

await test("only explicit Journal exports use backup protections, even for identical tar files", async (t) => {
  const calls = [];
  const native = android(t, (message) => {
    if (message.op === "begin") calls.push(message);
    return { result: true };
  });
  const tar = new Blob(["content"], { type: "application/x-tar" });
  await assert.rejects(native.saveJournalBackup(tar, "Holiday.backup"), /nonempty/);
  await assert.rejects(native.saveJournalBackup(tar, ".private.tar"), /nonempty/);
  await assert.rejects(native.saveJournalBackup(new Blob(), "Journal.tar"), /nonempty/);
  await native.saveBlob(tar, "Journal.tar");
  await native.saveJournalBackup(tar, "Journal.tar");
  assert.deepEqual(calls, [
    { op: "begin", filename: "Journal.tar" },
    { op: "begin", filename: "Journal.tar", journalBackup: true },
  ]);
});

await test("a short archive read never opens Save and releases the writer", async (t) => {
  const operations = [];
  const native = android(t, ({ op }) => {
    operations.push(op);
    return { result: op !== "save" };
  });
  const short = { size: 193, slice: () => new Blob(["truncated"]) };
  await assert.rejects(native.saveJournalBackup(short, "Journal.tar"), /interrupted/);
  assert.deepEqual(operations, ["begin", "reset"]);
  assert.equal(await native.saveBlob(new Blob(["again"]), "Journal.tar"), false);
  assert.deepEqual(operations.slice(2), ["begin", "write", "save", "reset"]);
});

await test("backup export offsets and the final length cross 2 GiB without wrapping", async () => {
  // Count rather than allocate the bytes. The small-file round trip above
  // exercises the real binary encoding.
  const size = 2 ** 31 + 17;
  let written = 0;
  let saved;
  const blob = {
    size,
    slice(start, end) {
      assert.equal(start, written);
      assert.equal(end, Math.min(size, start + 192 * 1024));
      return { arrayBuffer: () => end - start };
    },
  };
  const damai = {
    postMessage({ op, data, size }) {
      if (op === "write") written += Number(data);
      if (op === "save") saved = size;
      return true;
    },
  };
  const window = { webkit: { messageHandlers: { damai } } };
  window.top = window;
  runInNewContext(source, {
    window,
    document: { currentScript: { dataset: { platform: "macos" } } },
    Uint8Array: class {
      constructor(length) {
        this.byteLength = length;
      }
      toBase64() {
        return String(this.byteLength);
      }
    },
  });
  assert.equal(await window.damaiNative.saveJournalBackup(blob, "Journal.tar"), true);
  assert.equal(written, size);
  assert.equal(saved, size);
});

await test("cancelling while reading a large file discards the partial file and stops requesting bytes", async (t) => {
  const operations = [];
  const controller = new AbortController();
  const native = android(t, ({ op }) => {
    operations.push(op);
    if (op === "read") {
      controller.abort();
      return { result: { parts: [{ data: "YQ==", more: true }], done: false } };
    }
    return { result: true };
  });
  await assert.rejects(native.pickFileBatches(controller.signal).next(), { name: "AbortError" });
  assert.deepEqual(operations, ["pick", "read", "reset"]);
});

await test("iOS sends only a user-initiated absolute web URL to the system browser", async () => {
  const calls = [];
  const userActivation = { isActive: false };
  const window = {
    navigator: { userActivation },
    webkit: {
      messageHandlers: {
        damai: {
          postMessage(packet) {
            calls.push(packet);
            return true;
          },
        },
      },
    },
  };
  window.top = window;
  runInNewContext(source, {
    window,
    document: { currentScript: { dataset: { platform: "ios" } } },
    URL,
  });
  const visit = window.damaiNative.openWeb;
  assert.equal(await visit("https://example.org"), false);
  userActivation.isActive = true;
  for (const target of [
    "javascript:alert(1)",
    "data:,text",
    "/private",
    "file:///private",
    "//example.org",
    "https://",
    "https://user:x@host",
    "https://example.org/" + "a".repeat(8192),
  ])
    assert.equal(await visit(target), false);
  assert.equal(await visit("https://EXAMPLE.org/reading?q=sea level#five"), true);
  assert.deepEqual(
    calls.map(({ op, url }) => [op, url]),
    [["web", "https://example.org/reading?q=sea%20level#five"]],
  );
});
