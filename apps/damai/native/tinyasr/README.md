# Offline English transcription

Journal uses the [TinyASR file API](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/include/tinyasr.h)
with the English, Russian and Ukrainian model fixed to English. The Swift actor
accepts verified audio bytes, decodes one second at a time with AudioToolbox
and returns text. It never writes audio or saves a transcript. Cancellation
is checked between native calls. Silence and transcripts above Journal’s
32,768 UTF-16 unit limit return errors.

## Recording preview

The optional iOS build feeds 16 kHz mono PCM to the model’s
[live session API](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/src/session.rs).
Each revision replaces the speculative words, preserving the committed prefix.
The composer gets only changed text, up to 256 characters. No partial caption
is saved. The full transcript still uses the recorded file independently.

The recognizer processes ordered buffers off the main actor and uses TinyASR’s
lower CPU mode under Low Power Mode or serious thermal pressure. A session
without a committed phrase in 60 seconds restarts to release retained PCM
during long silences. The input queue holds at most 64 buffers of up to
4,096 samples each. Overload stops the preview and leaves recording intact.
Cancelling the recording releases the session after any in-flight native call.

## Prepare a private build directory

Run from Workbench on an Apple silicon Mac with Xcode, Python 3.9+ and rustup.
Use a new directory outside the checkout for each upstream revision.

```sh
asr=apps/damai/native/tinyasr
export TINYASR_ROOT="$(mktemp -d "$HOME/Library/Caches/damai-asr.XXXXXX")"
rustup toolchain install 1.85.1 --profile minimal
export RUSTUP_TOOLCHAIN=1.85.1
rustup target add aarch64-apple-ios aarch64-apple-ios-sim
python3 -B "$asr/fetch.py" "$TINYASR_ROOT"
bun run heavy sh "$asr/build.sh" "$TINYASR_ROOT" iphoneos
bun run heavy sh "$asr/build.sh" "$TINYASR_ROOT" iphonesimulator
bun run heavy sh "$asr/build.sh" "$TINYASR_ROOT" test
```

The fetch step checks the pinned [source and model hashes](source.lock.json)
and expanded model hashes. Add `--offline` to reuse cached downloads. Cargo
builds offline with no external crates. Build only the targets you need.
The Mac test needs the local Samantha voice. It generates short and long
AAC recordings and checks silence, bad audio, missing models and cancellation.
It also feeds synthetic speech in real time, prints update times and exercises
revisions, the display limit and recovery from a long silence.

With `TINYASR_ROOT` exported, `sh apps/damai/native/build.sh ios OUT`
includes offline English transcription in the simulator app. Use
`-xcconfig apps/damai/native/tinyasr/TinyASR.xcconfig "TINYASR_ROOT=$TINYASR_ROOT"`
on the iPhone Xcode build. Plain builds remain independent of Rust and
model downloads.

The config sets the Swift import path for `CTinyASR`. Link
`-ltinyasr` from `target/aarch64-apple-ios/release` for devices or
`target/aarch64-apple-ios-sim/release` for the ARM64 simulator. Bundle
the two expanded files in `models/` (40,461,808 bytes) and the
[license notices](licenses/). Keep the downloaded crate, archives and
build products outside Git.

[TinyASR and its models](https://github.com/dkaraush/tinyasr/blob/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/README.md#license)
use Apache 2.0. Upstream credits ESPnet’s YODAS v3 training data (CC BY 3.0).
Keep the [Silero VAD MIT notice](https://github.com/snakers4/silero-vad/blob/446da2ad95fc90d67a3b12e12ea3f5410b9b3ec4/LICENSE)
and the matching Rust runtime notices with the app.
