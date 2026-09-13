#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
build_dir="$repo_root/build"
app_bundle="$build_dir/FujiGallery.app"
app_source="$repo_root/tools/fuji-gallery-app/main.swift"
info_plist="$repo_root/tools/fuji-gallery-app/Info.plist"

cmake --build "$build_dir"
bash "$repo_root/scripts/build-bt-probe.sh"

rm -rf "$app_bundle"
mkdir -p \
    "$app_bundle/Contents/MacOS" \
    "$app_bundle/Contents/Helpers" \
    "$app_bundle/Contents/Resources" \
    "$build_dir/swift-module-cache"

xcrun swiftc \
    -swift-version 5 \
    -parse-as-library \
    -module-cache-path "$build_dir/swift-module-cache" \
    -framework AppKit \
    -framework Foundation \
    -framework SwiftUI \
    "$repo_root/tools/fuji-gallery-app/GalleryModels.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryController.swift" \
    "$app_source" \
    -o "$app_bundle/Contents/MacOS/FujiGallery"

cp "$info_plist" "$app_bundle/Contents/Info.plist"
cp "$build_dir/fuji-bt-probe" "$app_bundle/Contents/Helpers/fuji-bt-probe"
cp "$build_dir/libfuji-cli" "$app_bundle/Contents/Helpers/libfuji-cli"

if [[ -f "$repo_root/.fuji-bt-state.json" ]]; then
    cp "$repo_root/.fuji-bt-state.json" "$app_bundle/Contents/Resources/pairing.json"
else
    echo "Warning: no .fuji-bt-state.json exists; the app will need paired-camera state before it can connect."
fi

codesign --force --sign - --identifier local.libfuji.bluetooth-probe \
    "$app_bundle/Contents/Helpers/fuji-bt-probe"
codesign --force --sign - --identifier local.libfuji.ptp-cli \
    "$app_bundle/Contents/Helpers/libfuji-cli"
codesign --force --sign - --identifier local.libfuji.gallery \
    "$app_bundle"

echo "Built $app_bundle"
