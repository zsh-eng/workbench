#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
build_dir="$repo_root/build"
app_bundle="$build_dir/FujiGallery.app"
app_source="$repo_root/tools/fuji-gallery-app/main.swift"
info_plist="$repo_root/tools/fuji-gallery-app/Info.plist"

worker_dir="$repo_root/${FUJI_BUILD_DIR:-build/mac-worker}"
if [[ ! -f "$worker_dir/CMakeCache.txt" ]]; then
    cmake -S "$repo_root" -B "$worker_dir" -DLIBFUJI_INCLUDE_CLI=ON -DCMAKE_BUILD_TYPE=RelWithDebInfo
fi
cmake --build "$worker_dir"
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
    "$repo_root/tools/fuji-bt-probe/FujiUUID.swift" \
    -framework AppKit \
    -framework Foundation \
    -framework SwiftUI \
    "$repo_root/tools/fuji-gallery-app/ConnectionTrace.swift" \
    "$repo_root/tools/fuji-gallery-app/MacGrid.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryRaster.swift" \
    "$repo_root/tools/fuji-gallery-app/LightboxGeometry.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryModels.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryController.swift" \
    "$repo_root/ios/FrameLink/Palette.swift" \
    "$repo_root/ios/FrameLink/CameraModel.swift" \
    "$app_source" \
    -o "$app_bundle/Contents/MacOS/FujiGallery"

cp "$info_plist" "$app_bundle/Contents/Info.plist"
cp "$build_dir/fuji-bt-probe" "$app_bundle/Contents/Helpers/fuji-bt-probe"
cp "$worker_dir/libfuji-cli" "$app_bundle/Contents/Helpers/libfuji-cli"

resources="$app_bundle/Contents/Resources"
cp -R "$repo_root/ios/FrameLink/Turntable" "$resources/"
cp "$repo_root/ios/FrameLink/Assets.xcassets/Camera.imageset/Camera.png" "$resources/"
icons="$build_dir/FrameLink.iconset"
mkdir -p "$icons"
for n in 16 32 128 256 512; do
    sips -z "$n" "$n" "$repo_root/ios/FrameLink/Assets.xcassets/AppIcon.appiconset/FrameLink.png" --out "$icons/icon_${n}x${n}.png" >/dev/null
    sips -z "$((n*2))" "$((n*2))" "$repo_root/ios/FrameLink/Assets.xcassets/AppIcon.appiconset/FrameLink.png" --out "$icons/icon_${n}x${n}@2x.png" >/dev/null
done
iconutil --convert icns "$icons" --output "$resources/FrameLink.icns"

codesign --force --sign - --identifier local.libfuji.bluetooth-probe \
    "$app_bundle/Contents/Helpers/fuji-bt-probe"
codesign --force --sign - --identifier local.libfuji.ptp-cli \
    "$app_bundle/Contents/Helpers/libfuji-cli"
codesign --force --sign - --identifier local.libfuji.gallery \
    "$app_bundle"

echo "Built $app_bundle"
