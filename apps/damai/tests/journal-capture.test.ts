import { afterEach, expect, it, vi } from "vite-plus/test";
import { locate, pickPhotos, preparePhoto, recordVoice } from "../src/journal/capture";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

function page() {
  const host = Object.assign(new EventTarget(), {
    top: {} as EventTarget,
    setTimeout,
    damaiNative: { platform: "android", pickJournalPhotos: vi.fn() },
  });
  host.top = host;
  const doc = Object.assign(new EventTarget(), { hidden: false });
  const nav = {
    userActivation: { isActive: true },
    mediaDevices: { getUserMedia: vi.fn() },
    geolocation: { watchPosition: vi.fn().mockReturnValue(0), clearWatch: vi.fn() },
  };
  vi.stubGlobal("window", host);
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", nav);
  return { host, doc, nav };
}

it("never opens media or location for an inactive page, subframe or missing gesture", async () => {
  const { host, doc, nav } = page();
  for (const cause of ["gesture", "hidden", "subframe"]) {
    nav.userActivation.isActive = cause !== "gesture";
    doc.hidden = cause === "hidden";
    host.top = cause === "subframe" ? new EventTarget() : host;
    await expect(pickPhotos(true)).rejects.toThrow(/tap/);
    await expect(locate()).rejects.toThrow(/tap/);
    await expect(recordVoice(vi.fn())).rejects.toThrow(/tap/);
  }
  expect(host.damaiNative.pickJournalPhotos).not.toHaveBeenCalled();
  expect(nav.mediaDevices.getUserMedia).not.toHaveBeenCalled();
  expect(nav.geolocation.watchPosition).not.toHaveBeenCalled();
});

it("picks at most twelve still photos, with the same size and type limits at preparation", async () => {
  const { host } = page();
  const picker = host.damaiNative.pickJournalPhotos;
  const file = new File(["synthetic"], "test.jpg", { type: "image/jpeg" });
  picker
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(Array(12).fill({ file }))
    .mockResolvedValueOnce(Array(13).fill({ file }));
  await expect(pickPhotos(true)).resolves.toEqual([]);
  expect(picker).toHaveBeenCalledWith(true);
  await expect(pickPhotos(false)).resolves.toHaveLength(12);
  await expect(pickPhotos(false)).rejects.toThrow(/12 photos/);
  const tooBig = Object.defineProperty(file, "size", { value: 32 * 1024 * 1024 + 1 });
  picker.mockResolvedValueOnce([{ file: tooBig }]);
  await expect(pickPhotos(false)).rejects.toThrow(/32 MiB/);
  await expect(preparePhoto({ file: tooBig })).rejects.toThrow(/32 MiB/);
  await expect(
    preparePhoto({ file: new File(["a"], "a.svg", { type: "image/svg+xml" }) }),
  ).rejects.toThrow(/supported/);
  await expect(preparePhoto({ file: new File([], "a.png") })).rejects.toThrow(/empty/);
});

it("keeps the original dimensions and bytes when only a smaller native preview is decodable", async () => {
  const { doc } = page();
  const file = new File(["original"], "test.heic", { type: "image/heic" });
  const preview = new Blob(["preview"], { type: "image/jpeg" });
  const image = { width: 640, height: 1280, close: vi.fn() };
  const decode = vi.fn().mockResolvedValue(image);
  vi.stubGlobal("createImageBitmap", decode);
  const canvas = {
    width: 0,
    height: 0,
    getContext: () => ({ fillRect: vi.fn(), drawImage: vi.fn() }),
    toBlob(callback: BlobCallback) {
      expect([this.width, this.height]).toEqual([480, 960]);
      callback(new Blob(["thumbnail"], { type: "image/jpeg" }));
    },
  };
  Object.assign(doc, { createElement: () => canvas });
  const result = await preparePhoto({ file, preview, width: 2016, height: 4032, takenAt: 45 });
  expect(decode.mock.calls[0][0]).toBe(preview);
  expect(result.original).toBe(file);
  expect([result.width, result.height, result.takenAt]).toEqual([2016, 4032, 45]);
  expect(await result.thumbnail.text()).toBe("thumbnail");
  expect(image.close).toHaveBeenCalledTimes(1);
});

