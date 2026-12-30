"""Prepare a pinned TinyASR source tree and models outside the checkout."""
import argparse
import gzip
import hashlib
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
MODELS = {
    "en-ru-uk.tzf": (38_257_705, "78ab8bfdf294829dcc804ec9403283bb9ce4e69483ea59812c49ea5934b7ee69"),
    "silero_vad.onnx": (2_204_103, "f6f4407b41e05e277e7f5cfd9b9ae957b1dfe763c6076a934734c0b448e09b31"),
}


def verify(path, size, sha256):
    attrs = path.lstat()
    if not stat.S_ISREG(attrs.st_mode) or attrs.st_size != size:
        raise SystemExit("Unexpected file or size at " + str(path))
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(256 * 1024), b""):
            digest.update(block)
    if digest.hexdigest() != sha256:
        raise SystemExit("SHA-256 mismatch at " + str(path))


def install(root, relative, size, sha256, write):
    path = root / relative
    directory = root
    for part in path.relative_to(root).parts[:-1]:
        directory /= part
        directory.mkdir(exist_ok=True)
        if not stat.S_ISDIR(directory.lstat().st_mode):
            raise SystemExit("Expected a directory at " + str(directory))
    if path.is_symlink() or path.exists():
        verify(path, size, sha256)
        return
    with tempfile.TemporaryDirectory(dir=path.parent) as temporary:
        partial = Path(temporary) / "part"
        write(partial)
        verify(partial, size, sha256)
        os.link(partial, path)  # Publish only verified bytes. Never replace another file.


def download(path, url, size, offline):
    if offline:
        raise SystemExit("Missing cached input for " + url)
    subprocess.run([
        "curl", "-q", "--proto", "=https", "--tlsv1.2", "-fsS",
        "--connect-timeout", "10", "--max-time", "180", "--retry", "2",
        "--max-filesize", str(size), "-o", path, url,
    ], check=True)


def expand(path, archive, size):
    with gzip.open(archive, "rb") as source, path.open("xb") as out:
        remaining = size + 1
        while remaining > 0:
            block = source.read(min(remaining, 256 * 1024))
            if not block:
                break
            out.write(block)
            remaining -= len(block)


def prepare(root, offline):
    if HERE.parents[3] in (root, *root.parents):
        raise SystemExit("Choose a TinyASR output directory outside Workbench.")
    root.mkdir(parents=True, exist_ok=True)
    if root.stat().st_mode & 0o022:
        raise SystemExit("Choose a private TinyASR directory.")
    lock = (HERE / "source.lock.json").read_bytes()
    if hashlib.sha256(lock).hexdigest() != "ccd3670e9b42eb5cb41bb06f790614f8c59b19b18fdf7bd00a999546d65905cc":
        raise SystemExit("Unexpected source.lock.json")
    source = json.loads(lock)
    origin = "https://raw.githubusercontent.com/dkaraush/tinyasr/" + source["revision"] + "/"
    vendor = root / "vendor"
    for name, pin in source["files"].items():
        install(root, Path("vendor") / name, pin["size"], pin["sha256"],
                lambda part: download(part, origin + name, pin["size"], offline))

    for local in (HERE / "Cargo.lock", HERE / "module.modulemap", *sorted((HERE / "licenses").glob("*.txt"))):
        data = local.read_bytes()
        target = "vendor/Cargo.lock" if local.name == "Cargo.lock" else local.relative_to(HERE)
        install(root, target, len(data), hashlib.sha256(data).hexdigest(), lambda part: shutil.copyfile(local, part))

    # A stray build.rs could run even when all expected crate files pass verification.
    expected = set(source["files"]) | {"Cargo.lock"}
    for path in vendor.rglob("*"):
        kind = path.lstat().st_mode
        if not stat.S_ISDIR(kind) and (not stat.S_ISREG(kind) or path.relative_to(vendor).as_posix() not in expected):
            raise SystemExit("Unexpected path in vendor directory: " + str(path))

    for name, (size, digest) in MODELS.items():
        archive = vendor / "models" / (name + ".gz")
        install(root, Path("models") / name, size, digest, lambda part: expand(part, archive, size))
    print("Verified TinyASR", source["revision"], "at", root)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("root", type=Path)
    parser.add_argument("--offline", action="store_true", help="Use previously downloaded inputs only")
    args = parser.parse_args()
    os.umask(0o077)
    prepare(args.root.resolve(), args.offline)
