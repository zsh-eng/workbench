import assert from "node:assert/strict";
import { test } from "node:test";
import {
  appleCapture,
  locateApple,
  pickApplePhotos,
  recordAppleVoice,
} from "../../src/journal/apple-capture.ts";

function phone(t, receive) {
  const calls = [];
  const host = new EventTarget();
  host.damaiNative = { platform: "ios" };
  host.webkit = {
    messageHandlers: {
      damaiCapture: {
        async postMessage(packet) {
          calls.push(packet);
          return packet.op === "cancel" ? true : receive(packet);
        },
      },
    },
  };
  globalThis.window = host;
  t.after(() => delete globalThis.window);
  return calls;
}

const chunk = 192 * 1024;
function encoded(bytes, offset) {
  return bytes.subarray(offset, offset + chunk).toString("base64");
}

await test("capture is inert and confined to the iOS host", (t) => {
  assert.equal(appleCapture(), false);
  const calls = phone(t, assert.fail);
  assert.equal(appleCapture(), true);
  window.damaiNative.platform = "macos";
  assert.equal(appleCapture(), false);
  assert.deepEqual(calls, []);
});

await test("ordered photos keep original bytes, date, type, name and separate JPEG preview", async (t) => {
  const photos = [Buffer.alloc(chunk * 2 + 1, 203), Buffer.alloc(23, 8)];
  const preview = Buffer.alloc(57, 42);
  let index = -1;
  const calls = phone(t, ({ op, offset, preview: small }) => {
    if (op === "photos") return 2;
    if (op === "next") {
      index++;
      return {
        name: index ? "Bay.jpg" : "海岸.heic",
        type: index ? "image/jpeg" : "image/heic",
        size: photos[index].length,
        modified: 41,
        takenAt: 27,
        width: 3024,
        height: 4032,
        preview: index ? undefined : preview.length,
      };
    }
    assert.equal(op, "read");
    return encoded(small ? preview : photos[index], offset);
  });
  const [first, last] = await pickApplePhotos(false);
  assert.equal(first.file.name, "海岸.heic");
  assert.equal(first.file.type, "image/heic");
  assert.equal(first.file.lastModified, 41);
  assert.equal(first.takenAt, 27);
  assert.equal(first.width, 3024);
  assert.equal(first.height, 4032);
  assert.deepEqual(Buffer.from(await first.file.arrayBuffer()), photos[0]);
  assert.equal(first.preview.type, "image/jpeg");
  assert.deepEqual(Buffer.from(await first.preview.arrayBuffer()), preview);
  assert.equal(last.file.name, "Bay.jpg");
  assert.deepEqual(Buffer.from(await last.file.arrayBuffer()), photos[1]);
  assert.equal(last.preview, undefined);
  assert.equal(calls.at(-1).op, "cancel");
  assert.equal(new Set(calls.map((p) => p.session)).size, 1);
});

await test("photo rejection, bad chunks and cancelled pickers always release their own session", async (t) => {
  let count = 0;
  let size = 32 * 1024 * 1024 + 1;
  const calls = phone(t, ({ op }) => {
    if (op === "photos" || op === "camera") return count;
    if (op === "next") return { name: "A.jpg", type: "image/jpeg", size, modified: 22 };
    if (op === "read") return "AQ==";
    assert.fail(op);
  });
  assert.deepEqual(await pickApplePhotos(true), []);
  count = 13;
  await assert.rejects(pickApplePhotos(false), /incomplete/);
  count = 1;
  await assert.rejects(pickApplePhotos(false), /size limit/);
  size = 2;
  await assert.rejects(pickApplePhotos(false), /incomplete/);
  const closed = calls.filter((p) => p.op === "cancel");
  assert.equal(closed.length, 4);
  assert.equal(new Set(closed.map((p) => p.session)).size, 4);
  assert.equal(calls.filter((p) => p.op === "read").length, 1);
});

