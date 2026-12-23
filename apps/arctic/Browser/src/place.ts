export type Position = {
  index: number;
  anchor: string;
  fraction: number;
  progress: number;
  savedAt: number;
};

// Match Resources/reader-position.js. Heading counts can differ across
// extractions, so confirm the text before trusting an index.
const blocks = () => [
  ...document.querySelectorAll(".article :is(h1,h2,h3,p,li,pre)"),
];
const anchor = (node: Element) =>
  node.textContent.trim().replace(/\s+/g, " ").slice(0, 180);
const height = () => document.documentElement.scrollHeight - window.innerHeight;
const top = 64;

export function restorePlace(share: number, saved?: Position) {
  if (!share) return;
  let y = share * height();
  if (saved?.anchor) {
    const nodes = blocks();
    const indexed = nodes[saved.index];
    const node =
      indexed && anchor(indexed) === saved.anchor
        ? indexed
        : nodes.find((node) => anchor(node) === saved.anchor);
    if (node) {
      const rect = node.getBoundingClientRect();
      // The opening animation translates the sheet by 14px. Read the
      // untransformed layout, even on the animation's first frame.
      const sheet = node.closest(".article")!;
      const { transform } = getComputedStyle(sheet);
      const offset =
        transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
      y =
        window.scrollY + rect.top - offset + saved.fraction * rect.height - top;
    }
  }
  window.scrollTo({ top: y, behavior: "instant" });
}

export function capturePlace(): Position {
  const last = window.scrollY;
  const nodes = blocks();
  const index = nodes.findIndex(
    (node) => node.getBoundingClientRect().bottom > top + 1,
  );
  const node = nodes[index];
  const rect = node?.getBoundingClientRect();
  return {
    index,
    anchor: node ? anchor(node) : "",
    fraction: rect ? (top - rect.top) / Math.max(1, rect.height) : 0,
    progress: Math.max(0, Math.min(1, last / height())),
    savedAt: Date.now(),
  };
}

// Looking up a quote can scroll again as fonts and images settle. Until
// the reader starts scrolling, leave their existing checkpoint alone.
export function afterScrollInput(start: () => void) {
  const controller = new AbortController();
  const options = { passive: true, signal: controller.signal };
  const resume = () => {
    controller.abort();
    start();
  };
  window.addEventListener("wheel", resume, options);
  window.addEventListener("touchmove", resume, options);
  window.addEventListener(
    "keydown",
    (e) => {
      if (
        [
          "ArrowDown",
          "ArrowUp",
          "PageDown",
          "PageUp",
          "Home",
          "End",
          " ",
        ].includes(e.key)
      )
        resume();
    },
    options,
  );
  window.addEventListener(
    "pointerdown",
    (e) => {
      if (e.clientX >= document.documentElement.clientWidth) resume();
    },
    options,
  );
  return () => controller.abort();
}
