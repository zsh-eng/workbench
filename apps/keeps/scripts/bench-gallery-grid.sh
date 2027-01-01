#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/swift-module-cache
xcrun swiftc -O -parse-as-library -swift-version 5 -module-cache-path build/swift-module-cache \
    Shared/{ConnectionTrace,GalleryModels,GalleryRaster}.swift Mac/{GalleryController,MacGrid}.swift \
    tests/GridBench.swift -o build/bench-gallery-grid
build/bench-gallery-grid
