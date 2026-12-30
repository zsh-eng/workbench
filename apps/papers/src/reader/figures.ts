import type { FileRef } from "../model";
import type { Library } from "../library";
import { figureBox, type Projection } from "../projection";

// A projection references one immutable PDF. Keep the real caption selectable
// and give the image a stable aspect ratio before any rendering starts.
export function prepareFigures(section: HTMLElement, projection: Projection, index: number) {
  for (const img of section.querySelectorAll<HTMLImageElement>(
    'img[data-figure^="papers-figure:"]',
  )) {
    const region = figureBox(img.dataset.figure!);
    const paragraph = img.parentElement;
    if (
      !region ||
      !paragraph?.matches("p") ||
      paragraph.childNodes.length !== 1 ||
      paragraph.parentElement !== section
    ) {
      img.replaceWith(img.alt);
      continue;
    }
    const figure = document.createElement("figure");
    figure.className = "paper-figure";
    const button = document.createElement("button");
    button.className = "enlarge";
    button.type = "button";
    button.setAttribute("aria-label", "Enlarge " + img.alt);
    const aspect = ((projection.pageAspect?.[index] ?? 612 / 792) * region.width) / region.height;
    img.style.aspectRatio = String(aspect);
    // Wider plots can use the margins. Keep tall, single-column figures
    // comfortably inside one window and never scale the article font.
    figure.style.setProperty(
      "--art-width",
      Math.min(1120, Math.max(380, region.width * 1180), aspect * 800) + "px",
    );
    button.append(img);
    figure.append(button);
    paragraph.replaceWith(figure);
    const following = figure.nextElementSibling;
    if (
      following?.matches("p") &&
      /^(?:fig(?:ure)?\.?|chart|diagram|plate|illustration)\s*[\dA-Z]/i.test(
        following.textContent.trim(),
      )
    ) {
      const caption = document.createElement("figcaption");
      caption.append(...following.childNodes);
      following.replaceWith(caption);
      figure.append(caption);
    }
  }
}

// Keep status out of textContent so loading a diagram cannot shift anchors.
function placeholder(img: HTMLImageElement, label: string, pending: boolean) {
  const button = img.parentElement!;
  button.dataset.unavailable = label;
  button.setAttribute("aria-label", img.alt + " · " + label);
  button.setAttribute("aria-disabled", String(pending));
}

export function loadFigures(
  root: HTMLElement,
  library: Library,
  file: FileRef,
  sources: WeakMap<HTMLImageElement, Blob>,
) {
  const images = root.querySelectorAll<HTMLImageElement>(".paper-figure img[data-figure]");
  if (!images.length) return;
  // Only nearby figures hold a URL or a spot in the PDF render queue.
  const nearby = new Map<HTMLImageElement, AbortController | null>();
  let stopped = false;
  let unsubscribe: (() => void) | undefined;
  function release(img: HTMLImageElement) {
    nearby.get(img)?.abort();
    nearby.delete(img);
    sources.delete(img);
    if (img.src) {
      URL.revokeObjectURL(img.src);
      img.removeAttribute("src");
    }
    placeholder(img, "Loading figure…", true);
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (stopped) return;
      for (const { target, isIntersecting } of entries) {
        if (target instanceof HTMLImageElement) {
          if (!isIntersecting) release(target);
          else if (!nearby.has(target)) nearby.set(target, null);
        }
      }
      render();
    },
    { rootMargin: "360px 0px" },
  );
  function render() {
    if (stopped) return;
    if (nearby.size && !library.snapshot().available.has(file.id)) {
      for (const [img, job] of nearby) if (!job) placeholder(img, "Waiting for PDF download", true);
      unsubscribe ??= library.subscribe(render);
      return;
    }
    unsubscribe?.();
    unsubscribe = undefined;
    for (const [img, job] of nearby) {
      if (job) continue;
      const page = Number(img.closest<HTMLElement>("[data-page]")?.dataset.page);
      const region = figureBox(img.dataset.figure!);
      if (!page || !region) continue;
      const controller = new AbortController();
      nearby.set(img, controller);
      const { signal } = controller;
      placeholder(img, "Loading figure…", true);
      void import("./clips")
        .then(({ crop }) => crop(library, file, { page, region }, signal))
        .then((blob) => {
          if (signal.aborted) return;
          sources.set(img, blob);
          img.decoding = "async";
          img.src = URL.createObjectURL(blob);
          const button = img.parentElement!;
          delete button.dataset.unavailable;
          button.removeAttribute("aria-disabled");
          button.setAttribute("aria-label", "Enlarge " + img.alt);
        })
        .catch(() => {
          if (signal.aborted) return;
          placeholder(img, "View page " + page + " in PDF", false);
        });
    }
  }
  for (const image of images) observer.observe(image);
  return () => {
    stopped = true;
    unsubscribe?.();
    observer.disconnect();
    for (const img of nearby.keys()) release(img);
  };
}
