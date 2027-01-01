#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p build/swift-module-cache
xcrun swiftc -swift-version 5 -O -parse-as-library -module-cache-path build/swift-module-cache \
    Shared/ConnectionTrace.swift Shared/CameraTCP.swift Shared/FujiPTP.swift tests/FujiPTPTests.swift -o build/test-ios-ptp
build/test-ios-ptp
