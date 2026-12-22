import * as stylex from "@stylexjs/stylex";
import { Lightbox } from "@workbench/elements/lightbox";
import { useRef, useState } from "react";
import { tokens } from "../../theme.stylex";

/** The side of a thumbnail, and the space between thumbnails, as the styles
 * below set them. */
export const THUMB = 64;
export const THUMB_GAP = 6;

/** The height of a prompt's thumbnails in a bubble `width` wide. */
export function thumbsHeight(count: number, width: number) {
  if (!count) return 0;
  const perRow = Math.max(1, Math.floor((width + THUMB_GAP) / (THUMB + THUMB_GAP)));
  const rows = Math.ceil(count / perRow);
  return rows * THUMB + (rows - 1) * THUMB_GAP;
}

export interface ThumbImage {
  data: string;
  mimeType: string;
}

/**
 * The images in a prompt, as square thumbnails. A click shows the image at
 * full size; arrow keys step through the prompt's other images.
 */
export function ImageThumbs({ images }: { images: ThumbImage[] }) {
  const thumbs = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState<number | null>(null);
  return (
    <>
      <div ref={thumbs} {...stylex.props(styles.thumbs)}>
        {images.map((image, index) => (
          <button
            key={index}
            type="button"
            aria-label={images.length > 1 ? `Show image ${index + 1}` : "Show image"}
            onClick={() => setShown(index)}
            {...stylex.props(styles.thumb)}
          >
            <img alt="" src={imageSource(image)} {...stylex.props(styles.thumbImage)} />
          </button>
        ))}
      </div>
      <ImageViewer
        images={images}
        shown={shown}
        onShow={setShown}
        thumbnail={(index) => thumbs.current?.querySelectorAll("img")[index]}
      />
    </>
  );
}

export const imageSource = (image: ThumbImage) => `data:${image.mimeType};base64,${image.data}`;

/** One of `images` at full size, over the page; arrow keys step through the others. */
export function ImageViewer({
  images,
  shown,
  onShow,
  thumbnail,
}: {
  images: ThumbImage[];
  shown: number | null;
  onShow(index: number | null): void;
  thumbnail(index: number): HTMLImageElement | undefined;
}) {
  if (shown === null || !images[shown]) return null;
  const neighbor = (by: number) => (shown + by + images.length) % images.length;
  return (
    <Lightbox
      src={imageSource(images[shown])}
      alt="Image"
      resolveOrigin={() => thumbnail(shown)}
      gallery={
        images.length > 1
          ? {
              index: shown,
              count: images.length,
              loop: true,
              previous: imageSource(images[neighbor(-1)]!),
              next: imageSource(images[neighbor(1)]!),
              onStep: (by) => onShow(neighbor(by)),
            }
          : undefined
      }
      onClose={() => onShow(null)}
    />
  );
}

const styles = stylex.create({
  thumbs: { display: "flex", flexWrap: "wrap", gap: 6 },
  thumb: {
    display: "block",
    width: 64,
    height: 64,
    padding: 0,
    borderWidth: 1,
    borderStyle: "solid",
    borderColor: tokens.line,
    borderRadius: `calc(8px * ${tokens.round})`,
    overflow: "hidden",
    backgroundColor: tokens.panel,
    cursor: "zoom-in",
  },
  thumbImage: { display: "block", width: "100%", height: "100%", objectFit: "cover" },
});
