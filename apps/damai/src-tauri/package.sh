#!/bin/sh
# A local macOS app bundle using only Cargo and the system packaging tools.
set -eu
cd "$(dirname "$0")/.."
test "$(uname -s)" = Darwin || { echo "This target requires macOS." >&2; exit 1; }
bun run build:desktop
cd src-tauri
cargo build --locked --release -j 5

app="target/release/bundle/macos/Damai Desktop.app"
contents="$app/Contents"
mkdir -p "$contents/MacOS" "$contents/Resources"
install -m 755 target/release/damai-desktop "$contents/MacOS/damai-desktop"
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
codesign --force --sign - "$app"
codesign --verify --strict "$app"
echo "$PWD/$app"
