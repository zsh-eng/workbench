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
import sys
from urllib.parse import urlsplit
from xml.etree import ElementTree

ROOT = Path(__file__).resolve().parent
APP = ROOT.parent


def hub_origin(value, platform, setting="DAMAI_HUB_ORIGIN"):
    if not value:
        return ""
    error = ValueError(f"{setting} requires one HTTPS origin. Only macOS also accepts HTTP loopback.")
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


def origins(platform):
    hub = hub_origin(os.environ.get("DAMAI_HUB_ORIGIN", ""), platform)
    # iPhone uses Journal's native transport outside the web surface.
    journal = "" if platform == "ios" else hub_origin(
        os.environ.get("DAMAI_JOURNAL_ORIGIN", ""), platform, "DAMAI_JOURNAL_ORIGIN")
    return hub, journal


def connect_routes(hub, journal):
    # CSP treats a trailing slash as a path prefix. Only digest routes
    # need one. Explicitly configuring the same proxy for both is fine.
    routes = []
    if hub:
        routes.extend(hub + "/api/" + path for path in ("hub", "changes", "config", "presence", "blob/"))
    if journal:
        routes.extend(journal + "/api/journal" + path for path in ("", "/changes", "/events", "/objects/"))
    return routes


def web(platform, source, dest, hub, journal=""):
    if platform == "ios":
        journal = ""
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
        (stage / "damai-connect.txt").write_text("\n".join(connect_routes(hub, journal)), encoding="utf-8")
        index = stage / "index.html"
        page = index.read_text(encoding="utf-8")
        tag = ('<script src="/damai-native.js" data-platform="' + platform
               + '" data-hub-origin="' + html.escape(hub, quote=True)
               + '" data-journal-origin="' + html.escape(journal, quote=True) + '"></script>')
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


def android_resources(source, output, network):
    shutil.copytree(ROOT / "android" / "res", output / "res")
    for layer in ("foreground", "background"):
        android_icon(source, output / "res" / "drawable-nodpi" / ("damai_" + layer + ".png"), layer)
    manifest = (ROOT / "android" / "AndroidManifest.xml").read_text()
    if network:
        permission = '<uses-permission android:name="android.permission.INTERNET"/>'
        manifest = manifest.replace("<!-- DAMAI_HUB_PERMISSION -->", permission)
    (output / "AndroidManifest.xml").write_text(manifest)


def fieldwork(resources):
    """Stage only the bundled fictional examples. Never read a device library."""
    target = resources / "Fieldwork.json"
    if target.is_symlink():
        raise SystemExit("Unexpected Fieldwork resource")
    if os.environ.get("CONFIGURATION") != "Debug" or os.environ.get("DAMAI_FIXTURES") != "1":
        # Never reuse an earlier test resource on incremental release builds.
        target.unlink(missing_ok=True)
        return
    bun = shutil.which("bun") or str(Path.home() / ".bun" / "bin" / "bun")
    data = subprocess.check_output([bun, "--no-env-file", str(ROOT / "sample.ts")], cwd=APP)
    target.write_bytes(data)


def voice_models(resources):
    """Stage only the checked offline models and their notices, outside Web."""
    target = resources / "TinyASR"
    marker = ".damai-models"
    if target.is_symlink() or (target.exists() and not (target / marker).is_file()):
        raise SystemExit("Unexpected speech resource directory")
    if target.exists():
        shutil.rmtree(target)
    if os.environ.get("DAMAI_EMBED_TINYASR") != "YES":
        return
    root = Path(os.environ.get("TINYASR_ROOT", ""))
    if not root.is_absolute() or not (root / "module.modulemap").is_file():
        raise SystemExit("Set TINYASR_ROOT to the prepared TinyASR directory.")
    sys.dont_write_bytecode = True
    from tinyasr.fetch import MODELS, verify

    with tempfile.TemporaryDirectory(dir=resources) as staging:
        stage = Path(staging) / 'payload'
        stage.mkdir()
        for name, (size, digest) in MODELS.items():
            source = root / "models" / name
            verify(source, size, digest)
            shutil.copyfile(source, stage / name)
            verify(stage / name, size, digest)
        notices = ROOT / "tinyasr" / "licenses"
        for notice in notices.glob("*.txt"):
            shutil.copyfile(notice, stage / notice.name)
        (stage / marker).write_text("1\n")
        stage.rename(target)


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
        hub, journal = origins(args.platform)
    except ValueError as error:
        raise SystemExit(str(error)) from None
    args.cache.mkdir(parents=True, exist_ok=True)
    if args.platform == "android":
        web("android", source, args.output / "assets" / "web", hub, journal)
        android_resources(args.output / "assets/web/icon.svg", args.output, bool(hub or journal))
    else:
        if args.platform == "macos":
            web(args.platform, source, args.output / "Web", hub, journal)
        else:
            # Remove only the bundle staged by earlier incremental iOS builds.
            old = args.output / "Web"
            if not old.is_symlink() and (old / "damai-native.js").is_file():
                shutil.rmtree(old)
        apple_icons(args.output, args.cache, args.platform, args.sdk)
        if args.platform == "ios":
            # Stage the same pinned, standalone renderer used by the live editor.
            # JavaScriptCore loads it only when a diagram enters the painting window.
            pele = APP / "node_modules/pele"
            shutil.copyfile(pele / "dist/pele.global.js", args.output / "pele.js")
            shutil.copyfile(pele / "LICENSE", args.output / "pele-LICENSE.txt")
            katex = APP / "node_modules/katex"
            shutil.copyfile(katex / "dist/katex.min.js", args.output / "katex.js")
            shutil.copyfile(katex / "LICENSE", args.output / "katex-LICENSE.txt")
            metrics = (katex / "src/fontMetricsData.js").read_text(encoding="utf-8")
            if "export default " not in metrics:
                raise SystemExit("Unexpected KaTeX font metrics")
            adapter = (ROOT / "apple/MathLayout.js").read_text(encoding="utf-8")
            (args.output / "MathLayout.js").write_text(
                metrics.replace("export default ", "const katexMetrics = ", 1) + "\n" + adapter, encoding="utf-8")
            fonts = args.output / "KaTeX"
            fonts.mkdir(exist_ok=True)
            for font in (katex / "dist/fonts").glob("KaTeX_*.ttf"):
                shutil.copyfile(font, fonts / font.name)
            fieldwork(args.output)
            voice_models(args.output)


if __name__ == "__main__":
    main()
