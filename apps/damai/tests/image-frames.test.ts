import "fake-indexeddb/auto";
import { expect, it } from "vite-plus/test";
import { imageFrame } from "../src/vault/imageFrames";
import { Vault } from "../src/vault/store";
import { newAsset, sha, renameEntry, trashEntry } from "../src/vault/records";
import { seedSample } from "../src/vault/sample";

it("uses bounded image headers and ignores missing or truncated fields", () => {
  const headers = [
    "89504e470d0a1a0a0000000d494844520000005000000030",
    "474946383961500030000000",
    "ffd8ffe0000600000000ffc00011080030005003",
    "524946460000000057454250565038580a000000000000004f00002f0000",
    "5249464600000000574542505650384c0a0000002f4fc00b000000000000",
    "524946460000000057454250565038200a00000000000000000050003000",
  ];
  for (const hex of headers) {
    const bytes = Uint8Array.from(Buffer.from(hex, "hex"));
    expect(imageFrame(bytes.buffer)).toEqual({ width: 80, height: 48 });
    for (let n = 0; n < bytes.length; n++)
      expect(() => imageFrame(bytes.slice(0, n).buffer)).not.toThrow();
  }
  expect(imageFrame(new TextEncoder().encode('<svg viewBox="0 0 80 48" />').buffer)).toEqual({
    width: 80,
    height: 48,
  });
  expect(
    imageFrame(new TextEncoder().encode('<svg width="1e10" height="-4"/>').buffer),
  ).toBeUndefined();
});

it("keeps image geometry through offline reopen and rename without changing portable entries", async () => {
  const id = crypto.randomUUID();
  const first = await Vault.open(id);
  try {
    await seedSample(first);
  } finally {
    first.close();
  }
  const v = await Vault.open(id);
  try {
    const hint = (target: string, syntax: "wiki" | "markdown" = "wiki") => {
      const id = v.images.resolve(
        v.byPath("Coast/The shape of silence.md")!,
        target,
        syntax,
        (name, except) => v.byPath(name, except),
      );
      return id ? v.images.size(id) : undefined;
    };
    const frame = { width: 1240, height: 396 };
    const img = v.byPath("Media/Soundings.svg")!;
    expect(img.asset).not.toHaveProperty("frame");
    expect(hint("Soundings.svg")).toEqual(frame);
    const [renamed] = await v.commit([renameEntry(img, "Map.svg", v.actor)]);
    expect(hint("Soundings.svg")).toBeUndefined();
    expect(hint("Map.svg")).toEqual(frame);
    const file = new Blob(['<svg width="132" height="96"></svg>'], { type: "image/svg+xml" }),
      digest = await sha(await file.arrayBuffer());
    const second = newAsset("B/Map.svg", { type: file.type, size: file.size, digest }, v.actor);
    await v.commit([second], { files: new Map([[digest, file]]) });
    expect(hint("../B/Map.svg", "markdown")).toEqual({ width: 132, height: 96 });
    expect(hint("B/Map.svg")).toEqual({ width: 132, height: 96 });
    await v.commit([trashEntry(renamed!, true, v.actor)]);
    expect(hint("Map.svg")).toEqual({ width: 132, height: 96 });
  } finally {
    v.close();
  }
});
