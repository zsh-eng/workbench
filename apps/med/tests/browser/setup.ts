// The browser test files share one page per worker (isolate: false in
// vitest.config.ts), so that the app loads once and not once per file. Each
// file starts as in a page of its own: the first page's size and no saved
// state, whatever the file before it left. The page hears the cleared storage
// as it would another window's clear, so that what the app keeps of it reads
// anew.
import { beforeAll } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

const start = ((
  globalThis as { __medTestPage?: { width: number; height: number } }
).__medTestPage ??= { width: innerWidth, height: innerHeight });
localStorage.clear();
sessionStorage.clear();
dispatchEvent(new StorageEvent("storage", { key: null, storageArea: localStorage }));
await page.viewport(start.width, start.height);

// Vitest reuses the page but imports each spec's components later. StyleX
// collects their rules during transform. Load them before measuring layout,
// even when no other component happened to use the same atomic class.
beforeAll(async () => {
  const previous = document.querySelector("link[data-med-test-styles]");
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/virtual:stylex.css?t=" + performance.now();
  link.dataset.medTestStyles = "";
  await new Promise<void>((resolve, reject) => {
    link.onload = () => resolve();
    link.onerror = () => reject(Error("Could not load the test styles"));
    document.head.append(link);
  });
  previous?.remove();
});
