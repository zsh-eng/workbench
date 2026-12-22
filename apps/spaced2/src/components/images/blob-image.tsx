import type { CachedImage } from "@/lib/images/db";
import { memo, type ImgHTMLAttributes } from "react";
import useObjectUrl from "@/lib/images/use-object-url";

export default function BlobImage({
  blob,
  ...props
}: Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & { blob?: Blob | null }) {
  const url = useObjectUrl(blob);
  // Reserve the dimensions without painting a broken image before the
  // effect has made its object URL.
  return <img {...props} src={url} alt={url ? props.alt : ""} />;
}

// Dexie reads a new Blob object for every result, including rows that
// have not changed. Retain the URL until the thumbnail is replaced.
export const Thumbnail = memo(
  function Thumbnail({
    image,
    className,
  }: {
    image: CachedImage;
    className: string;
  }) {
    return (
      <BlobImage
        blob={image.thumbnail}
        alt={image.altText || "cached image"}
        width={200}
        height={200}
        className={className}
      />
    );
  },
  ({ image: a, className }, { image: b, className: next }) =>
    className === next &&
    a.url === b.url &&
    a.cachedAt === b.cachedAt &&
    a.altText === b.altText,
);
