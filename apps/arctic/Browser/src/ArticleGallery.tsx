import {
  useLayoutEffect,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  Lightbox,
  useImageLightbox,
  type LightboxSelection,
} from "@workbench/elements/lightbox";

// Snapshot the article once per opening. A repeated illustration has its
// own place, and an offscreen lazy image may not have a currentSrc yet.
function ArticleGallery(selection: LightboxSelection) {
  const [{ images, start }] = useState(() => {
    const images = Array.from(
      selection.origin
        .closest("article.article")
        ?.querySelectorAll<HTMLImageElement>(
          ".hero img[data-lightbox], .prose img[data-lightbox]",
        ) ?? [],
    ).filter((img) => !img.complete || img.naturalWidth > 0);
    return { images, start: images.indexOf(selection.origin) };
  });
  const [index, setIndex] = useState(start);
  const current = images[index] ?? selection.origin;
  function source(at: number) {
    return images[at]?.currentSrc || images[at]?.src || null;
  }
  return (
    <Lightbox
      {...selection}
      src={source(index) ?? selection.src}
      alt={current.alt || "Image"}
      resolveOrigin={() => {
        const rect = current.getBoundingClientRect();
        return rect.bottom > 0 && rect.top < innerHeight
          ? current
          : selection.origin;
      }}
      gallery={
        start >= 0 && images.length > 1
          ? {
              index,
              count: images.length,
              previous: source(index - 1),
              next: source(index + 1),
              onStep: (by) => setIndex(index + by),
            }
          : undefined
      }
    />
  );
}

export function useArticleGallery(
  prose: RefObject<HTMLElement | null>,
  html?: string,
) {
  useLayoutEffect(() => {
    for (const image of prose.current?.querySelectorAll<HTMLImageElement>(
      "img[src]",
    ) ?? []) {
      // Publishers often wrap a picture in a link to its full size. Keep
      // the wrapper for layout and preserve any separately clickable text.
      const link = image.closest("a");
      if (link && !link.textContent.trim()) link.removeAttribute("href");
      image.dataset.lightbox = "";
      image.tabIndex = 0;
      image.setAttribute("role", "button");
      image.setAttribute(
        "aria-label",
        image.alt ? "Enlarge " + image.alt : "Enlarge image",
      );
    }
  }, [html, prose]);
  const { events, viewer } = useImageLightbox((selection) => (
    <ArticleGallery {...selection} />
  ));
  return {
    viewer,
    events: {
      onClickCapture(event: MouseEvent) {
        if (
          !(event.target instanceof HTMLImageElement) ||
          !event.target.hasAttribute("data-lightbox")
        )
          return;
        events.onClick(event);
        // Even while an image is still loading, its tap must never navigate.
        event.preventDefault();
        event.stopPropagation();
      },
      onKeyDown: events.onKeyDown,
    },
  };
}
