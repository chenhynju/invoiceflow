"""Backup/compare SQLite data across additive/ownership migrations; no row data printed."""
import argparse
import hashlib
import json
import pathlib
import sqlite3

parser=argparse.ArgumentParser()
parser.add_argument('mode',choices=['snapshot','verify'])
parser.add_argument('database',type=pathlib.Path)
parser.add_argument('manifest',type=pathlib.Path)
parser.add_argument('--backup',type=pathlib.Path)
args=parser.parse_args()
db=sqlite3.connect(f'file:{args.database}?mode=ro',uri=True)
def digest(table,columns):
    # Table/column names come from SQLite schema, never request input.
    quote=lambda name:'"'+name.replace('"','""')+'"'
    values=[json.dumps(row,ensure_ascii=False,default=str) for row in db.execute(
        'SELECT '+','.join(map(quote,columns))+' FROM '+quote(table))]
    return {'count':len(values),'sha256':hashlib.sha256('\n'.join(sorted(values)).encode()).hexdigest()}
if args.mode=='snapshot':
    if args.backup:
        if args.backup.exists():raise SystemExit('Refusing to overwrite an existing backup')
        with sqlite3.connect(args.backup) as destination:db.backup(destination)
    tables={}
    for (table,) in db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_prisma%'"):
        columns=[row[1] for row in db.execute('PRAGMA table_info("'+table.replace('"','""')+'")')]
        tables[table]={'columns':columns,**digest(table,columns)}
    args.manifest.write_text(json.dumps(tables,indent=2),encoding='utf-8')
    print('Snapshot created:',{table:value['count'] for table,value in tables.items()})
else:
    expected=json.loads(args.manifest.read_text(encoding='utf-8'))
    for table,value in expected.items():
        assert digest(table,value['columns'])=={key:value[key] for key in ['count','sha256']},table+' data changed'
    assert not db.execute('PRAGMA foreign_key_check').fetchall(),'Foreign key violation'
    assert db.execute('PRAGMA integrity_check').fetchone()[0]=='ok','Database integrity failure'
    print('PASS: all pre-migration rows/columns preserved; foreign keys and database integrity valid')
db.close()
