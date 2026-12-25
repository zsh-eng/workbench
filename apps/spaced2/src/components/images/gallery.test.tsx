import { expect, spyOn, test } from "bun:test";
import { click, render, until } from "../../../tests/dom";
import { imagePersistedDb } from "@/lib/images/db";
import ImagePickerResponsive from "./image-picker-responsive";
import ImagesRoute from "@/routes/ImagesRoute";

Object.assign(globalThis, { NodeFilter: window.NodeFilter });
const imageUrl = "https://images.test/files/gallery-test";
async function seed() {
  const content = new Blob(["image"]);
  await imagePersistedDb.images.put({
    url: imageUrl,
    altText: "Gallery test",
    cachedAt: Date.now(),
    thumbnail: content,
    size: 10,
  });
  await imagePersistedDb.imageBlobs.put({ url: imageUrl, content });
}
async function cleanup() {
  await imagePersistedDb.images.delete(imageUrl);
  await imagePersistedDb.imageBlobs.delete(imageUrl);
}

test("gallery has native named image buttons and releases thumbnail and preview URLs", async () => {
  await seed();
  const create = spyOn(URL, "createObjectURL");
  const revoke = spyOn(URL, "revokeObjectURL");
  const view = await render(<ImagesRoute />);
  try {
    const selector = 'button[aria-label="View image: Gallery test"]';
    await until(() => !!view.container.querySelector(selector));
    const button = view.container.querySelector<HTMLButtonElement>(selector)!;
    expect(button.type).toBe("button");
    await click(button);
    await until(() => !!document.querySelector('dialog img[src^="blob:"]'));
    expect(create.mock.results.length).toBeGreaterThanOrEqual(2);
  } finally {
    try {
      await view.unmount();
      expect(revoke.mock.calls.length).toBe(create.mock.results.length);
    } finally {
      create.mockRestore();
      revoke.mockRestore();
      await cleanup();
    }
  }
});

test("recent-image clipboard failure keeps picker open for retry", async () => {
  await seed();
  const clipboard = spyOn(navigator.clipboard, "writeText").mockRejectedValueOnce(
    new Error("Clipboard blocked"),
  );
  clipboard.mockResolvedValue(undefined);
  let closes = 0;
  const view = await render(
    <ImagePickerResponsive
      open
      onOpenChange={() => {
        closes++;
      }}
    />,
  );
  try {
    const selector = 'button[aria-label="Copy image link: Gallery test"]';
    await until(() => !!document.querySelector(selector));
    const button = document.querySelector<HTMLButtonElement>(selector)!;
    expect(button.type).toBe("button");
    await click(button);
    expect(closes).toBe(0);
    await click(button);
    expect(closes).toBe(1);
  } finally {
    await view.unmount();
    clipboard.mockRestore();
    await cleanup();
  }
});
