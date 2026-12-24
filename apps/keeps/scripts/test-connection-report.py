"""Synthetic timing checks for the offline report."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest


class ReportTests(unittest.TestCase):
    def test_focus_and_local_reuse_are_measured_separately(self):
        with tempfile.TemporaryDirectory() as folder:
            points = [("start", 0, None), ("date_index", 1000, None),
                      ("first_tile", 1200, None), ("focus_start", 2100, None),
                      ("embedded_hit", 2400, None), ("focus_ready", 6100, 12000000),
                      ("detail_hit", 6200, None), ("reuse_start", 7100, None),
                      ("original_ready", 7200, 12000000), ("closed", 8000, None)]
            path = Path(folder) / "run-focus.jsonl"
            path.write_text("".join(json.dumps(dict(
                version=1, mode="reconnect", platform="mac", event=event, ms=ms,
                **({"count": count} if count is not None else {})
            )) + "\n" for event, ms, count in points))
            report = Path(__file__).with_name("connection-report.py")
            out = subprocess.check_output([sys.executable, report, folder, "--detail"], text=True)
            self.assertIn("12.00 MB in 4000 ms · 3.00 MB/s", out)
            self.assertIn("12.00 MB in 100 ms · local copy", out)

    def test_cohorts_and_incomplete_runs(self):
        with tempfile.TemporaryDirectory() as folder:
            def run(i, events, mode="reconnect", platform="mac", partial=False):
                path = Path(folder) / f"run-{i}.jsonl"
                path.write_text("".join(json.dumps(dict(
                    version=1, mode=mode, platform=platform, event=event, ms=ms
                )) + "\n" for ms, event in events) + ('{"event":' if partial else ""))

            for i in range(20):
                run(i, [(0, "start"), (40, "link"), (50, "ready"), (90, "first_preview"),
                        (100 + i, "first_tile"), (300, "closed")])
            run("timeout", [(0, "start"), (1400, "wifi_join"), (1600, "timeout")])
            run("cancel", [(0, "start"), (40, "link"), (70, "cancel"), (80, "closed")])
            run("partial", [(0, "start"), (60, "services")], platform="ios", partial=True)
            run("demo", [(0, "start"), (2, "first_tile"), (60, "closed")], mode="demo")
            report = Path(__file__).with_name("connection-report.py")
            out = subprocess.check_output([sys.executable, report, folder], text=True)
            for term in ["Median 109.5 ms · p95 118 ms", "cancelled", "timeout@wifi_join",
                         "open/partial@services", "mac reconnect · 22 attempts · 20 reached",
                         "mac demo · 1 attempt", "ios reconnect · 1 attempt"]:
                self.assertIn(term, out)


if __name__ == "__main__":
    unittest.main()
