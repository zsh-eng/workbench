#!/bin/sh
# Build an isolated, background-only WKWebView test executable for synthetic data.
set -eu
umask 077
base=$(cd "$(dirname "$0")/.." && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd)
test=$(mktemp -d "$out/apple-test.XXXXXX")
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalAudio.swift" "$base/tests/JournalAudioTests.swift" -o "$test/JournalAudio"
"$test/JournalAudio"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/NoteTypography.swift" "$base/tests/NoteTypographyTests.swift" -o "$test/Typography"
"$test/Typography"
for suite in NoteTable NoteTableSizing; do
    xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
        "$base/apple/$suite.swift" "$base/tests/${suite}Tests.swift" -o "$test/$suite"
    "$test/$suite"
done
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalCapture.swift" "$base/tests/JournalCaptureTests.swift" -o "$test/JournalCapture"
"$test/JournalCapture"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalView.swift" "$base/apple/JournalReply.swift" "$base/apple/JournalComposer.swift" \
    "$base/apple/JournalCell.swift" "$base/apple/JournalMessageMenu.swift" \
    "$base/tests/JournalPagingTests.swift" -o "$test/JournalPaging"
"$test/JournalPaging"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" \
    "$base/tests/JournalLocalTests.swift" -o "$test/JournalLocal"
"$test/JournalLocal"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" \
    "$base/apple/JournalCapture.swift" "$base/apple/JournalLinkPreviews.swift" \
    "$base/tests/JournalLinkPreviewTests.swift" -o "$test/JournalLinkPreview"
"$test/JournalLinkPreview"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" "$base/apple/JournalSearch.swift" \
    "$base/tests/JournalSearchTests.swift" -o "$test/JournalSearch"
"$test/JournalSearch"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" "$base/apple/JournalSync.swift" \
    "$base/tests/JournalSyncTests.swift" -o "$test/JournalSync"
"$test/JournalSync"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/JournalRecord.swift" "$base/apple/JournalLocal.swift" "$base/apple/JournalSync.swift" \
    "$base/apple/JournalBackup.swift" "$base/tests/JournalBackupTests.swift" -o "$test/JournalBackup"
"$test/JournalBackup"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/WritingEdits.swift" "$base/tests/WritingEditsTests.swift" -o "$test/WritingEdits"
"$test/WritingEdits"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/SidebarTravel.swift" "$base/tests/SidebarTravelTests.swift" -o "$test/SidebarTravel"
"$test/SidebarTravel"
xcrun swiftc -swift-version 5 -warnings-as-errors -module-cache-path "$out/modules" \
    "$base/apple/HistoryDial.swift" "$base/tests/HistoryDialTests.swift" -o "$test/HistoryDial"
"$test/HistoryDial"
app="$test/Smoke.app/Contents"
mkdir -p "$app/MacOS" "$app/Resources"
cat > "$app/Info.plist" <<'PLIST'
<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
  <key>CFBundleIdentifier</key><string>app.zsheng.damai.native-tests</string>
  <key>CFBundleExecutable</key><string>Smoke</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>LSUIElement</key><true/>
  <key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
</dict></plist>
PLIST
/usr/bin/python3 "$base/prepare.py" macos "$app/Resources" "$test" --sdk macosx --source "$2"
printf '\0asm\1\0\0\0' > "$app/Resources/Web/test-module.wasm"
cat > "$app/Resources/Web/test-module.js" <<'WORKER'
onmessage = async () => {
  try {
    await WebAssembly.compileStreaming(fetch("/test-module.wasm"));
    postMessage("wasm");
  } catch (error) { postMessage(error.message); }
};
WORKER
xcrun swiftc -swift-version 5 -D DAMAI_TEST -module-cache-path "$out/modules" \
    "$base/apple/Browser.swift" "$base/apple/Documents.swift" "$base/apple/BundledSite.swift" \
    "$base/tests/NativeSmoke.swift" -o "$app/MacOS/Smoke"
codesign --force --sign - "$test/Smoke.app"
run=$(uuidgen)
for attempt in 1 2; do
    "$app/MacOS/Smoke" "$test/Synthetic" "$run" "$attempt"
done
