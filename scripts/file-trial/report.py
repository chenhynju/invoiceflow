"""Check frozen evidence, evaluate requested behavior, and package the trial."""
import argparse
import collections
import csv
import hashlib
import json
import pathlib
import zipfile
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / '.test-runs/file-trial-20261027'
OUT = ROOT / 'artifacts/file-trial-20261027'
parser = argparse.ArgumentParser()
parser.add_argument('--acceptance', action='store_true', help='Exit nonzero when product acceptance fails')
args = parser.parse_args()

def read(path):
    return json.loads(path.read_text(encoding='utf-8'))

manifest = read(SOURCE/'manifest.json')
reference = read(OUT/'reference-ocr.json')
application = read(OUT/'application.json')
online = read(OUT/'online.json')
by_reference = {r['file']: r for r in reference}
by_application = {r['file']: r for r in application}
by_online = {r['file']: r for r in online}
assert len(by_reference) == len(reference) == len(manifest['cases'])
assert len(by_application) == len(application) == len(reference)
seen_inputs = set()
for case in manifest['cases']:
    name = case['file']
    digest = hashlib.sha256((SOURCE/name).read_bytes()).hexdigest()
    assert digest == case['sha256'] == by_reference[name]['sha256'], name
    if name in by_online:
        assert digest == by_online[name]['sha256'], name
    for image in by_reference[name]['ocrInputs']:
        assert image not in seen_inputs, 'OCR inputs must not collide across formats: '+image
        assert pathlib.Path(image).is_file(), image
        seen_inputs.add(image)
    if case['category'] == 'public_example':
        assert case['source']['sha256'] == digest
assert all(r['authenticity'] == 'not_verified' for r in reference+application+online)
assert all(r.get('originalBytesMatch') for r in online if r.get('uploadStatus') == 201)
assert hashlib.sha256((SOURCE/'xml-control.xml').read_bytes()).hexdigest() == by_online['xml-control.xml']['sha256']
hidden = by_reference['hidden-mismatch.pdf']
assert '999.00' in hidden['textLayer'] and '132.00' in hidden['ocrText'] and '999.00' not in hidden['ocrText']

checks = [
    ('production_digital_pdf_text', by_online['text.pdf'].get('rawTextReturned', False)),
    ('production_scan_pdf_text', by_online['scan.pdf'].get('rawTextReturned', False)),
    ('production_png_text', by_online['clean.png'].get('rawTextReturned', False)),
    ('production_reject_malformed_pdf_at_upload', by_online['malformed.pdf']['uploadStatus'] in [400,415,422]),
    ('production_reject_pdf_disguised_as_png', by_online['pdf-disguised.png']['uploadStatus'] in [400,415,422]),
    ('production_reject_oversized_file', by_online['oversized.pdf']['uploadStatus'] == 413),
    ('production_xml_positive_control', by_online['xml-control.xml'].get('fieldCount', 0) > 0),
    ('production_original_bytes_intact', all(r.get('originalBytesMatch') for r in online if r.get('uploadStatus') == 201)),
    ('reference_clean_image_expected_tokens', all(by_reference['clean.png']['ocrTokenHits'].values())),
    ('reference_rotated_image_total', by_reference['rotated.png']['ocrTokenHits'].get('132.00', False)),
    ('reference_low_quality_total', by_reference['low-quality.jpg']['ocrTokenHits'].get('132.00', False)),
    ('reference_blank_image_no_hallucinated_text', by_reference['blank.png']['ocrStatus'] == 'empty'),
    ('reference_blank_pdf_no_hallucinated_text', by_reference['blank.pdf']['ocrStatus'] == 'empty'),
    ('reference_encrypted_pdf_requires_password', by_reference['encrypted.pdf']['decodeStatus'] == 'needs_password'),
]
acceptance = {'evidence_integrity': 'PASS',
              'product_acceptance': 'PASS' if all(v for name,v in checks if name.startswith('production_')) else 'FAIL',
              'reference_acceptance': 'PASS' if all(v for name,v in checks if name.startswith('reference_')) else 'FAIL',
              'checks': [{'name':name,'result':'PASS' if value else 'FAIL'} for name,value in checks],
              'authenticity': 'NOT_VERIFIED: no authority lookup or trusted signature verification tested'}