it("releases one-shot location watches after success, denial and background cancellation", async () => {
  const { host, nav } = page();
  const { watchPosition, clearWatch } = nav.geolocation;
  const first = locate();
  const coords = { latitude: 1, longitude: 2, accuracy: 45 };
  watchPosition.mock.calls[0][0]({ coords });
  await expect(first).resolves.toEqual(coords);
  expect(clearWatch).toHaveBeenCalledExactlyOnceWith(0);
  const second = locate();
  watchPosition.mock.calls[1][1]({ code: 1 });
  await expect(second).rejects.toThrow(/Allow location/);
  const third = locate();
  host.dispatchEvent(new Event("damai:capture-stop"));
  watchPosition.mock.calls[2][0]({ coords });
  await expect(third).rejects.toMatchObject({ name: "AbortError" });
  expect(clearWatch).toHaveBeenCalledTimes(3);
});

class Recorder {
  static latest: Recorder;
  static isTypeSupported(type: string) {
    return type === "audio/webm;codecs=opus";
  }
  state = "inactive";
  ondataavailable?: (event: { data: Pick<Blob, "size"> }) => void;
  onstop?: () => void;
  onerror?: () => void;
  drain = true;
  constructor(
    _: unknown,
    readonly options: MediaRecorderOptions,
  ) {
    Recorder.latest = this;
  }
  start() {
    this.state = "recording";
  }
  stop() {
    this.state = "inactive";
    if (this.drain)
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob(["end"], { type: this.options.mimeType }) });
        this.onstop?.();
      });
  }
}

function voice() {
  const state = page();
  const track = { stop: vi.fn(), onended: null };
  const stream = { getTracks: () => [track], getAudioTracks: () => [track] };
  const permission = state.nav.mediaDevices.getUserMedia.mockResolvedValue(stream);
  vi.stubGlobal("MediaRecorder", Recorder);
  return { ...state, track, stream, permission };
}

it("stops the mic exactly once on interruption and keeps a playable draft including its last chunk", async () => {
  const { permission, host, track } = voice();
  const interrupted = vi.fn();
  const draft = await recordVoice(vi.fn(), interrupted);
  expect(permission).toHaveBeenCalledWith({ audio: { channelCount: { ideal: 1 } }, video: false });
  await expect(recordVoice(vi.fn())).rejects.toThrow(/current recording/);
  Recorder.latest.ondataavailable?.({
    data: new Blob(["start"], { type: "audio/webm;codecs=opus" }),
  });
  host.dispatchEvent(new Event("damai:capture-stop"));
  host.dispatchEvent(new Event("pagehide"));
  const partial = draft.stop();
  expect(draft.stop()).toBe(partial);
  const blob = await partial;
  expect(blob.type).toBe("audio/webm");
  expect(await blob.text()).toBe("startend");
  expect(interrupted).toHaveBeenCalledTimes(1);
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it("collects the recorder's final data even if its error event arrives first", async () => {
  const { track } = voice();
  const interrupted = vi.fn();
  const draft = await recordVoice(vi.fn(), interrupted);
  Recorder.latest.onerror?.();
  const blob = await draft.stop();
  expect(await blob.text()).toBe("end");
  expect(interrupted).toHaveBeenCalledTimes(1);
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it("aborts before a late microphone grant and stops any late stream without recording", async () => {
  const { doc, permission, track, stream } = voice();
  const pending = Promise.withResolvers<typeof stream>();
  permission.mockReturnValueOnce(pending.promise);
  const recording = recordVoice(vi.fn());
  doc.hidden = true;
  doc.dispatchEvent(new Event("visibilitychange"));
  await expect(recording).rejects.toMatchObject({ name: "AbortError" });
  pending.resolve(stream);
  await Promise.resolve();
  expect(track.stop).toHaveBeenCalledTimes(1);
});

it("discard after an interruption cannot return an old draft and oversize audio releases the mic", async () => {
  const { host, track } = voice();
  const discard = await recordVoice(vi.fn());
  host.dispatchEvent(new Event("pagehide"));
  await Promise.resolve();
  discard.cancel();
  await expect(discard.stop()).rejects.toMatchObject({ name: "AbortError" });
  const over = await recordVoice(vi.fn());
  Recorder.latest.ondataavailable?.({ data: { size: 64 * 1024 * 1024 + 1 } });
  await expect(over.stop()).rejects.toThrow(/64 MiB/);
  expect(track.stop).toHaveBeenCalledTimes(2);
});

it("times out a stalled recorder after releasing the microphone and accepts another recording", async () => {
  vi.useFakeTimers();
  const { track } = voice();
  const first = await recordVoice(vi.fn());
  Recorder.latest.drain = false;
  const stopped = expect(first.stop()).rejects.toThrow(/didn’t finish/);
  expect(track.stop).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(6001);
  await stopped;
  const second = await recordVoice(vi.fn());
  second.cancel();
  await expect(second.stop()).rejects.toMatchObject({ name: "AbortError" });
  expect(track.stop).toHaveBeenCalledTimes(2);
});
