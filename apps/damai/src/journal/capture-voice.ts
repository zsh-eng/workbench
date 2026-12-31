const maxBytes = 64 * 1024 * 1024;
const cancelled = () => new DOMException("Recording cancelled.", "AbortError");
let busy = false;

// The analyser has no output connection. A browser without Web Audio
// can still record, and no microphone signal is played through the speaker.
function meter(stream: MediaStream, level: (value: number) => void) {
  let context: AudioContext | undefined;
  let frame = 0;
  const close = () => {
    if (frame) cancelAnimationFrame(frame);
    void context?.close().catch(() => {});
    context = undefined;
  };
  try {
    context = new AudioContext();
    void context.resume().catch(() => {});
    const analyser = context.createAnalyser();
    analyser.fftSize = 512;
    context.createMediaStreamSource(stream).connect(analyser);
    const data = new Uint8Array(analyser.fftSize);
    let last = 0;
    const sample = (now: number) => {
      frame = requestAnimationFrame(sample);
      if (now - last < 40) return;
      last = now;
      analyser.getByteTimeDomainData(data);
      let energy = 0;
      for (const n of data) energy += ((n - 128) / 128) ** 2;
      level(Math.min(1, 5 * Math.sqrt(energy / data.length)));
    };
    frame = requestAnimationFrame(sample);
  } catch {
    close();
  }
  return close;
}

type Foreground = (leave: () => void) => () => void;
export async function browserVoice(
  onLevel: (value: number) => void,
  onInterrupted: (() => void) | undefined,
  foreground: Foreground,
  pending?: AbortSignal,
) {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined")
    throw Error(
      "Voice recording requires a browser with microphone access on a secure connection.",
    );
  pending?.throwIfAborted();
  if (busy) throw Error("Finish the current recording first.");
  busy = true;
  let left = false;
  let interrupt!: () => void;
  const hidden = new Promise<never>((_, reject) => {
    interrupt = () => {
      left = true;
      reject(cancelled());
    };
  });
  // A released press must retire the prompt too. Drop a late stream
  // before constructing a recorder, even if a new press is underway.
  const abort = () => interrupt();
  pending?.addEventListener("abort", abort, { once: true });
  const unwatch = foreground(() => interrupt());
  let source: MediaStream | undefined;
  let stopMeter: (() => void) | undefined;
  const release = () => {
    pending?.removeEventListener("abort", abort);
    unwatch();
    for (const track of source?.getTracks() ?? []) {
      track.onended = null;
      track.stop();
    }
    source = undefined;
    stopMeter?.();
    busy = false;
  };
  try {
    const permission = navigator.mediaDevices
      .getUserMedia({
        audio: { channelCount: { ideal: 1 } },
        video: false,
      })
      .then((stream) => {
        // A device permission prompt can resolve long after the app left.
        if (left) {
          for (const track of stream.getTracks()) track.stop();
          throw cancelled();
        }
        return stream;
      });
    source = await Promise.race([permission, hidden]);
    pending?.removeEventListener("abort", abort);
    if (left || document.hidden) throw cancelled();
    const preferred = [
      "audio/mp4",
      "audio/webm;codecs=opus",
      "audio/webm",
      "audio/ogg;codecs=opus",
    ];
    const mimeType = preferred.find((type) => MediaRecorder.isTypeSupported?.(type));
    const recorder = new MediaRecorder(source, {
      ...(mimeType && { mimeType }),
      audioBitsPerSecond: 64000,
    });
    const chunks: Blob[] = [];
    let bytes = 0;
    let failure: Error | undefined;
    let deviceError = false;
    let closing = false,
      done = false;
    let timeout: number | undefined;
    let finish!: () => void;
    // Resolve even on unsolicited errors. Expose failures only to stop(),
    // so interruption or cancel cannot cause an unhandled rejection.
    const complete = new Promise<void>((resolve) => {
      finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timeout);
        recorder.ondataavailable = recorder.onstop = recorder.onerror = null;
        if (failure) chunks.length = 0;
        resolve();
      };
    });
    const end = (interrupted: boolean, error?: Error) => {
      if (done) return;
      failure ??= error;
      const first = !closing;
      if (first) {
        closing = true;
        timeout = window.setTimeout(() => {
          failure = Error("The recorder didn’t finish. Please try again.");
          finish();
        }, 6000);
        try {
          if (recorder.state !== "inactive") recorder.stop();
        } catch {
          failure ??= Error("Couldn’t finish this recording.");
        } finally {
          release();
        }
      }
      if (failure) finish();
      if (first && interrupted) onInterrupted?.();
    };
    interrupt = () => end(true);
    for (const track of source.getAudioTracks()) track.onended = interrupt;
    recorder.ondataavailable = ({ data }) => {
      if (!data.size) return;
      bytes += data.size;
      if (bytes > maxBytes) end(true, Error("A voice message can be up to 64 MiB."));
      else chunks.push(data);
    };
    recorder.onerror = () => {
      // An error event can be followed by a final dataavailable and stop.
      // Keep that draft for review unless the recording was discarded.
      deviceError = true;
      end(true);
    };
    recorder.onstop = () => {
      if (!closing) interrupt();
      finish();
    };
    recorder.start(1000);
    stopMeter = meter(source, onLevel);
    let result: Promise<Blob> | undefined;
    return {
      stop() {
        end(false);
        return (result ??= complete.then(() => {
          if (failure) throw failure;
          if (!bytes)
            throw Error(
              deviceError
                ? "The microphone stopped recording."
                : "No audio was recorded. Try holding the microphone a little longer.",
            );
          const type = (chunks[0]?.type || recorder.mimeType || mimeType || "").split(";")[0];
          if (!type.startsWith("audio/"))
            throw Error("This browser didn’t provide a supported audio format.");
          return new Blob(chunks, { type });
        }));
      },
      cancel() {
        failure ??= cancelled();
        chunks.length = 0;
        end(false);
      },
    };
  } catch (error) {
    release();
    if (left) throw cancelled();
    if (error instanceof DOMException && error.name === "NotAllowedError")
      throw Error("Allow microphone access to record a voice message.");
    throw error;
  }
}
