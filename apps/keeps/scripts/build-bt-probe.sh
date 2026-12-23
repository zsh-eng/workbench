#!/usr/bin/env bash
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
output_dir="$repo_root/build"
source_file="$repo_root/tools/fuji-bt-probe/main.swift"
info_plist="$repo_root/tools/fuji-bt-probe/Info.plist"
output_file="$output_dir/fuji-bt-probe"

mkdir -p "$output_dir/swift-module-cache"

xcrun swiftc \
    -swift-version 5 \
    -module-cache-path "$output_dir/swift-module-cache" \
    -framework CoreBluetooth \
    -framework CoreWLAN \
    -framework Foundation \
    -Xlinker -sectcreate \
    -Xlinker __TEXT \
    -Xlinker __info_plist \
    -Xlinker "$info_plist" \
    "$repo_root/tools/fuji-bt-probe/CameraWiFiLaunch.swift" \
    "$source_file" \
    "$repo_root/tools/fuji-gallery-app/ConnectionTrace.swift" \
    "$repo_root/tools/fuji-bt-probe/FujiUUID.swift" \
    -o "$output_file"

codesign --force --sign - --identifier local.libfuji.bluetooth-probe "$output_file"
echo "Built $output_file"
