import { expect, type Page } from "@playwright/test";
import { button, test } from "./steps";
import { attach, input, journal, rows, tabs } from "./journal-steps";

// Real MediaRecorder, playback and IndexedDB. Use a locally generated
// oscillator for input; the tests never request a physical microphone.
async function sound(p: Page) {
  await p.evaluate(() => {
    const streams: MediaStream[] = [];
    Object.defineProperty(window, "activeInputs", {
      get: () =>
        streams.reduce(
          (n, s) => n + s.getTracks().filter((t) => t.readyState === "live").length,
          0,
        ),
    });
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: {
        getUserMedia: async () => {
          const context = new AudioContext(),
            tone = context.createOscillator(),
            amp = context.createGain(),
            output = context.createMediaStreamDestination();
          tone.connect(amp).connect(output);
          tone.frequency.value = 160;
          amp.gain.value = 0.025;
          await context.resume();
          tone.start();
          tone.stop(context.currentTime + 12);
          tone.onended = () => void context.close();
          streams.push(output.stream);
          return output.stream;
        },
      },
    });
  });
}
async function held(p: Page) {
  const mic = button(p, "Record voice message");
  await expect(mic).toBeEnabled();
  const rect = (await mic.boundingBox())!;
  const x = rect.x + rect.width / 2,
    y = rect.y + rect.height / 2;
  await p.mouse.move(x, y);
  await p.mouse.down();
  await expect(button(p, "Stop recording")).toBeVisible();
  await expect(p.locator("[data-composer]")).toContainText(/0:0[1-9]/);
  return { x, y };
}
const inputs = (p: Page) => p.evaluate(() => Reflect.get(window, "activeInputs"));
test("holding previews a recording, suspends the microphone and keeps an unsent clip local across a reload", async ({
  app,
}) => {
  await journal(app);
  await sound(app);
  await held(app);
  await app.mouse.up();
  await expect(button(app, "Play recording")).toBeEnabled();
  await expect.poll(() => inputs(app)).toBe(0);
  await expect(rows(app)).toHaveCount(0);
  await input(app).fill("Under the jetty.");
  await tabs(app, "Notes").click();
  await app.reload();
  await journal(app);
  await expect(input(app)).toHaveValue("Under the jetty.");
  await expect(button(app, "Play recording")).toBeEnabled();
  await button(app, "Send message").click();
  await expect(rows(app)).toContainText("Under the jetty.");
  await expect(rows(app).getByRole("slider")).toBeEnabled();
  await button(app, "Play recording").click();
  await expect(button(app, "Pause recording")).toBeVisible();
  await tabs(app, "Notes").click();
  await journal(app);
  await expect(button(app, "Play recording")).toBeEnabled();
  await expect
    .poll(() =>
      app
        .locator("audio")
        .first()
        .evaluate((a) => a instanceof HTMLAudioElement && a.paused),
    )
    .toBe(true);
});
test("sliding left discards, sliding up locks and leaving Journal stops capture without sending", async ({
  app,
}) => {
  await journal(app);
  await sound(app);
  let point = await held(app);
  await app.mouse.move(point.x - 120, point.y, { steps: 4 });
  await expect(app.getByText("Release to discard")).toBeVisible();
  await app.mouse.up();
  await expect.poll(() => inputs(app)).toBe(0);
  await expect(button(app, "Play recording")).not.toBeVisible();
  point = await held(app);
  await app.mouse.move(point.x, point.y - 90, { steps: 4 });
  await app.mouse.up();
  await expect(button(app, "Stop recording")).toBeVisible();
  await expect.poll(() => inputs(app)).toBe(1);
  await tabs(app, "Notes").click();
  await expect.poll(() => inputs(app)).toBe(0);
  await journal(app);
  await expect(button(app, "Play recording")).toBeEnabled();
  await button(app, "Remove attachment").click();
  await expect(rows(app)).toHaveCount(0);
  await attach(app, "Voice");
  await expect.poll(() => inputs(app)).toBe(1);
  await button(app, "Discard recording").click();
  await expect.poll(() => inputs(app)).toBe(0);
  await expect(button(app, "Record voice message")).toBeVisible();
});

test("releasing while permission is pending cannot start a late recording or interrupt a new one", async ({
  app,
}) => {
  await journal(app);
  await sound(app);
  await app.evaluate(() => {
    const devices = navigator.mediaDevices,
      original = devices.getUserMedia.bind(devices);
    const permission = Promise.withResolvers<void>();
    let starts = 0;
    const record = MediaRecorder.prototype.start;
    MediaRecorder.prototype.start = function (...args) {
      starts++;
      record.apply(this, args);
    };
    Object.defineProperty(window, "recordingsStarted", { get: () => starts });
    Object.defineProperty(window, "allowLateInput", { value: permission.resolve });
    devices.getUserMedia = async (...args) => {
      devices.getUserMedia = original;
      const stream = await original(...args);
      Reflect.set(window, "requestedAt", performance.now());
      await permission.promise;
      return stream;
    };
  });
  const mic = button(app, "Record voice message");
  await mic.hover();
  await app.mouse.down();
  await expect(app.locator("[data-composer]")).toContainText("Microphone…");
  await app.waitForFunction(() => performance.now() - Reflect.get(window, "requestedAt") > 390);
  await app.mouse.up();
  await expect(mic).toBeVisible();
  await attach(app, "Voice");
  await expect.poll(() => inputs(app)).toBe(2);
  await app.evaluate(() => Reflect.get(window, "allowLateInput")());
  await expect.poll(() => inputs(app)).toBe(1);
  await expect(button(app, "Stop recording")).toBeVisible();
  expect(await app.evaluate(() => Reflect.get(window, "recordingsStarted"))).toBe(1);
  await button(app, "Discard recording").click();
  await expect.poll(() => inputs(app)).toBe(0);
  await expect(rows(app)).toHaveCount(0);
});
