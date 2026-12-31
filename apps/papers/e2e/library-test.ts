import { test as base, webkit } from "@playwright/test";

// The ephemeral WebKit profile rejects the blobs used by Papers’ IndexedDB.
// Use a fresh, on-disk library for each integration test, as on a real phone.
export const test = base.extend({
  context: async ({ context, browserName, baseURL, viewport }, use, info) => {
    if (browserName !== "webkit") return use(context);
    const library = await webkit.launchPersistentContext(info.outputPath("webkit"), {
      baseURL,
      viewport,
    });
    try {
      await use(library);
    } finally {
      await library.close();
    }
  },
});
