import { markFigures } from "./typeset";

export type Position = {
  index: number;
  anchor: string;
  fraction: number;
  progress: number;
  savedAt: number;
};

// Match Resources/reader-position.js. Heading counts can differ across
// extractions, so confirm the text before trusting an index.
function blocks(root?: Element) {
  if (!root)
    return [...document.querySelectorAll(".article :is(h1,h2,h3,p,li,pre)")];
  // An extracted table of contents can repeat every section heading.
  // The publisher may keep it collapsed, in a sidebar, or omit it entirely.
  return [...root.querySelectorAll("h1,h2,h3,p,li,pre")].filter((node) => {
    if (node.closest("nav, [hidden], [role=navigation], #toc, .toc"))
      return false;
    const link = node.querySelector("a[href*='#']");
    return (
      !(link && anchor(link) === anchor(node)) &&
      node.getClientRects().length > 0
    );
  });
}
const anchor = (node: Element) =>
  node.textContent.trim().replace(/\s+/g, " ").slice(0, 180);
const height = () => document.documentElement.scrollHeight - window.innerHeight;
const top = 64;

// Compare positions in this layout, where a paragraph on the phone can
// span a different number of lines than it does on the desktop.
function placeY(share: number, saved?: Position, root?: Element) {
  if (!share) return 0;
  let y = share * height();
  if (saved?.anchor) {
    const nodes = blocks(root);
    const indexed = nodes[saved.index];
    const node =
      indexed && anchor(indexed) === saved.anchor
        ? indexed
        : nodes.find((node) => anchor(node) === saved.anchor);
    if (node) {
      const rect = node.getBoundingClientRect();
      // The opening animation translates the sheet by 14px. Read the
      // untransformed layout, even on the animation's first frame.
      const sheet = root ?? node.closest(".article")!;
      const { transform } = getComputedStyle(sheet);
      const offset =
        transform === "none" ? 0 : new DOMMatrixReadOnly(transform).m42;
      y =
        window.scrollY + rect.top - offset + saved.fraction * rect.height - top;
    }
  }
  return Math.max(0, Math.min(y, height()));
}

export function restorePlace(share: number, saved?: Position, root?: Element) {
  window.scrollTo({ top: placeY(share, saved, root), behavior: "instant" });
}

// Keep the opening checkpoint only until the reader takes over. The
// account shelf and the local study both restore before lazy images arrive.
export function resumePlace(
  share: number,
  saved: Position | undefined,
  restored: () => void,
  compare?: { local: Position; onRemote: (local: Position) => void },
) {
  if (!share) return;
  const prose = document.querySelector<HTMLElement>(".study-sheet .prose");
  // Browsers reserve explicit width/height ratios. Provide a temporary
  // one only for older figures. The CSS leaves inline icons alone.
  const pending =
    prose?.querySelectorAll<HTMLImageElement>("img:not([width][height])") ?? [];
  for (const image of pending) {
    if (!image.naturalWidth && !image.style.aspectRatio)
      image.classList.add("pending-figure");
  }
  if (compare) {
    // Tracking mounts before useTypeset. Account for full-width images
    // before measuring, then keep this choice even as the page settles.
    if (prose?.querySelector("img")) markFigures(prose);
    const { local } = compare;
    if (
      Math.abs(placeY(share, saved) - placeY(local.progress, local)) <=
      window.innerHeight
    ) {
      share = local.progress;
      saved = local;
    } else compare.onRemote(local);
  }
  const restore = () => {
    restorePlace(share, saved);
    restored();
    return window.scrollY;
  };
  let y = restore();
  let frame = 0;
  let active = true;
  const stop = afterScrollInput(() => {
    active = false;
  });
  const finished = new Set<HTMLImageElement>();
  const flush = () => {
    frame = 0;
    if (window.scrollY !== y) active = false;
    // Release every box and adjust the scroll in one frame. Clearing
    // even one in the load event can paint an intermediate jump.
    for (const image of finished) {
      image.classList.remove("pending-figure");
      image.classList.toggle("failed-figure", !image.naturalWidth);
    }
    finished.clear();
    if (!active) return;
    const previous = y;
    y = restore();
    // Ignore only the layout correction. The initial jump may still be
    // waiting for its first scroll frame when a cached image settles.
    if (y !== previous)
      window.dispatchEvent(
        new CustomEvent("arctic:reanchor", { detail: y - previous }),
      );
  };
  const settle = () => {
    if (!frame && (active || finished.size))
      frame = requestAnimationFrame(flush);
  };
  const done = ({ target, type }: Event) => {
    if (!(target instanceof HTMLImageElement)) return;
    finished.add(target);
    // On failure WebKit discards aspect-ratio immediately and renders
    // the alt text in a square. Collapse that box in the error event.
    if (type === "error") {
      cancelAnimationFrame(frame);
      flush();
    } else settle();
  };
  prose?.addEventListener("load", done, true);
  prose?.addEventListener("error", done, true);
  // Synced tracking mounts in a child before the parent marks full-width
  // figures. Recheck after typesetting even if all fonts are cached.
  if (prose?.querySelector("img")) settle();
  if (document.fonts.status === "loading")
    void document.fonts.ready.then(settle);
  return () => {
    active = false;
    stop();
    cancelAnimationFrame(frame);
    finished.clear();
    prose?.removeEventListener("load", done, true);
    prose?.removeEventListener("error", done, true);
    for (const image of pending) image.classList.remove("pending-figure");
  };
}

export function capturePlace(root?: Element): Position {
  const last = window.scrollY;
  const nodes = blocks(root);
  const index = nodes.findIndex(
    (node) => node.getBoundingClientRect().bottom > top + 1,
  );
  const node = nodes[index];
  const rect = node?.getBoundingClientRect();
  return {
    index,
    anchor: node ? anchor(node) : "",
    fraction: rect ? (top - rect.top) / Math.max(1, rect.height) : 0,
    progress: Math.max(0, Math.min(1, last / Math.max(1, height()))),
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
