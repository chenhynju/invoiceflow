"""Verify legacy data survives the committed SaaS migration (synthetic rows only)."""
import pathlib
import sqlite3
import uuid
root = pathlib.Path(__file__).resolve().parents[1]
path = root / '.test-runs' / ('migration-' + str(uuid.uuid4()) + '.db')
connection = sqlite3.connect(path)
initial, saas, *additional = sorted((root / 'apps/api/prisma/migrations').glob('*/migration.sql'))
connection.executescript(initial.read_text(encoding='utf-8'))
connection.execute("INSERT INTO Document(id,filename,fileHash,mimeType,fileSize,storageKey,updatedAt) VALUES ('old','old.xml','same-hash','application/xml',12,'private-key','2026-10-01')")
connection.execute("INSERT INTO ExtractedField(id,documentId,fieldName,fieldValue) VALUES ('field','old','vendor_name','Existing vendor')")
connection.commit()
connection.executescript(saas.read_text(encoding='utf-8'))
for migration in additional:
    connection.executescript(migration.read_text(encoding='utf-8'))
assert connection.execute('SELECT organizationId,filename,storageKey FROM Document').fetchone() == ('legacy','old.xml','private-key')
assert connection.execute('SELECT fieldValue FROM ExtractedField').fetchone()[0] == 'Existing vendor'
assert not connection.execute('PRAGMA foreign_key_check').fetchall()
assert connection.execute('SELECT count(*) FROM Membership').fetchone()[0] == 0
connection.execute("INSERT INTO Organization(id,name,updatedAt) VALUES ('other','Other','2026-10-01')")
connection.execute("INSERT INTO Document(id,organizationId,filename,fileHash,mimeType,fileSize,storageKey,updatedAt) VALUES ('new','other','new.xml','same-hash','application/xml',12,'another-private-key','2026-10-01')")
connection.commit()
connection.close()
print('PASS migration: legacy ownership, original fields/storage key, FK integrity, no auto membership, independent same-hash document in another tenant')
