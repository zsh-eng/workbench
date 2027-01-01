#!/bin/sh
set -eu
: "${SIM:?Set SIM to the UDID of an already booted iPhone simulator}"
native=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/damai-tables.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
# Exercise the real TextKit editor without changing any app target or vault.
cp -R "$native/apple" "$work/apple"
ln -s "$native/prepare.py" "$work/prepare.py"
ln -s "$native/tinyasr" "$work/tinyasr"
sed -i '' 's/window.rootViewController = WorkspaceStack()/NoteTablePreviewTests.launch(in: window)/' "$work/apple/Mobile.swift"
grep -q 'NoteTablePreviewTests.launch(in: window)' "$work/apple/Mobile.swift"
cat "$native/tests/NoteTablePreviewTests.swift" >> "$work/apple/Mobile.swift"
bundle=app.zsheng.damai.tablechecks
derived=${DAMAI_TABLE_DERIVED:-"$work/derived"}
xcodebuild -quiet -project "$work/apple/Damai.xcodeproj" -scheme Damai \
  -configuration Debug -sdk iphonesimulator -destination "platform=iOS Simulator,id=$SIM" ONLY_ACTIVE_ARCH=YES \
  -derivedDataPath "$derived" -jobs 3 -onlyUsePackageVersionsFromResolvedFile \
  "PRODUCT_BUNDLE_IDENTIFIER=$bundle" CODE_SIGN_IDENTITY=- DAMAI_HUB_ORIGIN= DAMAI_JOURNAL_ORIGIN= build
xcrun simctl install "$SIM" "$derived/Build/Products/Debug-iphonesimulator/Damai.app"
xcrun simctl launch --terminate-running-process --console "$SIM" "$bundle" | tee "$work/log"
grep -q '^PASS native table' "$work/log"
