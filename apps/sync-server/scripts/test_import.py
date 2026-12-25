"""Compile and replay actual migration batches against a fresh schema."""
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
from unittest import TestCase, main
from unittest.mock import patch
import test_rehearse_migration as fixture

spec = importlib.util.spec_from_file_location('prepare', Path(__file__).with_name('prepare-import.py'))
prepare = importlib.util.module_from_spec(spec)
spec.loader.exec_module(prepare)


class ImportTest(TestCase):
    def test_meters_an_existing_database_and_repairs_only_the_opening_balance(self):
        app = Path(__file__).resolve().parent.parent
        db = sqlite3.connect(':memory:')
        for path in sorted((app / 'migrations').glob('000[1-4]*.sql')):
            db.executescript(path.read_text())
        db.executescript("""
            INSERT INTO user VALUES ('u','Example','a@example.test',1,NULL,1,1);
            INSERT INTO sync_records VALUES(1,'u','reader','書','📚',1,1,1,'d',0);
            INSERT INTO sync_records VALUES(2,'u','reader','a','gone',1,1,1,'d',1);
            INSERT INTO file_storage VALUES('u','reader','f','key',123,'image/png',1,2);
        """)
        db.executescript((app / 'migrations/0005_usage.sql').read_text())
        db.executescript((app / 'migrations/0006_account_limits.sql').read_text())
        rows = 'SELECT day,live_rows,record_bytes,tombstones,retained_bytes,rows_written FROM sync_usage_daily ORDER BY day'
        self.assertEqual(db.execute(rows).fetchall(), [('',1,7,1,123,0)])
        # An old worker added one row after migration. A new worker then
        # replaced the first value with a smaller one and recorded the delta.
        db.executescript("""
            INSERT INTO sync_records VALUES(3,'u','reader','b','c',1,1,1,'d',0);
            UPDATE sync_records SET value='x' WHERE server_seq=1;
            INSERT INTO sync_usage_daily(user_id,namespace,day,record_bytes,rows_written)
            VALUES('u','reader','2026-01-02',-3,1);
        """)
        self.assertEqual(db.execute('SELECT count(*) FROM sync_usage_drift').fetchone(), (1,))
        for _ in range(2):
            db.executescript((app / 'scripts/reconcile-usage.sql').read_text())
            self.assertEqual(db.execute('SELECT count(*) FROM sync_usage_drift').fetchone(), (0,))
            self.assertEqual(db.execute(rows).fetchall(), [('',2,9,1,123,0), ('2026-01-02',0,-3,0,0,1)])
        db.close()

    def test_limits_keep_existing_activity_and_count_retained_data(self):
        app = Path(__file__).resolve().parent.parent
        db = sqlite3.connect(':memory:')
        for path in sorted((app / 'migrations').glob('000[1-5]*.sql')):
            db.executescript(path.read_text())
        db.executescript("""
            INSERT INTO user VALUES ('u','Example','a@example.test',1,NULL,1,1);
            INSERT INTO sync_records VALUES(1,'u','reader','書','📚',1,1,1,'d',1);
            INSERT INTO file_storage VALUES('u','spaced','f','key',123,'image/png',1,2);
            INSERT INTO sync_usage_daily(user_id,namespace,day,live_rows,record_bytes,rows_written)
            VALUES('u','reader','2026-01-01',1,8,2);
            INSERT INTO sync_usage_daily(user_id,namespace,day,live_rows,record_bytes,tombstones,rows_written)
            VALUES('u','reader','2026-01-02',-1,-8,1,1);
        """)
        db.executescript((app / 'migrations/0006_account_limits.sql').read_text())
        self.assertEqual(db.execute('SELECT count(*) FROM sync_capacity').fetchone(), (0,))
        db.execute('UPDATE sync_policy SET enabled=1')
        self.assertEqual(db.execute('SELECT stored_rows,d1_bytes,r2_bytes FROM sync_capacity').fetchone(), (2,7,123))
        self.assertEqual(db.execute("SELECT rows_written FROM sync_usage_daily WHERE day<>'' ORDER BY day").fetchall(), [(2,), (1,)])
        self.assertEqual(db.execute('SELECT count(*) FROM sync_usage_drift').fetchone(), (0,))
        db.close()

    def test_runner_refuses_a_source_production_resource_before_commands(self):
        spec = importlib.util.spec_from_file_location('runner', Path(__file__).with_name('run-import.py'))
        runner = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(runner)
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / 'plan.json').write_text('{}')
            (root / 'config.json').write_text(json.dumps({
                'd1_databases': [{'binding': 'DATABASE', 'database_name': 'reader-db', 'database_id': 'source'}],
                'r2_buckets': [{'binding': 'FILES', 'bucket_name': 'new-bucket'}],
                'vars': {'MIGRATION_MODE': 'closed'},
            }))
            with patch('sys.argv', ['run-import', '--plan', str(root / 'plan.json'), '--config', str(root / 'config.json'),
                '--database', 'reader-db', '--bucket', 'new-bucket', '--remote-new-target']), \
                patch.object(runner.subprocess, 'run') as command:
                with self.assertRaisesRegex(SystemExit, 'source production resource'):
                    runner.main()
                command.assert_not_called()

    def test_replays_complete_batches_without_duplicate_rows_or_schema_replacement(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            fixture.MigrationTest().fixture(root / 'backup')
            fixture.migration.convert(root / 'backup', root / 'rehearsal', fixture.ORIGIN)
            prepare.prepare(root / 'rehearsal', root / 'plan')
            plan = json.loads((root / 'plan/import-plan.json').read_text())
            target = sqlite3.connect(':memory:')
            for file in sorted((Path(__file__).resolve().parent.parent / 'migrations').glob('*.sql')):
                target.executescript(file.read_text())
            for repeat in range(2):
                for step in plan['steps']:
                    if step['kind'] == 'sql':
                        sql = (root / 'plan' / step['file']).read_text()
                        self.assertNotIn('DROP ', sql)
                        self.assertNotIn('BEGIN;', sql)
                        target.executescript(sql)
            with sqlite3.connect(root / 'rehearsal/shared.sqlite') as source:
                for table in prepare.TABLES:
                    order = 'user_id,namespace,day' if table == 'sync_usage_daily' else 'rowid'
                    query = f'SELECT * FROM "{table}" ORDER BY {order}'
                    self.assertEqual(target.execute(query).fetchall(), source.execute(query).fetchall())
            self.assertEqual(target.execute('PRAGMA foreign_key_check').fetchall(), [])
            self.assertEqual(len(plan['files']), 2)
            self.assertEqual(target.execute(
                'SELECT live_rows,tombstones,live_files,file_bytes,rows_written FROM sync_usage_daily'
            ).fetchall(), [(1, 1, 1, 13, 0)] * 2)


if __name__ == '__main__':
    main()
