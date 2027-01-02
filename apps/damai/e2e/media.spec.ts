import { expect } from "@playwright/test";
import { addNote, button, editor, field, focus, key, open, panes, run, test } from "./steps";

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

test("renaming an audio file from its pane title preserves the extension", async ({ app }) => {
  await app.locator("#pick-files").setInputFiles(clip(2));
  await button(app, "Rename clip.wav").click();
  await expect(app.getByRole("textbox", { name: "Filename" })).toBeFocused();
  await app.keyboard.type("Interview");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Interview.wav");
  await expect(button(app, "Rename Interview.wav")).toBeVisible();
});

test("saving another pane preserves playback until the embedded file changes", async ({ app }) => {
  const picker = app.locator("#pick-files");
  await picker.setInputFiles(clip(20));
  await expect(focus(app)).toHaveAttribute("aria-label", "clip.wav");
  await run(app, "Move to folder");
  await app.getByRole("combobox", { name: "Search folders" }).fill("Recordings");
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
  await key(app, "Mod+o");
  await field(app).fill("clip.wav");
  await key(app, "Enter");
  await expect(focus(app)).toHaveAttribute("aria-label", "Recordings/clip.wav");
  await run(app, "Move to Trash");
  await expect(source.locator(".dm-unavailable")).toBeVisible();
});

test("moving an open note re-resolves its relative image and reserves the new size", async ({
  app,
}) => {
  async function move(path: string) {
    await run(app, "Move to folder");
    await app.getByRole("combobox", { name: "Search folders" }).fill(path.split("/")[0]);
    await app.getByRole("checkbox", { name: "Update links to this file" }).click();
    await app.getByRole("option", { selected: true }).click();
    await expect(focus(app)).toHaveAttribute("aria-label", path);
  }
  async function map(folder: string, width: number, height: number, padding = "") {
    await app.locator("#pick-files").setInputFiles({
      name: "map.svg",
      mimeType: "image/svg+xml",
      buffer: Buffer.from(
        padding + `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"/>`,
      ),
    });
    await expect(focus(app)).toHaveAttribute("aria-label", "map.svg");
    await move(folder + "/map.svg");
  }
  await map("North", 180, 90);
  await map("South", 90, 135);
  // Valid image, but the bounded header probe cannot see its dimensions.
  await map("East", 240, 80, " ".repeat(4100));
  await addNote(app, "North/Atlas", "![[./map.svg|180]]\n\nEnd");
  const host = editor(app).locator(".dm-embed-preview .dm-preview-body");
  const image = host.locator("img");
  const frame = host.locator(".dm-image-frame");
  const check = async (folder: string, width: number, height: number) => {
    await expect(host).toHaveAttribute("title", folder + "/map.svg");
    // WebKit can report the rendered width for an SVG. Verify the blob itself.
    const source = await image.evaluate(async (img: HTMLImageElement) => {
      await img.decode();
      return (await fetch(img.src)).text();
    });
    expect(source).toContain(`width="${width}"`);
    await expect(image).toHaveCSS("width", "180px");
    await expect(image).toHaveCSS("height", height + "px");
  };
  await check("North", 180, 90);
  await expect(frame).toBeVisible();
  await move("South/Atlas.md");
  await check("South", 90, 270);
  await expect(frame).toBeVisible();
  await move("East/Atlas.md");
  await check("East", 240, 60);
  await expect(frame).toHaveCount(0);
  await move("North/Atlas.md");
  await check("North", 180, 90);
  await expect(frame).toBeVisible();
});
