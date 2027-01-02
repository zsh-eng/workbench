#!/bin/sh
# A local macOS app bundle using only Cargo and the system packaging tools.
set -eu
cd "$(dirname "$0")/.."
test "$(uname -s)" = Darwin || { echo "This target requires macOS." >&2; exit 1; }
unset VITE_DAMAI_GUIDES_DEMO
bun run build
bun run build:desktop
cd src-tauri
cargo build --locked --release -j 5

app="target/release/bundle/macos/Damai Desktop.app"
mkdir -p "$(dirname "$app")"
stage=$(mktemp -d "target/release/bundle/macos/stage.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
contents="$stage/Damai Desktop.app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
install -m 755 target/release/damai-desktop "$contents/MacOS/damai-desktop"
# Reuse the checked web assets, CLI and Loro runtime from the Mac preview.
bun ../scripts/package-mac.ts "$stage/preview"
resources="$contents/Resources"
mkdir -p "$resources/bin" "$resources/hub"
for name in bin node_modules dist; do
  mv "$stage/preview/.damai/$name" "$resources/hub/"
done
chmod -R a+rX "$resources/hub"
install -m 755 damai "$resources/bin/damai"
install -m 644 ../GUIDES.md "$resources/GUIDES.md"
sips -s format icns ../public/icon-512.png --out "$contents/Resources/Damai.icns" >/dev/null
identifier=$(plutil -extract identifier raw tauri.conf.json)
version=$(plutil -extract version raw tauri.conf.json)
cat > "$contents/Info.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleIdentifier</key><string>$identifier</string>
  <key>CFBundleName</key><string>Damai Desktop</string>
  <key>CFBundleExecutable</key><string>damai-desktop</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleIconFile</key><string>Damai</string>
  <key>CFBundleShortVersionString</key><string>$version</string>
  <key>CFBundleVersion</key><string>1</string>
  <key>LSMinimumSystemVersion</key><string>12.0</string>
  <key>NSHighResolutionCapable</key><true/>
</dict>
</plist>
PLIST
plutil -lint "$contents/Info.plist"
codesign --force --sign - "$stage/Damai Desktop.app"
codesign --verify --deep --strict "$stage/Damai Desktop.app"
"$resources/bin/damai" guides | cmp - ../GUIDES.md
test "$("$resources/bin/damai" --version)" = "$version"
if [ -e "$app" ]; then mv "$app" "$stage/previous.app"; fi
mv "$stage/Damai Desktop.app" "$app"
echo "$PWD/$app"
