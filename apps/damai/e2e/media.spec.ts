import { expect } from "@playwright/test";
import { addNote, editor, field, focus, key, open, panes, run, test } from "./steps";

// Silent, unsigned 8-bit PCM works without a platform-specific video codec.
function clip(seconds: number) {
  const rate = 8000;
  const bytes = rate * seconds;
  const buffer = Buffer.alloc(44 + bytes, 128);
  buffer.write("RIFF", 0);
  buffer.writeUInt32LE(36 + bytes, 4);
  buffer.write("WAVEfmt ", 8);
  buffer.writeUInt32LE(16, 16);
  buffer.writeUInt16LE(1, 20);
  buffer.writeUInt16LE(1, 22);
  buffer.writeUInt32LE(rate, 24);
  buffer.writeUInt32LE(rate, 28);
  buffer.writeUInt16LE(1, 32);
  buffer.writeUInt16LE(8, 34);
  buffer.write("data", 36);
  buffer.writeUInt32LE(bytes, 40);
  return { name: "clip.wav", mimeType: "audio/wav", buffer };
}

test("saving another pane preserves playback until the embedded file changes", async ({ app }) => {
  const picker = app.locator("#pick-files");
  await picker.setInputFiles(clip(20));
  await expect(focus(app)).toHaveAttribute("aria-label", "clip.wav");
  await key(app, "F2");
  await app.getByRole("textbox", { name: "Rename or move" }).fill("Recordings/clip.wav");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Recordings/clip.wav");
  await addNote(app, "Transcript", "Start");
  await addNote(app, "Playback", "# Session\n\n![[clip.wav]]\n\n![[Transcript]]\n\nEnd");
  await open(app, "Transcript", true);
  await expect(panes(app)).toHaveCount(2);
  await expect(editor(app)).toBeFocused();
  const source = app.locator('[data-pane][aria-label="Playback.md"]');
  const audio = source.locator("audio");
  const playing = await audio.evaluateHandle(async (node: HTMLAudioElement) => {
    node.muted = true;
    await node.play();
    let reads = 0;
    const get = IDBObjectStore.prototype.get;
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === "objects") reads++;
      return get.call(this, key);
    };
    return {
      node,
      finish() {
        IDBObjectStore.prototype.get = get;
        return reads;
      },
    };
  });
  await app.keyboard.insertText(" checkpoint");
  await key(app, "Mod+s");
  // A sibling transclusion proves that the checkpoint reached this pane.
  await expect(source.locator(".dm-note-embed")).toContainText("checkpoint");
  const time = await playing.evaluate(({ node }) => node.currentTime);
  await expect
    .poll(() => playing.evaluate(({ node }) => node.currentTime))
    .toBeGreaterThan(time + 0.3);
  expect(await playing.evaluate(({ node }) => node.isConnected && !node.paused)).toBe(true);
  expect(await playing.evaluate(({ finish }) => finish())).toBe(0);

  // An exact path now shadows the nested clip without an intervening miss.
  await picker.setInputFiles(clip(6));
  await expect(focus(app)).toHaveAttribute("aria-label", "clip.wav");
  await expect(audio).toHaveJSProperty("duration", 6);
  expect(await playing.evaluate(({ node }) => !node.isConnected && node.paused)).toBe(true);
  await playing.dispose();
  await run(app, "Move to Trash");
  await expect(audio).toHaveJSProperty("duration", 20);
  await key(app, "Mod+p");
  await field(app).fill("clip.wav");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Recordings/clip.wav");
  await run(app, "Move to Trash");
  await expect(source.locator(".dm-unavailable")).toBeVisible();
});
