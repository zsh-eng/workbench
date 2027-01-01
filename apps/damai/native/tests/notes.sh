#!/bin/sh
# Use the exact bindings and checksum-verified artifact resolved by the iOS build.
set -eu
base=$(cd "$(dirname "$0")/.." && pwd)
packages="$1/ios/SourcePackages"
lib="$packages/artifacts/loro-swift/LoroFFI/loroFFI.xcframework/macos-arm64_x86_64"
if [ ! -d "$lib" ]; then
    echo "Build ios into the same output directory first." >&2
    exit 1
fi
out=$(mktemp -d "$1/native-notes.XXXXXX")
headers="$lib/Headers/loroFFI"
xcrun swiftc -swift-version 5 -module-name Loro -emit-module -emit-library \
    -I "$headers" -L "$lib" -lloro_swift -o "$out/libLoro.dylib" \
    -emit-module-path "$out/Loro.swiftmodule" "$packages"/checkouts/loro-swift/Sources/Loro/*.swift
for test in NoteHistory NoteIndex NoteCatalog NoteLookup NativeTransfer NoteSync; do
    set --
    case "$test" in
        NoteSync) set -- "$base/apple/NoteSync.swift";;
        NoteIndex) set -- "$base/tests/NotePanelFixtures.swift" "$base/apple/NoteIndex.swift";;
        NoteCatalog) set -- "$base/tests/NotePanelFixtures.swift" "$base/apple/NoteIndex.swift" "$base/apple/NoteCatalog.swift";;
        NoteLookup) set -- "$base/tests/NotePanelFixtures.swift" "$base/apple/NoteIndex.swift" "$base/apple/NoteTools.swift" \
            "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" "$base/apple/JournalSearch.swift";;
    esac
    xcrun swiftc -swift-version 5 -warnings-as-errors -D NATIVE_NOTES_TEST \
        -I "$headers" -I "$out" -L "$out" -lLoro "$base/apple/NoteHistory.swift" \
        "$base/apple/NativeVault.swift" "$base/apple/NativeTransfer.swift" "$@" \
        "$base/tests/${test}Tests.swift" -o "$out/$test"
    "$out/$test"
    if [ "$test" = NoteSync ]; then bun "$base/tests/note-sync.ts" "$out/$test"; fi
done
