import os
import shutil
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import prepare


class Packaging(unittest.TestCase):
    def test_only_exact_origins(self):
        for platform in ("macos", "ios", "android"):
            for invalid in [
                "https://foo:secret@example.net", "https://example.net?key=x",
                "https://example.net/path", "https://example.net/#fragment",
                "https://example.net/\n", "https://example.net; script-src *",
                "https://*", "https://*.example.net", "https://example.net:0",
                "https://example.net:99999", "https://example.net:44\\3",
                "https://appassets.androidplatform.net", "ws://example.net",
                "http://192.168.0.5:8123", "http://127.0.0.1:48637",
            ]:
                with self.subTest(platform=platform, origin=invalid):
                    with self.assertRaises(ValueError):
                        prepare.hub_origin(invalid, platform)
            self.assertEqual(prepare.hub_origin("", platform), "")
            self.assertEqual(prepare.hub_origin("https://Example.NET:443/", platform), "https://example.net")
            self.assertEqual(prepare.hub_origin("https://example.net:8123", platform), "https://example.net:8123")

    def test_http_is_mac_loopback_only(self):
        for host in ["127.0.0.1", "localhost", "[::1]"]:
            origin = "http://" + host + ":4000"
            self.assertEqual(prepare.hub_origin(origin, "macos"), origin)
            for platform in ("ios", "android"):
                with self.assertRaises(ValueError):
                    prepare.hub_origin(origin, platform)

    def test_offline_rebuild_removes_old_origin_and_stale_files(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "dist"
            output = root / "Web"
            (source / "assets").mkdir(parents=True)
            entry = "assets/index-12345678.js"
            html = f'<head><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><script type="module" src="/{entry}"></script></head>'
            (source / "index.html").write_text(html)
            (source / entry).write_text("current")
            for name in ["sw.js", "workbox-12345678.js", "manifest.webmanifest", "icon-maskable.png",
                         "assets/workbox-window.prod.es5-12345678.js", "icon.svg",
                         "assets/loro_wasm_bg-12345678.wasm", "eb-garamond-LICENSE.txt",
                         "inter-LICENSE.txt", "material-symbols-LICENSE.txt"]:
                (source / name).touch()
            pdf = prepare.APP / "node_modules/pdfjs-dist"
            for folder in ["cmaps", "iccs", "standard_fonts", "wasm"]:
                shutil.copytree(pdf / folder, source / "pdfjs" / folder)
            shutil.copyfile(pdf / "LICENSE", source / "pdfjs/LICENSE")
            prepare.web("ios", source, output, "https://example.net")
            contents = (output / "index.html").read_text()
            self.assertLess(contents.index("damai-native.js"), contents.index(entry))
            self.assertIn("https://example.net", contents)
            self.assertIn("initial-scale=1, maximum-scale=1,", contents)
            self.assertEqual((source / "index.html").read_text(), html)
            self.assertFalse((output / "sw.js").exists())
            self.assertFalse((output / "workbox-12345678.js").exists())
            self.assertFalse((output / "assets/workbox-window.prod.es5-12345678.js").exists())
            self.assertEqual((output / "pdfjs/LICENSE").read_bytes(), (pdf / "LICENSE").read_bytes())
            (output / "unused.js").touch()
            prepare.web("ios", source, output, "")
            self.assertEqual((output / "damai-hub.txt").read_text(), "")
            self.assertNotIn("example.net", (output / "index.html").read_text())
            self.assertFalse((output / "unused.js").exists())
            prepare.web("android", source, output, "")
            self.assertNotIn("maximum-scale=", (output / "index.html").read_text())
            # Rejected inputs must leave the prior staged build untouched.
            (source / entry).write_text("replacement")
            private = root / "private.md"
            private.write_text("private")
            for name, create, error in [
                ("scratch.pdf", lambda path: path.touch(), "Unexpected web build artifact"),
                ("extra", lambda path: path.mkdir(), "Unexpected web build entry"),
                ("assets/image-12345678.svg", lambda path: path.symlink_to(private), "Unexpected web build entry"),
                ("assets/copy-12345678.js", lambda path: os.link(private, path), "Unexpected hard link"),
                ("pdfjs/LICENSE", lambda path: path.write_text("changed"), "Changed PDF resource"),
            ]:
                with self.subTest(name=name):
                    item = source / name
                    create(item)
                    with self.assertRaisesRegex(SystemExit, error):
                        prepare.web("ios", source, output, "")
                    self.assertEqual((output / entry).read_text(), "current")
                    if item.is_dir():
                        item.rmdir()
                    else:
                        item.unlink()


if __name__ == "__main__":
    unittest.main()
