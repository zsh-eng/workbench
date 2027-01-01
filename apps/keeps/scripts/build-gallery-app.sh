#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
build_dir="$repo_root/build"
app_bundle="$build_dir/Keeps.app"
app_source="$repo_root/Mac/main.swift"
info_plist="$repo_root/Mac/Info.plist"

worker_dir="$repo_root/${FUJI_BUILD_DIR:-build/mac-worker}"
if [[ ! -f "$worker_dir/CMakeCache.txt" ]]; then
    cmake -S "$repo_root" -B "$worker_dir" -DCMAKE_BUILD_TYPE=RelWithDebInfo
fi
cmake --build "$worker_dir" --target libfuji-cli
# The standalone Bluetooth probe expects the worker beside its executable.
if [[ ! "$worker_dir/libfuji-cli" -ef "$build_dir/libfuji-cli" ]]; then
    cp "$worker_dir/libfuji-cli" "$build_dir/libfuji-cli"
fi
bash "$repo_root/scripts/build-bt-probe.sh"

rm -rf "$app_bundle"
mkdir -p \
    "$app_bundle/Contents/MacOS" \
    "$app_bundle/Contents/Helpers" \
    "$app_bundle/Contents/Resources" \
    "$build_dir/swift-module-cache"

xcrun swiftc \
    -swift-version 5 -O -target "$(uname -m)-apple-macos13" \
    -parse-as-library \
    -module-cache-path "$build_dir/swift-module-cache" \
    -D FRAME_LINK_GALLERY \
    -framework CoreBluetooth \
    "$repo_root/Shared/FujiUUID.swift" \
    -framework AppKit \
    -framework Foundation \
    -framework SwiftUI \
    "$repo_root/Shared/ConnectionTrace.swift" \
    "$repo_root/Mac/MacGrid.swift" \
    "$repo_root/Shared/GalleryRaster.swift" \
    "$repo_root/Mac/LightboxGeometry.swift" \
    "$repo_root/Shared/GalleryModels.swift" \
    "$repo_root/Mac/GalleryController.swift" \
    "$repo_root/Shared/Palette.swift" \
    "$repo_root/Shared/CameraModel.swift" \
    "$app_source" \
    -o "$app_bundle/Contents/MacOS/Keeps"

cp "$info_plist" "$app_bundle/Contents/Info.plist"
cp "$build_dir/fuji-bt-probe" "$app_bundle/Contents/Helpers/fuji-bt-probe"
cp "$worker_dir/libfuji-cli" "$app_bundle/Contents/Helpers/libfuji-cli"

resources="$app_bundle/Contents/Resources"
cp "$repo_root/THIRD_PARTY_NOTICES.txt" "$resources/"
cp -R "$repo_root/ios/Keeps/Turntable" "$resources/"
cp "$repo_root/ios/Keeps/Assets.xcassets/Camera.imageset/Camera.png" "$resources/"
icons="$build_dir/Keeps.iconset"
mkdir -p "$icons"
for n in 16 32 128 256 512; do
    sips -z "$n" "$n" "$repo_root/ios/Keeps/Assets.xcassets/AppIcon.appiconset/Keeps.png" --out "$icons/icon_${n}x${n}.png" >/dev/null
    sips -z "$((n*2))" "$((n*2))" "$repo_root/ios/Keeps/Assets.xcassets/AppIcon.appiconset/Keeps.png" --out "$icons/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil --convert icns "$icons" --output "$resources/Keeps.icns"

codesign --force --sign - --identifier local.libfuji.bluetooth-probe \
    "$app_bundle/Contents/Helpers/fuji-bt-probe"
codesign --force --sign - --identifier local.libfuji.ptp-cli \
    "$app_bundle/Contents/Helpers/libfuji-cli"
codesign --force --sign - --identifier local.libfuji.gallery \
    "$app_bundle"

echo "Built $app_bundle"
