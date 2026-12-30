import { appleCapture, locateApple, pickApplePhotos, recordAppleVoice } from "./apple-capture";
import { checkPhoto, type PickedPhoto } from "./capture-photo";
import { browserVoice } from "./capture-voice";

export { preparePhoto, type PickedPhoto } from "./capture-photo";

function initiated() {
  if (
    typeof window === "undefined" ||
    window !== window.top ||
    document.hidden ||
    navigator.userActivation?.isActive === false
  )
    throw Error("Open Journal and tap the capture button to continue.");
}

// Covers a phone leaving the foreground, a page entering the back/forward
// cache and the Android host stopping before WebView delivers visibility.
function foreground(leave: () => void) {
  const changed = () => {
    if (document.hidden) leave();
  };
  document.addEventListener("visibilitychange", changed);
  window.addEventListener("pagehide", leave);
  window.addEventListener("damai:capture-stop", leave);
  return () => {
    document.removeEventListener("visibilitychange", changed);
    window.removeEventListener("pagehide", leave);
    window.removeEventListener("damai:capture-stop", leave);
  };
}

type Picker = { pickJournalPhotos?(camera: boolean): Promise<PickedPhoto[]> };
function choose(camera: boolean, accept = "image/*", multiple = !camera): Promise<File[]> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    if (camera) input.setAttribute("capture", "environment");
    input.hidden = true;
    const finish = () => {
      window.removeEventListener("pagehide", finish);
      input.remove();
      resolve(Array.from(input.files ?? []));
    };
    input.onchange = input.oncancel = finish;
    window.addEventListener("pagehide", finish);
    document.body.append(input);
    try {
      input.click();
    } catch (error) {
      window.removeEventListener("pagehide", finish);
      input.remove();
      reject(error);
    }
  });
}

export async function pickOriginal(voice: boolean) {
  initiated();
  const native = window.damaiNative;
  const files = native?.pickFiles
    ? await native.pickFiles()
    : await choose(false, voice ? "audio/*,video/mp4,video/webm" : "image/*", false);
  if (files.length > 1) throw Error("Choose one original file.");
  return files[0];
}

export async function pickPhotos(camera: boolean): Promise<PickedPhoto[]> {
  initiated();
  const native = window.damaiNative;
  let photos: PickedPhoto[];
  if (appleCapture()) photos = await pickApplePhotos(camera);
  else if (native?.platform === "android") {
    const picker = (native as Picker).pickJournalPhotos;
    if (!picker) throw Error("Update Damai to pick photos on this device.");
    photos = await picker(camera);
  } else {
    const files =
      native?.platform === "macos" && native.pickFiles
        ? await native.pickFiles()
        : await choose(camera);
    photos = files.map((file) => ({ file }));
  }
  if (photos.length > 12) throw Error("Choose up to 12 photos at a time.");
  for (const photo of photos) checkPhoto(photo.file);
  return photos;
}

export async function recordVoice(
  onLevel: (level: number) => void,
  onInterrupted?: () => void,
  permission?: AbortSignal,
): Promise<{ stop(): Promise<Blob>; cancel(): void }> {
  initiated();
  if (appleCapture()) return recordAppleVoice(onLevel, onInterrupted, permission);
  return browserVoice(onLevel, onInterrupted, foreground, permission);
}

type Place = { latitude: number; longitude: number; accuracy?: number; label?: string };
export async function locate(): Promise<Place> {
  initiated();
  if (appleCapture()) return locateApple();
  const geo = navigator.geolocation;
  if (!geo?.watchPosition) throw Error("Location is unavailable in this browser.");
  // A one-shot watch, so a hidden page can cancel a pending fix.
  return new Promise((resolve, reject) => {
    let id: number | undefined;
    let done = false;
    const end = (place?: Place, error?: Error) => {
      if (done) return;
      done = true;
      cleanup();
      window.removeEventListener("damai:journal-stop", cancel);
      if (id !== undefined) geo.clearWatch(id);
      if (place) resolve(place);
      else reject(error ?? Error("Couldn’t get your location. Try again outdoors."));
    };
    const cancel = () => end(undefined, new DOMException("Location cancelled.", "AbortError"));
    // A workspace switch can hide the composer without hiding the page.
    const cleanup = foreground(cancel);
    window.addEventListener("damai:journal-stop", cancel);
    try {
      id = geo.watchPosition(
        ({ coords: { latitude, longitude, accuracy } }) => {
          if (Math.abs(latitude) <= 90 && Math.abs(longitude) <= 180) {
            end({
              latitude,
              longitude,
              accuracy: Number.isFinite(accuracy) && accuracy >= 0 ? accuracy : undefined,
            });
          } else end();
        },
        (error) =>
          end(
            undefined,
            error.code === 1 ? Error("Allow location access to add your position.") : undefined,
          ),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
      );
      if (done) geo.clearWatch(id);
    } catch {
      end(undefined, Error("Location is unavailable in this browser."));
    }
  });
}
