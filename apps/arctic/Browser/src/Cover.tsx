import { isCover } from "./text";

export function Cover({
  src,
  eager,
  onFail,
}: {
  src: string;
  eager: boolean;
  onFail: () => void;
}) {
  return (
    <img
      src={src}
      alt=""
      draggable={false}
      loading={eager ? "eager" : "lazy"}
      fetchPriority={eager ? "high" : undefined}
      decoding="async"
      referrerPolicy="no-referrer"
      // A cover already in memory shows at once; one from the network fades in.
      ref={(image) => {
        // A picture already in memory shows, or gives way, before paint.
        if (!image?.complete || !image.naturalWidth) return;
        if (isCover(image)) loaded(image);
        else onFail();
      }}
      onLoad={(event) => {
        if (isCover(event.currentTarget)) loaded(event.currentTarget);
        else onFail();
      }}
      onError={onFail}
    />
  );
}

/** A picture that arrived; a square or tall one shows whole in a magazine. */
function loaded(image: HTMLImageElement) {
  if (image.naturalWidth / image.naturalHeight < 1.6)
    image.dataset.shape = "upright";
  image.dataset.loaded = "";
}
