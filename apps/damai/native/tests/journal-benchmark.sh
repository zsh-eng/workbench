#!/bin/sh
set -eu
: "${SIM:?Set SIM to the UDID of an already booted iPhone simulator}"
native=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d "${TMPDIR:-/tmp}/damai-bench.XXXXXXXX")
trap 'rm -rf "$work"' EXIT
# The test extension needs file-private access. Stage a disposable copy,
# leaving the checked-out app and its normal Xcode targets untouched.
cp -R "$native/apple" "$work/apple"
ln -s "$native/prepare.py" "$work/prepare.py"
ln -s "$native/tinyasr" "$work/tinyasr"
cat "$native/tests/JournalBenchmark.swift" >> "$work/apple/JournalView.swift"
bundle=app.zsheng.damai.journalbenchmark
derived=${DAMAI_BENCH_DERIVED:-"$work/derived"}
xcodebuild -quiet -project "$work/apple/Damai.xcodeproj" -scheme Damai \
  -configuration Release -sdk iphonesimulator -destination "platform=iOS Simulator,id=$SIM" ONLY_ACTIVE_ARCH=YES \
  -derivedDataPath "$derived" -jobs 3 -onlyUsePackageVersionsFromResolvedFile \
  "PRODUCT_BUNDLE_IDENTIFIER=$bundle" SWIFT_ACTIVE_COMPILATION_CONDITIONS=DAMAI_JOURNAL_BENCHMARK \
  CODE_SIGN_IDENTITY=- DAMAI_HUB_ORIGIN= DAMAI_JOURNAL_ORIGIN= build
xcrun simctl install "$SIM" "$derived/Build/Products/Release-iphonesimulator/Damai.app"
for fixture in Plain Mixed; do
  echo "$fixture"
  if ! xcrun simctl launch --terminate-running-process --console "$SIM" "$bundle" "-$fixture" > "$work/log" ||
      ! grep -q '^JOURNAL PASS' "$work/log"; then
    tail -40 "$work/log" >&2
    exit 1
  fi
  grep '^JOURNAL ' "$work/log"
done
