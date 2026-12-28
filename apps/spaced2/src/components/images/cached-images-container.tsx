import { cacheImagesInContainer } from "@/lib/images/cache-container";
import { getCachedImage, revokeImage } from "@/lib/images/db";
import { lazy, Suspense, useEffect, useRef, useState } from "react";

const Lightbox = lazy(() =>
  import("@workbench/elements/lightbox").then(({ Lightbox }) => ({ default: Lightbox })),
);

type CachedImagesContainerProps = {
  renderItem: (ref: React.RefObject<HTMLDivElement>) => React.ReactNode;
};

export default function CachedImagesContainer({ renderItem }: CachedImagesContainerProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [image, setImage] = useState<HTMLImageElement>();
  useEffect(() => {
    if (ref.current)
      return cacheImagesInContainer(ref.current, getCachedImage, revokeImage, setImage);
  }, []);
  return (
    <>
      {renderItem(ref)}
      {image && (
        <Suspense fallback={null}>
          <Lightbox
            origin={image}
            src={image.src}
            alt={image.alt}
            onClose={() => setImage(undefined)}
          />
        </Suspense>
      )}
    </>
  );
}