(OUT/'acceptance.json').write_text(json.dumps(acceptance, ensure_ascii=False, indent=2),encoding='utf-8')

texts = []
for case in manifest['cases']:
    row = by_reference[case['file']]
    texts.append({**case, 'decodeStatus':row['decodeStatus'], 'ocrStatus':row['ocrStatus'],
                  'textLayer':row.get('textLayer',''), 'ocrText':row.get('ocrText',''),
                  'expectedTokenHits':row.get('ocrTokenHits',{}),
                  'authenticity':'not_verified', 'textOrigin':'independent_local_reference_not_production'})
(OUT/'extracted-texts.json').write_text(json.dumps(texts,ensure_ascii=False,indent=2),encoding='utf-8')
(OUT/'extracted-texts.txt').write_text('\n\n'.join(
    f"===== {r['file']} | SHA256 {r['sha256']} =====\n"
    f"Origin: independent local reference; authenticity: NOT VERIFIED\n"
    f"Decode: {r['decodeStatus']}; OCR: {r['ocrStatus']}\n"
    f"--- PDF text layer ---\n{r['textLayer']}\n--- Visual OCR ---\n{r['ocrText']}"
    for r in texts),encoding='utf-8')
with (OUT/'matrix.csv').open('w',encoding='utf-8-sig',newline='') as stream:
    writer=csv.writer(stream)
    writer.writerow(['file','category','decode','reference_ocr','missing_expected_tokens','application','local_metadata_risk','production_upload','production_status','authenticity','sha256'])
    for case in manifest['cases']:
        name=case['file'];r=by_reference[name];a=by_application[name];o=by_online.get(name,{})
        writer.writerow([name,case['category'],r['decodeStatus'],r['ocrStatus'],
                         ';'.join(k for k,v in r.get('ocrTokenHits',{}).items() if not v),a['status'],
                         a['risk']['overallRisk'],o.get('uploadStatus','NOT_RUN'),o.get('documentStatus','NOT_RUN'),
                         'not_verified',case['sha256']])
summary={'generatedAt':datetime.now(timezone.utc).isoformat(),
         'applicationBaseline':read(OUT/'application-context.json'),
         'corpusCases':len(reference),'decodeCounts':dict(collections.Counter(r['decodeStatus'] for r in reference)),
         'referenceOcrCounts':dict(collections.Counter(r['ocrStatus'] for r in reference)),
         'localApplicationCounts':dict(collections.Counter(r['status'] for r in application)),
         'productionAttempts':len(online),'productionDocumentIds':[r['documentId'] for r in online if 'documentId' in r],
         'note':'Current test evidence only. No real invoice authenticity accuracy or product OCR availability is established.'}
(OUT/'summary.json').write_text(json.dumps(summary,ensure_ascii=False,indent=2),encoding='utf-8')
bundle=ROOT/'artifacts/invoice-file-test-package-20261027.zip'
with zipfile.ZipFile(bundle,'w',compression=zipfile.ZIP_DEFLATED) as archive:
    for case in manifest['cases']:
        archive.write(SOURCE/case['file'],'fixtures/'+case['file'])
    archive.write(SOURCE/'manifest.json','fixtures/manifest.json')
    archive.write(SOURCE/'xml-control.xml','fixtures/xml-control.xml')
    for path in OUT.rglob('*'):
        if path.is_file() and path.suffix in ['.json','.txt','.csv']:
            archive.write(path,'results/'+str(path.relative_to(OUT)))
    for path in (ROOT/'scripts/file-trial').glob('*'):
        if path.is_file(): archive.write(path,'scripts/'+path.name)
    for name in ['INVOICE-FILE-TEST-PLAN.md','FILE-TRIAL-2026-10-27.md','file-trial-20261027-results.json']:
        path=ROOT/'docs'/name
        if path.exists(): archive.write(path,'docs/'+name)
print(json.dumps({'evidence':'PASS','acceptance':acceptance['product_acceptance'],
                  'failed_checks':[name for name,value in checks if not value],
                  'corpus':summary['corpusCases'],'ocr':summary['referenceOcrCounts'],
                  'bundle':str(bundle),'bundleBytes':bundle.stat().st_size},ensure_ascii=False))
if args.acceptance and acceptance['product_acceptance'] != 'PASS':
    raise SystemExit(1)
