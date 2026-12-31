#!/bin/sh
# The web bundle is prepared independently from the native toolchains.
set -eu
umask 077
here=$(cd "$(dirname "$0")" && pwd)
if [ "$#" != 2 ]; then
    echo "Usage: sh apps/damai/native/build.sh macos|ios|android|test-macos OUT" >&2
    exit 64
fi
out=$(mkdir -p "$2" && cd "$2" && pwd)
web="$here/../dist"
if [ ! -f "$web/index.html" ] || [ ! -f "$web/icon.svg" ]; then
    echo "Build the Damai web app before packaging." >&2
    exit 1
fi
case "$1" in
    macos) sdk=macosx; destination="platform=macOS"; product=Debug ;;
    ios) sdk=iphonesimulator; destination="generic/platform=iOS Simulator"; product=Debug-iphonesimulator ;;
    android) exec sh "$here/android/build.sh" "$out/android" "$web" ;;
    test-macos) exec sh "$here/tests/apple.sh" "$out" "$web" ;;
    *) echo "Unknown native target: $1" >&2; exit 64 ;;
esac
target=$1
set --
if [ "$target" = ios ] && [ -n "${TINYASR_ROOT:-}" ]; then
    set -- -xcconfig "$here/tinyasr/TinyASR.xcconfig" "TINYASR_ROOT=$TINYASR_ROOT"
fi
xcodebuild -quiet -project "$here/apple/Damai.xcodeproj" -scheme Damai -configuration Debug \
    -sdk "$sdk" -destination "$destination" -derivedDataPath "$out/$target" \
    CODE_SIGN_IDENTITY=- ARCHS="$(uname -m)" DAMAI_HUB_ORIGIN="${DAMAI_HUB_ORIGIN:-}" \
    DAMAI_JOURNAL_ORIGIN="${DAMAI_JOURNAL_ORIGIN:-}" "$@" build
bundle="$out/$target/Build/Products/$product/Damai.app"
codesign --verify --strict "$bundle"
printf 'Bundle at %s\n' "$bundle"
