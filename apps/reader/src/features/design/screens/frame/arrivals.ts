import { SAMPLE_LIBRARY } from "@/features/design/sample-library";
import { SAMPLE_TEXTS, sampleEpub } from "./books";

/**
 * A cover as the PNG an EPUB would hold, 400 px wide. The app decodes a
 * cover as a bitmap, which an SVG cannot be, so a typeset cover is drawn.
 */
export async function coverPng(url: string): Promise<Uint8Array<ArrayBuffer>> {
  const image = new Image();
  image.src = url;
  await image.decode();
  const canvas = document.createElement("canvas");
  canvas.width = 400;
  canvas.height = Math.round((400 * image.naturalHeight) / image.naturalWidth);
  canvas.getContext("2d")?.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, "image/png"),
  );
  return new Uint8Array(await blob!.arrayBuffer());
}

/** The sample books in `ids`, as the EPUB files a reader would choose. */
export async function arrivingBooks(ids: readonly string[]): Promise<File[]> {
  return Promise.all(
    ids.map(async (id) => {
      const { book, coverUrl } = SAMPLE_LIBRARY.find(
        (entry) => entry.book.id === `elements-${id}`,
      )!;
      const text = SAMPLE_TEXTS.find((entry) => entry.id === id)!;
      const epub = sampleEpub(
        text,
        { title: book.title, author: book.author },
        await coverPng(coverUrl),
      );
      return new File([epub], `${id}.epub`, { type: epub.type });
    }),
  );
}
