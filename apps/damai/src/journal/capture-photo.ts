import { imageFrame, type Frame } from "../vault/imageFrames";

export type PickedPhoto = {
  file: File;
  preview?: Blob;
  takenAt?: number;
  width?: number;
  height?: number;
};

export function checkPhoto(file: File) {
  if (!file.size) throw Error("This photo is empty. Choose another photo.");
  if (file.size > 32 * 1024 * 1024) throw Error("Each photo can be up to 32 MiB.");
  const photo =
    file.type && file.type !== "application/octet-stream"
      ? /^image\/(?:p?jpe?g|png|webp|gif|avif|heic|heif|bmp|tiff)$/i.test(file.type)
      : /\.(?:jpe?g|png|webp|gif|avif|hei[cf]|bmp|tiff?)$/i.test(file.name);
  if (!photo) throw Error("Choose a photo in a supported image format.");
}

// A file's modification time may be when it was downloaded. Only use a
// capture time from the picker or a well-formed JPEG DateTimeOriginal.
function captureDate(header: ArrayBuffer) {
  const data = new DataView(header);
  const length = data.byteLength;
  if (length < 12 || data.getUint16(0) !== 0xffd8) return;
  for (let p = 2; p + 18 <= length && data.getUint8(p) === 255;) {
    const tag = data.getUint8(p + 1);
    const size = data.getUint16(p + 2);
    if (tag === 0xda || tag === 0xd9 || size < 2 || p + size + 2 > length) break;
    const base = p + 10;
    p += size + 2;
    if (tag !== 0xe1 || size < 16 || data.getUint32(base - 6) !== 0x45786966) continue;
    const le = data.getUint16(base) === 0x4949;
    if (data.getUint16(base + 2, le) !== 42) continue;
    const find = (directory: number, key: number, type: number, count: number) => {
      if (directory + 2 > p) return;
      const n = data.getUint16(directory, le);
      for (let i = 0, field = directory + 2; i < n && field + 12 <= p; i++, field += 12)
        if (
          data.getUint16(field, le) === key &&
          data.getUint16(field + 2, le) === type &&
          data.getUint32(field + 4, le) === count
        )
          return base + data.getUint32(field + 8, le);
    };
    const exif = find(base + data.getUint32(base + 4, le), 0x8769, 4, 1);
    if (!exif) continue;
    const date = find(exif, 0x9003, 2, 20);
    const zone = find(exif, 0x9011, 2, 7);
    if (!date || date + 20 > p) continue;
    const ascii = (at: number, n: number) => String.fromCharCode(...new Uint8Array(header, at, n));
    const time = ascii(date, 19);
    if (!/^\d{4}:\d\d:\d\d \d\d:\d\d:\d\d$/.test(time)) continue;
    const offset = zone && zone + 7 <= p ? ascii(zone, 6) : "";
    const iso = time.slice(0, 10).replaceAll(":", "-") + "T" + time.slice(11);
    return Date.parse(iso + (/^[+-]\d\d:\d\d$/.test(offset) ? offset : ""));
  }
}

function fit({ width, height }: Frame) {
  const ratio = Math.min(1, 960 / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * ratio)),
    height: Math.max(1, Math.round(height * ratio)),
  };
}

async function decode(blob: Blob, frame?: Frame) {
  if (typeof createImageBitmap === "function") {
    const size = frame && fit(frame);
    try {
      const bitmap = await createImageBitmap(blob, {
        imageOrientation: "from-image",
        ...(size && { resizeWidth: size.width, resizeHeight: size.height, resizeQuality: "high" }),
      });
      return { image: bitmap, release: () => bitmap.close() };
    } catch {
      // WebKit can support a format in <img> before its bitmap decoder.
    }
  }
  const image = new Image();
  const url = URL.createObjectURL(blob);
  const release = () => URL.revokeObjectURL(url);
  try {
    image.src = url;
    await image.decode();
    return { image, release };
  } catch {
    release();
    throw Error("Couldn’t read this photo. Try a JPEG or PNG version.");
  }
}

export async function preparePhoto(photo: PickedPhoto) {
  const original = photo.file;
  checkPhoto(original);
  const header = await original.slice(0, 98304).arrayBuffer();
  // Native HEIC/TIFF previews are smaller than the original. The picker
  // reports original dimensions after applying its orientation transform.
  const frame =
    photo.width && photo.height ? { width: photo.width, height: photo.height } : imageFrame(header);
  if (
    frame &&
    ![frame.width, frame.height].every((n) => Number.isSafeInteger(n) && n > 0 && n <= 100000)
  )
    throw Error("Invalid photo size.");
  const captured = photo.takenAt ?? captureDate(header);
  // A native picker may supply a browser-readable preview for HEIC.
  // Never resize, re-encode or strip metadata from the original.
  const { image, release } = await decode(
    photo.preview ?? original,
    photo.preview ? undefined : frame,
  );
  const canvas = document.createElement("canvas");
  try {
    const { width, height } = frame ?? image;
    if (!width || !height || width > 100000 || height > 100000) throw Error("Invalid photo size.");
    const size = fit(image);
    canvas.width = size.width;
    canvas.height = size.height;
    const ctx = canvas.getContext("2d", { alpha: false });
    if (!ctx) throw Error("Photo previews aren’t available.");
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, size.width, size.height);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(image, 0, 0, size.width, size.height);
    const thumbnail = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82),
    );
    if (!thumbnail?.size) throw Error("Couldn’t make a photo preview.");
    const takenAt =
      captured !== undefined &&
      Number.isSafeInteger(captured) &&
      captured >= 0 &&
      captured <= 253402300799999
        ? captured
        : undefined;
    return { original, thumbnail, width, height, takenAt };
  } finally {
    release();
    canvas.width = 0;
  }
}
