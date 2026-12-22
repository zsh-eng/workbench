import { useState, type ComponentPropsWithRef } from "react";
import {
  Lightbox,
  useImageLightbox,
  type LightboxSelection,
} from "@workbench/elements/lightbox";
import type { ReaderSessionChapterAccess } from "./hooks/use-reader-session";
import { useDeferredEpubImage } from "./shared/DeferredEpubImageProvider";

function chapterImages(
  origin: HTMLImageElement,
  chapters: ReaderSessionChapterAccess,
) {
  const chapter = origin.closest<HTMLElement>("[data-reader-chapter-index]")
    ?.dataset.readerChapterIndex;
  const block = origin.closest<HTMLElement>("[data-reader-block-id]")?.dataset
    .readerBlockId;
  const images =
    chapters
      .getBlocks(Number(chapter))
      ?.filter((item) => item.type === "image") ?? [];
  return {
    chapter,
    images,
    start: images.findIndex((item) => item.id === block),
  };
}

/** Read the chapter once, including figures on unmounted pages. Opening a
 * figure does not turn the book's pages or move the scroll column. */
function ChapterLightbox({
  selection,
  chapters,
}: {
  selection: LightboxSelection;
  chapters: ReaderSessionChapterAccess;
}) {
  const [{ chapter, images, start }] = useState(() =>
    chapterImages(selection.origin, chapters),
  );
  const [index, setIndex] = useState(start);
  const current = images[index];
  const { resolvedSrc, isLoading } = useDeferredEpubImage(current?.src ?? "");
  const previous = useDeferredEpubImage(images[index - 1]?.src ?? "");
  const next = useDeferredEpubImage(images[index + 1]?.src ?? "");

  // A spread can be replaced during rotation. Find its new image by block,
  // including repeated uses of the same asset at different points in the text.
  function findOrigin(at: number) {
    const block = images[at];
    if (!block || !chapter) return;
    const selector = `[data-reader-chapter-index="${CSS.escape(chapter)}"] [data-reader-block-id="${CSS.escape(block.id)}"] img[data-lightbox]`;
    return Array.from(
      document.querySelectorAll<HTMLImageElement>(selector),
    ).find((node) => {
      if (
        node.closest("[inert]") ||
        getComputedStyle(node).visibility === "hidden"
      )
        return false;
      const box = node.getBoundingClientRect();
      return (
        box.bottom > 0 &&
        box.top < innerHeight &&
        box.right > 0 &&
        box.left < innerWidth
      );
    });
  }

  return (
    <Lightbox
      {...selection}
      src={index === start ? selection.src : resolvedSrc}
      loading={isLoading}
      alt={current?.alt || selection.alt}
      resolveOrigin={() =>
        findOrigin(index) ?? findOrigin(start) ?? selection.origin
      }
      gallery={
        start >= 0 && images.length > 1
          ? {
              index,
              count: images.length,
              previous: previous.resolvedSrc,
              next: next.resolvedSrc,
              onStep: (by) => setIndex(index + by),
            }
          : undefined
      }
    />
  );
}

// Keep opening and closing local. The book's rendered pages remain the
// same React children while the dialog mounts and the source is measured.
export function ChapterImageStage({
  chapters,
  children,
  ...stage
}: ComponentPropsWithRef<"div"> & { chapters: ReaderSessionChapterAccess }) {
  const lightbox = useImageLightbox((selection) => (
    <ChapterLightbox selection={selection} chapters={chapters} />
  ));
  return (
    <>
      <div {...stage} {...lightbox.events}>
        {children}
      </div>
      {lightbox.viewer}
    </>
  );
}
