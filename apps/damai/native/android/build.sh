#!/bin/sh
# Reproducible local debug APK. All generated files and the local debug key stay in OUT.
set -eu
umask 077
here=$(cd "$(dirname "$0")" && pwd)
out=$(mkdir -p "$1" && cd "$1" && pwd)
: "$ANDROID_HOME" "$JAVA_HOME"
export PATH="$JAVA_HOME/bin:$PATH"
tools="$ANDROID_HOME/build-tools/36.0.0"
platform="$ANDROID_HOME/platforms/android-36/android.jar"
work=$(mktemp -d "$out/build.XXXXXX")
python3 "$here/../prepare.py" android "$work" "$work" --source "$2"
mkdir -p "$work/classes" "$work/dex"
javac --release 11 -encoding UTF-8 -classpath "$platform" -d "$work/classes" "$here"/*.java
jar --create --file "$work/classes.jar" -C "$work/classes" .
"$tools/d8" --min-api 30 --lib "$platform" --output "$work/dex" "$work/classes.jar"
"$tools/aapt2" compile --dir "$work/res" -o "$work/resources.zip"
"$tools/aapt2" link -I "$platform" --manifest "$work/AndroidManifest.xml" -A "$work/assets" \
    -o "$work/app.apk" "$work/resources.zip"
(cd "$work/dex" && zip -q -0 "$work/app.apk" classes.dex)
"$tools/zipalign" -f 4 "$work/app.apk" "$work/aligned.apk"
if [ ! -e "$out/debug.p12" ]; then
    keytool -genkeypair -alias damai-debug -storetype PKCS12 -keystore "$out/debug.p12" \
        -keyalg RSA -keysize 2048 -validity 3650 -storepass android -keypass android \
        -dname "CN=Damai Local Debug"
fi
"$tools/apksigner" sign --ks "$out/debug.p12" --ks-key-alias damai-debug \
    --ks-pass pass:android --key-pass pass:android --out "$out/Damai-debug.apk" "$work/aligned.apk"
"$tools/apksigner" verify --verbose "$out/Damai-debug.apk"
"$tools/aapt2" dump badging "$out/Damai-debug.apk" | grep -E '^(package:|sdkVersion:|targetSdkVersion:|launchable-activity:)'
printf 'APK at %s\n' "$out/Damai-debug.apk"
