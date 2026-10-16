"""Apply committed SQLite migration SQL to a NEW disposable test database only."""
import argparse
import pathlib
import sqlite3

root = pathlib.Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('path')
args = parser.parse_args()
target = (root / args.path).resolve()
test_root = (root / '.test-runs').resolve()
if not target.is_relative_to(test_root) or target.exists():
    raise SystemExit('Use a new database inside .test-runs; existing databases are never overwritten.')
target.parent.mkdir(parents=True, exist_ok=True)
connection = sqlite3.connect(target)
for migration in sorted((root / 'apps/api/prisma/migrations').glob('*/migration.sql')):
    connection.executescript(migration.read_text(encoding='utf-8'))
assert not connection.execute('PRAGMA foreign_key_check').fetchall()
connection.close()
print('Created disposable test database:', target)
