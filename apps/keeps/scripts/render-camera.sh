#!/usr/bin/env bash
# Regenerate the bundled artwork on macOS with Xcode and ImageMagick 7.
set -euo pipefail
cd "$(dirname "$0")/.."
assets=ios/FrameLink/Assets.xcassets
mkdir -p build
xcrun clang++ -O3 -std=c++17 -fblocks tools/camera-icon/render.cpp -o build/camera-render
if [[ "${1:-}" == "--turntable" ]]; then
    # Fixed canvas and pivot for every pose. The two resting poses get
    # higher resolution. No extra decoding is needed while dragging.
    folder=ios/FrameLink/Turntable
    mkdir -p "$folder"
    for ((i=0; i<96; i++)); do
        angle=$(awk -v frame="$i" 'BEGIN {print 3.75 * frame}')
        size=320
        if ((i == 48 || i == 90)); then size=800; fi
        build/camera-render 960 "$angle" | magick -size 960x768 -depth 8 rgba:- \
            -resize "${size}x" -quality 91 -strip "$folder/$i.webp"
    done
    exit
fi
build/camera-render 2400 | magick -size 2400x1920 -depth 8 rgba:- -trim +repage -resize 960x \
    -strip "$assets/Camera.imageset/Camera.png"
magick -size 1024x1024 xc:'#f2f1ed' \
    \( "$assets/Camera.imageset/Camera.png" -resize 856x \
       \( +clone -background '#211f1b' -shadow 42x32+0+42 \) +swap -background none -layers merge +repage \) \
    -gravity center -geometry +0-2 -composite -alpha off -depth 8 -strip \
    "PNG24:$assets/AppIcon.appiconset/FrameLink.png"
