#!/usr/bin/env python3
"""Run the real C session worker with an offline camera boundary."""
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

WORKER = Path(__file__).resolve().parents[1] / os.getenv('FUJI_BUILD_DIR', 'build/mac-worker') / 'fuji-gallery-fake'


class SessionTests(unittest.TestCase):
    def run_session(self, commands, scenario='normal', existing=False):
        with tempfile.TemporaryDirectory() as root:
            root = Path(root)
            cache, downloads = root / 'cache', root / 'downloads'
            downloads.mkdir()
            if existing:
                (downloads / 'photo-7.JPG').write_bytes(b'existing')
            run = subprocess.run([str(WORKER), str(cache), str(downloads), scenario],
                                 input=commands, text=True, capture_output=True, timeout=5)
            events = [json.loads(line.removeprefix('FUJI_EVENT ')) for line in run.stdout.splitlines()]
            files = {p.name: p.read_bytes() for p in downloads.iterdir()}
            return run.returncode, events, files

    def test_one_session_browse_download_and_quit(self):
        rc, events, files = self.run_session('thumb 1 7\nthumb 2 42\ndownload 3 7\nquit 4 0\n')
        self.assertEqual(rc, 0)
        self.assertEqual(events[0]['handles'], [7, 42])
        self.assertEqual(events[1]['size'], 167936)
        self.assertEqual(events[1]['orientation'], 8)
        self.assertEqual([e['request'] for e in events if e['event'] == 'item'], [1, 2])
        self.assertEqual([e['bytes'] for e in events if e['event'] == 'progress'], [8, 16])
        self.assertEqual(len(files['photo-7.JPG']), 16)
        self.assertFalse(any(p.endswith('.partial') for p in files))

    def test_focus_reuse_cleanup_and_failure(self):
        rc, events, files = self.run_session('thumb 1 7\nfocus 2 7\nquit 3 0\n')
        self.assertEqual(rc, 0)
        self.assertIn('focused', [e['event'] for e in events])
        chunks = [e for e in events if e['event'] == 'progress']
        self.assertEqual(chunks[0]['thumbnail'], next(e['message'] for e in events if e['event'] == 'focused'))
        self.assertNotIn('thumbnail', chunks[1])
        self.assertEqual(files, {})
        rc, _, files = self.run_session('thumb 1 7\nfocus 2 7\ndownload 3 7\nquit 4 0\n', 'reuse')
        self.assertEqual(rc, 0)
        self.assertEqual(len(files['photo-7.JPG']), 16)
        for scenario in ('short', 'oversized', 'changed', 'swapped'):
            rc, events, files = self.run_session('thumb 1 7\nfocus 2 7\n', scenario)
            self.assertNotEqual(rc, 0)
            self.assertNotIn('focused', [e['event'] for e in events])
            self.assertEqual(files, {})

    def test_metadata_check_and_refresh(self):
        rc, events, files = self.run_session('check 1 7\nthumb 2 7\nquit 3 0\n')
        self.assertEqual(rc, 0)
        self.assertEqual(events[1]['thumbnail'], '')
        self.assertEqual(events[2]['thumbnail'], '7.jpg')
        self.assertEqual(files, {})

    def test_empty_store_and_eof(self):
        rc, events, _ = self.run_session('', 'empty')
        self.assertEqual(rc, 0)
        self.assertEqual(events[0]['handles'], [])

    def test_no_stale_unchecked_selection(self):
        for commands, scenario in [('download 1 7\n', 'normal'),
                                   ('thumb 1 7\ndownload 2 7\n', 'changed')]:
            rc, events, files = self.run_session(commands, scenario)
            self.assertNotEqual(rc, 0)
            self.assertTrue(any(e['event'] == 'fatal' for e in events))
            self.assertEqual(files, {})

    def test_incomplete_transfers_never_publish(self):
        for scenario in ('short', 'oversized', 'swapped'):
            rc, events, files = self.run_session('thumb 1 7\ndownload 2 7\n', scenario)
            self.assertNotEqual(rc, 0)
            self.assertFalse(any(e['event'] == 'saved' for e in events))
            self.assertTrue(files)
            self.assertTrue(all(p.endswith('.partial') for p in files))

    def test_existing_original_is_preserved(self):
        rc, _, files = self.run_session('thumb 1 7\ndownload 2 7\nquit 3 0\n', existing=True)
        self.assertEqual(rc, 0)
        self.assertEqual(files['photo-7.JPG'], b'existing')
        self.assertEqual(len(files['1-photo-7.JPG']), 16)

    def test_unknown_handle_and_malformed_commands(self):
        rc, events, _ = self.run_session('thumb 1 8\nquit 2 0\n')
        self.assertEqual(rc, 0)
        self.assertEqual(events[1]['event'], 'error')
        for command in ('thumb\n', 'x' * 150 + '\n', 'thumb 1 7 extra\n',
                        'thumb -1 7\n', 'thumb 4294967297 7\n', 'thumb 1 +7\n',
                        'thumb 1 4294967303\n', 'thumb 1 7\nthumb 1 42\n', 'quit 1 7\n'):
            self.assertNotEqual(self.run_session(command)[0], 0)

    def test_bad_thumbnail_and_metadata_error(self):
        rc, events, _ = self.run_session('thumb 1 7\nquit 2 0\n', 'empty-thumb')
        self.assertEqual(rc, 0)
        self.assertEqual(events[1]['event'], 'error')
        self.assertNotEqual(self.run_session('thumb 1 7\n', 'metadata-error')[0], 0)


if __name__ == '__main__':
    unittest.main()
