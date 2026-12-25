import { Thumbnail } from "@/components/images/blob-image";
import DownloadAllImages from "@/components/images/download-all-images";
import SelectedImageDialog from "@/components/images/selected-image-dialog";
import ReturnToTop from "@/components/return-to-top";
import SearchBar from "@/components/search-bar";
import { CachedImage, imagePersistedDb, listUsableCachedImages } from "@/lib/images/db";
import EmptyImages from "@/lib/images/empty";
import { useStored } from "@/lib/db/use-stored";
import { Database, ImageIcon } from "lucide-react";
import { useState } from "react";

export default function ImagesRoute() {
  const images = useStored(imagePersistedDb, "imageBlobs", listUsableCachedImages);
  const cachedImages = images ?? [];
  const totalImages = cachedImages.length;
  const totalImageSize = cachedImages.reduce((acc, image) => acc + image.size, 0);
  const sizeInMB = (totalImageSize / 1024 / 1024).toFixed(2);

  const [search, setSearch] = useState("");
  const filteredImages = cachedImages.filter((image) =>
    image.altText.toLowerCase().includes(search.toLowerCase()),
  );

  const [selectedImage, setSelectedImage] = useState<CachedImage | null>(null);

  return (
    <div className="flex flex-col items-center h-full col-start-1 col-end-13 xl:col-start-3 xl:col-end-11 md:px-24 pb-6">
      {selectedImage && (
        <SelectedImageDialog
          key={selectedImage.url}
          image={selectedImage}
          onExit={() => setSelectedImage(null)}
        />
      )}

      <ReturnToTop />
      <SearchBar search={search} setSearch={setSearch} placeholder="Search images..." />

      <div className="w-full max-w-sm xl:max-w-xl animate-fade-in">
        <DownloadAllImages />

        <div className="flex flex-col gap-2 mb-1 ml-1">
          <div className="font-semibold flex gap-1 text-muted-foreground tracking-tight">
            <div>Available offline</div>
            <div className="flex-1"></div>

            <div className="flex items-center gap-1">
              <ImageIcon className="w-4 h-4" />
              <span className="text-sm">{images ? totalImages : "…"}</span>
            </div>
            <div className="flex items-center gap-1">
              <Database className="w-4 h-4" />
              <span className="text-sm">{images ? sizeInMB + " MB" : "…"}</span>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-3 gap-2 w-full rounded-xl">
          {images && totalImages === 0 && <EmptyImages />}
          {totalImages > 0 && filteredImages.length === 0 && (
            <p className="col-span-3 text-center text-sm text-muted-foreground py-8">
              No matching images
            </p>
          )}
          {filteredImages.map((image) => {
            return (
              <button
                key={image.url}
                type="button"
                aria-label={`View image: ${image.altText || "cached image"}`}
                onClick={() => setSelectedImage(image)}
              >
                <Thumbnail
                  image={image}
                  className="aspect-square w-full h-auto rounded-lg shadow-sm hover:scale-105 transition-transform duration-300 hover:shadow-lg cursor-pointer"
                />
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
