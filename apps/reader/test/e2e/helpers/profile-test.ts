import { test as base } from "./fixtures";

// WebKit keeps no Blob in IndexedDB for a context without a profile, and the
// Reader keeps its books there. Each test gets a new profile instead.
export const test = base.extend({
  context: async (
    {
      playwright,
      browserName,
      viewport,
      hasTouch,
      isMobile,
      userAgent,
      deviceScaleFactor,
      baseURL,
    },
    use,
    testInfo,
  ) => {
    const context = await playwright[browserName].launchPersistentContext(
      testInfo.outputPath("profile"),
      {
        viewport,
        hasTouch,
        isMobile,
        userAgent,
        deviceScaleFactor,
        baseURL,
        serviceWorkers: "block",
      },
    );
    await use(context);
    await context.close();
  },
});
