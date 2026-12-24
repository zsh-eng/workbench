#!/usr/bin/env python3
"""Summarize local Frame Link timing traces. No network or camera access."""
import argparse
from collections import defaultdict
import json
from math import ceil
from pathlib import Path
from statistics import median

EVENTS = set("""start scan link services confirm refresh register network_read ap_start ap_ready wifi_join
detail_hit embedded_hit embedded_miss
ap_rejected ap_busy ap_retry ap_reserved tcp_refused tcp_unreachable tcp_denied tcp_timeout tcp_other warm_preview reuse_start focus_start focus_ready original_start original_ready
tcp_connect initialize session_open access_wait gallery_setup object_list ready first_preview
extension_info extension_thumb folder_index date_index object_count
first_tile twelve_previews download saved cancel timeout failed closed""".split())
STOPS = {"closed", "timeout", "failed"}


def read(path):
    events = []
    for line in path.read_bytes().splitlines(keepends=True):
        if not line.endswith(b"\n"):  # truncated final write or live capture
            break
        row = json.loads(line)
        if (row["version"] != 1 or row["event"] not in EVENTS or
                row["platform"] not in ("mac", "ios") or
                row["mode"] not in ("pair", "reconnect", "demo", "fixture") or
                type(row["ms"]) is not int or row["ms"] < 0 or
                ("count" in row and type(row["count"]) is not int)):
            raise ValueError()
        if events and (row["ms"] < events[-1]["ms"] or events[-1]["event"] in STOPS or
                       any(row[k] != events[0][k] for k in ("platform", "mode"))):
            raise ValueError()
        events.append(row)
    if not events or events[0]["event"] != "start":
        raise ValueError()
    return events


def describe(events):
    times = {}
    for e in events:
        times.setdefault(e["event"], e["ms"])
    terminal = events[-1]["event"]
    status = terminal if terminal in STOPS else "open/partial"
    if "cancel" in times and status == "closed":
        status = "cancelled"
    if status in ("failed", "timeout", "open/partial"):
        last = events[-2] if terminal in STOPS and len(events) > 1 else events[-1]
        status += "@" + last["event"]
    if any(e["event"] == "ready" and e.get("count") == 0 for e in events):
        status = "empty/" + status
    stages = []
    for a, b in zip(events, events[1:]):
        if a["event"] in ("first_tile", "download", "cancel", "twelve_previews", "saved"):
            break
        stages.append((b["ms"] - a["ms"], a["event"]))
    slow = max(stages) if stages else None
    return status, times, slow


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("paths", nargs="*", type=Path, help="Trace files or directories")
    parser.add_argument("--demo", action="store_true", help="Read the Mac demo directory by default")
    parser.add_argument("--detail", action="store_true", help="Print every milestone and interval")
    args = parser.parse_args()
    directory = "FujiGalleryPrototype-Demo" if args.demo else "FujiGalleryPrototype"
    default = Path.home() / "Library/Application Support" / directory / "Traces"
    files = set()
    for path in args.paths or [default]:
        if path.is_dir():
            files.update(path.glob("run-*.jsonl"))
        elif path.is_file():
            files.add(path)
    if not files:
        print("No traces yet. Start a connection in Frame Link.")
        return
    groups = defaultdict(list)
    print("Elapsed milliseconds from Connect")
    print("Run       Client    Mode        Ready  Preview     Tile     12th  Outcome                 Longest setup step")
    for path in sorted(files, key=lambda f: f.stat().st_mtime):
        try:
            rows = read(path)
        except (ValueError, TypeError, KeyError, OSError):
            print("Skipping unreadable or incompatible trace.")
            continue
        head = rows[0]
        status, times, slow = describe(rows)
        groups[head["platform"], head["mode"]].append((status, times))
        label = path.stem.removeprefix("run-")[:8]
        elapsed = " ".join(f"{times.get(k, '-'):>8}" for k in ("ready", "first_preview", "first_tile", "twelve_previews"))
        worst = f"{slow[1]} ({slow[0]} ms)" if slow else "-"
        print(f"{label:<9} {head['platform']:<9} {head['mode']:<8}{elapsed}  {status:<23} {worst}")
        if args.detail:
            prior = 0
            transfer = None
            for row in rows:
                t = row["ms"]
                count = f" ({row['count']})" if "count" in row else ""
                print(f"  {t:>7} ms  +{t-prior:>6}  {row['event']}{count}")
                if row["event"] in ("original_start", "reuse_start", "focus_start"):
                    transfer = (row["event"], t)
                elif row["event"] in ("original_ready", "focus_ready") and transfer:
                    elapsed_ms = t - transfer[1]
                    if elapsed_ms > 0 and row.get("count", 0) > 0:
                        mb = row["count"] / 1e6
                        rate = "local copy" if transfer[0] == "reuse_start" else f"{mb * 1000 / elapsed_ms:.2f} MB/s"
                        print(f"     {mb:.2f} MB in {elapsed_ms} ms · {rate}")
                    transfer = None
                prior = t
    for (platform, mode), runs in groups.items():
        tiles = sorted(t["first_tile"] for _, t in runs if "first_tile" in t)
        noun = "attempt" if len(runs) == 1 else "attempts"
        print(f"\n{platform} {mode} · {len(runs)} {noun} · {len(tiles)} reached a decoded tile")
        if tiles:
            print(f"Median {median(tiles):g} ms" + (
                f" · p95 {tiles[ceil(len(tiles)*0.95)-1]} ms" if len(tiles) >= 20 else " · p95 needs 20 samples"))
        if mode in ("fixture", "demo"):
            print("Synthetic timings. Excluded from camera results.")


if __name__ == "__main__":
    main()
