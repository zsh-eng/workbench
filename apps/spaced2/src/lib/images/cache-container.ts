import { getCachedImage, revokeImage } from "./db";

export function cacheImagesInContainer(
  container: HTMLElement,
  acquire = getCachedImage,
  release = revokeImage,
  onOpen?: (image: HTMLImageElement) => void,
) {
  type Reference = { source: string; objectURL?: string; active: boolean };
  const references = new Map<HTMLImageElement, Reference>();
  let disposed = false;
  const imagesIn = (node: Node): HTMLImageElement[] =>
    node instanceof HTMLElement
      ? [
          ...(node.tagName === "IMG" ? [node as HTMLImageElement] : []),
          ...node.querySelectorAll<HTMLImageElement>("img"),
        ]
      : [];

  function remove(image: HTMLImageElement) {
    const reference = references.get(image);
    if (!reference) return;
    reference.active = false;
    references.delete(image);
    image.removeAttribute("data-is-cached-src");
    if (reference.objectURL) {
      release(reference.source);
      if (image.src === reference.objectURL) {
        if (image.dataset.cacheSrc) image.removeAttribute("src");
        else image.src = reference.source;
      }
    }
  }

  function add(image: HTMLImageElement) {
    if (disposed || !container.contains(image)) return;
    const source = image.dataset.cacheSrc || image.src;
    const previous = references.get(image);
    if (
      previous &&
      source === (image.dataset.cacheSrc ? previous.source : image.src) &&
      (source === previous.source || image.src === previous.objectURL)
    )
      return;
    if (previous) remove(image);
    if (!/^https?:/.test(source)) return;
    const reference: Reference = { source, active: true };
    const button = image.closest<HTMLButtonElement>("button.card-image");
    if (button) {
      button.disabled = true;
      button.setAttribute("aria-label", "Loading image");
    }
    references.set(image, reference);
    image.setAttribute("data-is-cached-src", reference.source);
    void acquire(reference.source, image.alt).then(
      (objectURL) => {
        if (
          disposed ||
          !reference.active ||
          !container.contains(image) ||
          (image.dataset.cacheSrc || image.src) !== reference.source
        ) {
          if (references.get(image) === reference) remove(image);
          release(reference.source);
          return;
        }
        reference.objectURL = objectURL;
        image.src = objectURL;
        if (button) {
          button.disabled = false;
          button.setAttribute(
            "aria-label",
            image.alt ? `Enlarge image: ${image.alt}` : "Enlarge image",
          );
        }
      },
      (error) => {
        if (references.get(image) === reference) {
          if (button) {
            button.disabled = false;
            button.setAttribute(
              "aria-label",
              image.alt ? `Retry image: ${image.alt}` : "Retry image",
            );
          }
          references.delete(image);
          image.removeAttribute("data-is-cached-src");
        }
        console.error("Could not cache image", error);
      },
    );
  }

  const observer = new MutationObserver((mutations) => {
    for (const mutation of mutations) {
      if (mutation.type === "attributes") {
        add(mutation.target as HTMLImageElement);
      } else {
        for (const node of mutation.removedNodes) imagesIn(node).forEach(remove);
        for (const node of mutation.addedNodes) imagesIn(node).forEach(add);
      }
    }
  });
  observer.observe(container, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ["src", "data-cache-src"],
  });
  function activate(event: MouseEvent) {
    if (!(event.target instanceof Element)) return;
    const image = event.target.closest("button.card-image")?.querySelector("img");
    if (!image) return;
    if (references.get(image)?.objectURL) onOpen?.(image);
    else add(image);
  }
  function retry() {
    container
      .querySelectorAll<HTMLImageElement>("button.card-image:enabled img:not([src])")
      .forEach(add);
  }
  container.addEventListener("click", activate);
  window.addEventListener("online", retry);
  imagesIn(container).forEach(add);
  return () => {
    disposed = true;
    observer.disconnect();
    container.removeEventListener("click", activate);
    window.removeEventListener("online", retry);
    [...references.keys()].forEach(remove);
  };
}
