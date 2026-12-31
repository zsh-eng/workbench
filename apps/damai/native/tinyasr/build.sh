#!/bin/sh
# Build a previously prepared tree. Downloads are confined to the separate fetch step.
set -eu
umask 077
here=$(cd "$(dirname "$0")" && pwd)
if [ "$#" != 2 ] || [ ! -d "$1" ]; then
    echo "Usage: sh build.sh PREPARED_ROOT iphoneos|iphonesimulator|test" >&2
    exit 64
fi
root=$(cd "$1" && pwd -P)
sdk=$2
case "$sdk" in
    iphoneos) target=aarch64-apple-ios ;;
    iphonesimulator) target=aarch64-apple-ios-sim ;;
    test) target="" ;;
    *) echo "Unknown TinyASR build target: $2" >&2; exit 64 ;;
esac

python3 -B "$here/fetch.py" "$root" --offline
cd "$root"
mkdir -p tmp cargo-cache
export TMPDIR="$root/tmp" CARGO_HOME="$root/cargo-cache" CARGO_TARGET_DIR="$root/target"
export RUSTUP_AUTO_INSTALL=0
if [ "$(rustc --version)" != "rustc 1.85.1 (4eb161250 2025-03-15)" ]; then
    echo "Use Rust 1.85.1 for TinyASR." >&2
    exit 1
fi
set -- cargo build --manifest-path vendor/Cargo.toml --lib --release --features c-api --locked --offline -j 1
if [ -n "$target" ]; then
    SDKROOT=$(xcrun --sdk "$sdk" --show-sdk-path)
    export SDKROOT IPHONEOS_DEPLOYMENT_TARGET=17.0
    "$@" --target "$target"
    shasum -a 256 "target/$target/release/libtinyasr.a"
else
    "$@"
    xcrun swiftc -swift-version 5 -warnings-as-errors -parse-as-library -O -D TINYASR_HOST_TEST \
        -module-cache-path "$root/modules" -I "$root" -L "$root/target/release" -ltinyasr \
        "$here/JournalTranscriber.swift" "$here/tests/JournalTranscriberTests.swift" -o tinyasr-test
    python3 -B "$here/tests/synthetic.py" "$root"
fi
