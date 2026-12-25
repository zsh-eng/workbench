import { useEffect, useState } from "react";
import { Lightbox } from "@workbench/elements/lightbox";
import useObjectUrl from "@/lib/images/use-object-url";
import { CachedImage, imagePersistedDb } from "@/lib/images/db";
import type { ImageBlob } from "@/lib/images/db";

type SelectedImageDialogProps = {
  image: CachedImage;
  onExit: () => void;
};

export default function SelectedImageDialog({ image, onExit }: SelectedImageDialogProps) {
  const url = image.url;
  // Keep this full-size Blob for the lifetime of the selection. Unrelated
  // downloads must not replace the URL and reset the lightbox's zoom.
  const [imageBlob, setBlob] = useState<ImageBlob>();
  useEffect(() => {
    let current = true;
    void imagePersistedDb.imageBlobs
      .get(url)
      .then((row) => {
        if (current) setBlob(row);
      })
      .catch(() => {
        if (current) setBlob(undefined);
      });
    return () => {
      current = false;
    };
  }, [url]);
  const blob = imageBlob?.url === url ? imageBlob?.content : undefined;

  const src = useObjectUrl(blob);
  if (!src) return null;
  return (
    <Lightbox
      src={src}
      alt={image.altText || "Cached image"}
      caption={image.altText}
      onClose={onExit}
    />
  );
}
