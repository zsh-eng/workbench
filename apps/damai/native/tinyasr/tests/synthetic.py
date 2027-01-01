"""Run the Mac smoke test on synthetic AAC recordings and silence."""
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

root = Path(sys.argv[1]).resolve()
phrase = "Today I walked along the river and bought a cup of coffee. I want to remember this quiet morning."


def run(*args):
    subprocess.run(args, cwd=work, check=True)


def encode(source, name):
    # Match Journal's 24 kHz mono AAC voice capture.
    run("/usr/bin/afconvert", source, "-f", "m4af", "-d", "aac@24000", "-b", "64000", "-c", "1", name)


with tempfile.TemporaryDirectory(dir=root / "tmp") as work:
    run("/usr/bin/say", "-v", "Samantha", "-o", "speech.aiff", phrase)
    encode("speech.aiff", "test.m4a")
    run("/usr/bin/afconvert", "speech.aiff", "-f", "WAVE", "-d", "LEI16@16000", "-c", "1", "preview.wav")
    with wave.open(str(Path(work) / "preview.wav"), "rb") as src:
        (Path(work) / "test.pcm").write_bytes(src.readframes(src.getnframes()))
    run("/usr/bin/afconvert", "speech.aiff", "-f", "WAVE", "-d", "LEI16@24000", "-c", "1", "chunk.wav")
    with wave.open(str(Path(work) / "silence.wav"), "wb") as silence:
        silence.setparams((1, 2, 16000, 0, "NONE", "NONE"))
        silence.writeframes(bytes(16000 * 2 * 3))
    with wave.open(str(Path(work) / "chunk.wav"), "rb") as src, wave.open(str(Path(work) / "long.wav"), "wb") as dst:
        dst.setparams(src.getparams())
        clip = src.readframes(src.getnframes())
        for _ in range(12):
            dst.writeframes(clip + bytes(24000))
    encode("long.wav", "long.m4a")
    run(root / "tinyasr-test", root / "models")
