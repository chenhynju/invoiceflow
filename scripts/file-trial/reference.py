"""Independent local decoder/text-layer reference; this is NOT InvoiceFlow OCR."""
import json
import pathlib
import subprocess
import shutil
import warnings
from pypdf import PdfReader
from PIL import Image

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / '.test-runs/file-trial-20261027'
OUT = ROOT / 'artifacts/file-trial-20261027'
OUT.mkdir(parents=True, exist_ok=True)
(OUT / 'text').mkdir(exist_ok=True)
render_dir = SOURCE / 'rendered'
render_dir.mkdir(exist_ok=True)
Image.MAX_IMAGE_PIXELS = 20_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
results = []
for case in json.loads((SOURCE / 'manifest.json').read_text(encoding='utf-8'))['cases']:
    path = SOURCE / case['file']
    row = {**case, 'textLayer': '', 'ocrInputs': [], 'authenticity': 'not_verified',
           'authenticityReason': 'No issuer/authority verification or trusted signature validation was performed.'}
    if case['category'] == 'oversized_pdf':
        row['decodeStatus'] = 'skipped_resource_limit'
    elif path.suffix == '.pdf':
        try:
            reader = PdfReader(path)
            row['encrypted'] = reader.is_encrypted
            if reader.is_encrypted:
                row['decodeStatus'] = 'needs_password'
            else:
                row['pageCount'] = len(reader.pages)
                count = min(len(reader.pages), 3)
                row['pagesInspected'] = count
                parts = []
                for page in reader.pages[:count]:
                    stream = page.get_contents()
                    if stream and len(stream.get_data()) > 4 * 1024 * 1024:
                        raise ValueError('page content stream exceeds reference limit')
                    parts.append(page.extract_text() or '')
                text = '\n'.join(parts)
                row['textLayer'] = text
                row['decodeStatus'] = 'ok_text_layer' if text.strip() else 'ok_no_text_layer'
                row['metadata'] = {str(k): str(v) for k, v in (reader.metadata or {}).items()}
                prefix = render_dir / path.name
                command = [shutil.which('pdftoppm') or 'pdftoppm', '-f','1','-l',str(count),'-r','120','-png',str(path),str(prefix)]
                completed = subprocess.run(command,capture_output=True,timeout=45)
                if completed.returncode:
                    row['renderError'] = completed.stderr.decode(errors='replace')[:200]
                else:
                    row['ocrInputs'] = [str(p.resolve()) for p in sorted(render_dir.glob(path.name+'-*.png'))]
        except Exception as error:
            row['decodeStatus'] = 'invalid_or_unsupported'
            row['decodeError'] = type(error).__name__ + ': ' + str(error)[:180]
    else:
        try:
            with Image.open(path) as image:
                row['actualImageFormat'] = image.format
                row['pixelDimensions'] = list(image.size)
                row['frameCount'] = getattr(image, 'n_frames', 1)
                for frame in range(min(row['frameCount'],3)):
                    image.seek(frame); image.load()
                    target = render_dir / (path.name+'-frame'+str(frame)+'.png')
                    image.convert('RGB').save(target)
                    row['ocrInputs'].append(str(target.resolve()))
                row['decodeStatus'] = 'ok_image'
        except Exception as error:
            row['decodeStatus'] = 'invalid_or_unsupported'
            row['decodeError'] = type(error).__name__ + ': ' + str(error)[:180]
    if row['textLayer']:
        (OUT/'text'/(case['file']+'.text-layer.txt')).write_text(row['textLayer'],encoding='utf-8')
    row['textLayerTokenHits'] = {token: token in row['textLayer'] for token in case['expected_tokens']}
    results.append(row)
(OUT/'reference.json').write_text(json.dumps(results,ensure_ascii=False,indent=2),encoding='utf-8')
print('Independent decode/text-layer reference:',len(results),'cases')
