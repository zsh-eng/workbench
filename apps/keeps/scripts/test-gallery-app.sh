#!/usr/bin/env bash
set -euo pipefail
script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
cmake --build "$repo_root/build" --target fuji-gallery-fake fuji-handles-test
xcrun swiftc -swift-version 5 -parse-as-library \
    -module-cache-path "$repo_root/build/swift-module-cache" \
    -framework AppKit -framework Foundation -framework Combine \
    "$repo_root/tools/fuji-gallery-app/GalleryModels.swift" \
    "$repo_root/tools/fuji-gallery-app/GalleryController.swift" \
    "$repo_root/tests/GalleryAppTests.swift" \
    -o "$repo_root/build/fuji-gallery-app-tests"
"$repo_root/build/fuji-gallery-app-tests" "$repo_root/build/fuji-gallery-fake"
