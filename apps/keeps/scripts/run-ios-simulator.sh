#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
device="${FUJI_SIMULATOR:-booted}"
bundle=local.libfuji.FrameLink
if [[ "${1:-}" == "--skip-build" ]]; then
    shift
else
    xcodebuild -quiet -project ios/FrameLink.xcodeproj -scheme FrameLink \
        -configuration Debug -destination 'generic/platform=iOS Simulator' \
        -derivedDataPath build/ios CODE_SIGNING_ALLOWED=NO build
fi
xcrun simctl install "$device" build/ios/Build/Products/Debug-iphonesimulator/FrameLink.app
container="$(xcrun simctl get_app_container "$device" "$bundle" data)"
source_dir="$HOME/Library/Application Support/FujiGalleryPrototype/gallery-cache"
if [[ -f "$source_dir/gallery.json" ]]; then
    # Only copy previews explicitly listed by this Mac's gallery. Never bundle
    # photos, camera IDs, network credentials, logs, or the pairing file.
    python3 scripts/seed-ios.py "$source_dir" "$container/Library/Caches/Roll"
fi
xcrun simctl launch --terminate-running-process "$device" "$bundle" "$@"
