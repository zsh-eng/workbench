"""Stage a read-only copy of the production web build inside a native app."""
import argparse
import html
import ipaddress
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
from urllib.parse import urlsplit
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
APP = ROOT.parent


def hub_origin(value, platform):
    if not value:
        return ""
    error = ValueError("DAMAI_HUB_ORIGIN requires one HTTPS origin. Only macOS also accepts HTTP loopback.")
    if not value.isascii() or any(char.isspace() or not char.isprintable() for char in value):
        raise error
    try:
        url = urlsplit(value)
        port = url.port
    except ValueError:
        raise error from None
    host = url.hostname
    if not host or url.username is not None or url.password is not None or port == 0:
        raise error
    if url.scheme == "http":
        if platform != "macos" or host not in ("localhost", "127.0.0.1", "::1"):
            raise error
    elif url.scheme != "https":
        raise error
    if host == "appassets.androidplatform.net" or len(host) > 253 or "%" in host:
        raise error
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if not all(re.fullmatch(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?", label)
                   for label in host.split(".")):
            raise error
    authority = "[" + host + "]" if ":" in host else host
    origin = url.scheme + "://" + authority
    original = origin + (":" + str(port) if port else "")
    if value.lower() not in (original, original + "/"):
        raise error
    if port and port != (443 if url.scheme == "https" else 80):
        origin += ":" + str(port)
    if origin == "http://127.0.0.1:48637":
        raise error
    return origin


def web(platform, source, dest, hub):
    if dest.is_symlink() or (dest.exists() and not (dest / "damai-native.js").is_file()):
        raise SystemExit("Refusing to replace an unrecognized folder: " + str(dest))
    # Xcode does not load the shell profile that usually adds Bun to PATH.
    bun = shutil.which("bun") or Path.home() / ".bun/bin/bun"
    dest.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=dest.parent) as temporary:
        stage = Path(temporary) / "Web"
        result = subprocess.run([bun, "--no-install", "--no-env-file", APP / "scripts/web-build.ts",
                                 source, stage], stderr=subprocess.PIPE, text=True)
        if result.returncode:
            raise SystemExit(result.stderr.strip() or "Could not stage the Damai web build.")
        shutil.copyfile(ROOT / "bridge.js", stage / "damai-native.js")
        (stage / "damai-hub.txt").write_text(hub, encoding="utf-8")
        index = stage / "index.html"
        page = index.read_text(encoding="utf-8")
        tag = ('<script src="/damai-native.js" data-platform="' + platform
               + '" data-hub-origin="' + html.escape(hub, quote=True) + '"></script>')
        if page.count("<head>") != 1:
            raise SystemExit("Expected one <head> element in the Damai build.")
        if platform == "ios":
            # Only the iOS host opts into ignoring these limits for user zoom
            # (Browser.swift). Cap the automatic focus scale in that host only.
            marker = "initial-scale=1,"
            if page.count(marker) != 1:
                raise SystemExit("Expected one initial viewport scale in the Damai build.")
            page = page.replace(marker, marker + " maximum-scale=1,")
        index.write_text(page.replace("<head>", "<head>" + tag), encoding="utf-8")
        if dest.exists():
            shutil.rmtree(dest)
        stage.rename(dest)


def android_icon(source, dest, layer):
    svg = ElementTree.parse(source).getroot()
    rect = svg.find("{http://www.w3.org/2000/svg}rect")
    if layer == "foreground":
        svg.remove(rect)
        # Keep the mark inside the 66dp safe circle of the 108dp canvas.
        svg.set("viewBox", "-134 -134 780 780")
    else:
        rect.attrib.pop("rx", None)
        for child in list(svg):
            if child.tag.endswith("path"):
                svg.remove(child)
    dest.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(["rsvg-convert", "-w", "432", "-h", "432", "-o", str(dest)],
                   input=ElementTree.tostring(svg), check=True)


def apple_icons(resources, cache, platform, sdk):
    # actool generates the layered asset catalog and the legacy flat files.
    targets = ["--target-device", "mac"] if platform == "macos" else [
        "--target-device", "iphone", "--target-device", "ipad"]
    cache.mkdir(parents=True, exist_ok=True)
    subprocess.run(["xcrun", "actool", str(ROOT / "apple" / "AppIcon.icon"),
                    "--compile", str(resources), "--platform", sdk, *targets,
                    "--minimum-deployment-target", "14.0" if platform == "macos" else "17.0",
                    "--app-icon", "AppIcon",
                    "--output-partial-info-plist", str(cache / "icons.plist")], check=True)


def android_resources(source, output, hub):
    shutil.copytree(ROOT / "android" / "res", output / "res")
    for layer in ("foreground", "background"):
        android_icon(source, output / "res" / "drawable-nodpi" / ("damai_" + layer + ".png"), layer)
    manifest = (ROOT / "android" / "AndroidManifest.xml").read_text()
    if hub:
        permission = '<uses-permission android:name="android.permission.INTERNET"/>'
        manifest = manifest.replace("<!-- DAMAI_HUB_PERMISSION -->", permission)
    (output / "AndroidManifest.xml").write_text(manifest)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("platform", choices=["ios", "macos", "android"])
    parser.add_argument("output", type=Path)
    parser.add_argument("cache", type=Path)
    parser.add_argument("--source", type=Path, default=APP / "dist")
    parser.add_argument("--sdk")
    args = parser.parse_args()
    source = args.source.absolute()
    try:
        hub = hub_origin(os.environ.get("DAMAI_HUB_ORIGIN", ""), args.platform)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    args.cache.mkdir(parents=True, exist_ok=True)
    if args.platform == "android":
        web("android", source, args.output / "assets" / "web", hub)
        android_resources(args.output / "assets/web/icon.svg", args.output, hub)
    else:
        web(args.platform, source, args.output / "Web", hub)
        apple_icons(args.output, args.cache, args.platform, args.sdk)


if __name__ == "__main__":
    main()