await test("a frozen microphone reports interruption once and Stop returns the partial clip", async (t) => {
  const clip = Buffer.alloc(chunk + 51, 12);
  let level = 1.3;
  const calls = phone(t, ({ op, offset }) => {
    if (op === "record") return true;
    if (op === "level") {
      const result = level;
      level = null;
      return result;
    }
    if (op === "stop") return clip.length;
    if (op === "read") return encoded(clip, offset);
    assert.fail(op);
  });
  const interrupted = Promise.withResolvers();
  const levels = [];
  const voice = await recordAppleVoice((value) => levels.push(value), interrupted.resolve);
  await interrupted.promise;
  assert.deepEqual(levels, [1]);
  const pending = voice.stop();
  assert.equal(voice.stop(), pending);
  const audio = await pending;
  assert.equal(audio.type, "audio/mp4");
  assert.deepEqual(Buffer.from(await audio.arrayBuffer()), clip);
  voice.cancel();
  assert.equal(calls.filter((p) => p.op === "cancel").length, 1);
});

await test("voice denial, page exit and size failures do not leak a live session", async (t) => {
  let denied = true;
  const calls = phone(t, ({ op }) => {
    if (op === "record" && denied) throw "Allow Microphone access for Damai in Settings.";
    if (op === "level") return 0.4;
    if (op === "stop") return 64 * 1024 * 1024 + 1;
    return true;
  });
  await assert.rejects(
    recordAppleVoice(() => {}),
    /Microphone/,
  );
  denied = false;
  const leaving = await recordAppleVoice(() => {});
  window.dispatchEvent(new Event("pagehide"));
  await assert.rejects(leaving.stop(), { name: "AbortError" });
  const oversized = await recordAppleVoice(() => {});
  await assert.rejects(oversized.stop(), /size limit/);
  assert.equal(
    calls.some((p) => p.op === "read"),
    false,
  );
  assert.equal(calls.filter((p) => p.op === "cancel").length, 3);
});

await test("late meter replies do not leak into a new recording", async (t) => {
  const stale = Promise.withResolvers();
  const calls = phone(t, ({ op }) => {
    if (op === "record") return true;
    if (op === "level") return stale.promise;
    assert.fail(op);
  });
  const levels = [];
  const first = await recordAppleVoice((level) => levels.push(["first", level]));
  first.cancel();
  const second = await recordAppleVoice((level) => levels.push(["second", level]));
  stale.resolve(0.42);
  await new Promise((resolve) => setImmediate(resolve));
  second.cancel();
  assert.deepEqual(levels, [["second", 0.42]]);
  const sessions = calls.filter((p) => p.op === "cancel").map((p) => p.session);
  assert.equal(sessions.length, 2);
  assert.notEqual(sessions[0], sessions[1]);
});

await test("manual pin, one fix, location cancellation and invalid coordinates", async (t) => {
  const pin = { latitude: 1, longitude: 2 };
  const fix = { ...pin, accuracy: 10 };
  const results = [pin, fix, null, { ...pin, latitude: 91 }];
  const calls = phone(t, ({ op }) => {
    assert.equal(op, "location");
    return results.shift();
  });
  assert.deepEqual(await locateApple(), pin);
  assert.deepEqual(await locateApple(), fix);
  await assert.rejects(locateApple(), { name: "AbortError" });
  await assert.rejects(locateApple(), /valid location/);
  assert.equal(calls.filter((p) => p.op === "cancel").length, 4);
});

await test("cancellation while the permission prompt is open retires the native session before it can meter", async (t) => {
  const permission = Promise.withResolvers();
  const calls = phone(t, ({ op }) => {
    assert.equal(op, "record");
    return permission.promise;
  });
  const held = new AbortController();
  const voice = recordAppleVoice(assert.fail, assert.fail, held.signal);
  held.abort();
  assert.deepEqual(
    calls.map((p) => p.op),
    ["record", "cancel"],
  );
  assert.equal(calls[0].session, calls[1].session);
  permission.resolve(true);
  await assert.rejects(voice, { name: "AbortError" });
  window.dispatchEvent(new Event("pagehide"));
  assert.equal(calls.length, 2);
});
