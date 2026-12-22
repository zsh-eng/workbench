import { Lightbox } from "@workbench/elements/lightbox";
import useObjectUrl from "@/lib/images/use-object-url";
import { CachedImage, imagePersistedDb } from "@/lib/images/db";
import { useLiveQuery } from "dexie-react-hooks";

type SelectedImageDialogProps = {
  image: CachedImage | null;
  onExit: () => void;
};

export default function SelectedImageDialog({
  image,
  onExit,
}: SelectedImageDialogProps) {
  const imageBlob = useLiveQuery(
    () => (image?.url ? imagePersistedDb.imageBlobs.get(image.url) : undefined),
    [image?.url],
  );
  const blob = imageBlob?.url === image?.url ? imageBlob?.content : undefined;

  const src = useObjectUrl(blob);
  if (!image || !src) return null;
  return (
    <Lightbox
      src={src}
      alt={image.altText || "Cached image"}
      caption={image.altText}
      onClose={onExit}
    />
  );
}
