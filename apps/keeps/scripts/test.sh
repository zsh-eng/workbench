#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
bash scripts/test-gallery-app.sh
ctest --test-dir "${FUJI_BUILD_DIR:-build/mac-worker}" --output-on-failure
python3 scripts/test-gallery-session.py
bash scripts/test-ios-ptp.sh
xcrun swiftc -parse-as-library -module-cache-path build/swift-module-cache \
    ios/Keeps/Crop.swift tests/CropTests.swift -o build/test-crop
build/test-crop
for test in scripts/test-connection-report.py scripts/test-fuji-*.py; do
    python3 "$test"
done
