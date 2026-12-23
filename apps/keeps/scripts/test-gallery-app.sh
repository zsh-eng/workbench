#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
worker_dir="$repo_root/${FUJI_BUILD_DIR:-build/mac-worker}"
if [[ ! -f "$worker_dir/CMakeCache.txt" ]]; then
    cmake -S "$repo_root" -B "$worker_dir" -DLIBFUJI_INCLUDE_CLI=ON -DCMAKE_BUILD_TYPE=RelWithDebInfo
fi
cmake --build "$worker_dir" --target fuji-gallery-fake fuji-handles-test
xcrun swiftc -swift-version 5 -parse-as-library \
    -module-cache-path "$repo_root/build/swift-module-cache" \
    -framework AppKit -framework Foundation -framework Combine \
    "$repo_root/tools/fuji-gallery-app/ConnectionTrace.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryRaster.swift" \
    "$repo_root/tools/fuji-gallery-app/LightboxGeometry.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryModels.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryController.swift" \
    "$repo_root/tools/fuji-bt-probe/CameraWiFiLaunch.swift" \
    "$repo_root/tests/GalleryAppTests.swift" \
    -o "$repo_root/build/fuji-gallery-app-tests"
"$repo_root/build/fuji-gallery-app-tests" "$worker_dir/fuji-gallery-fake"
