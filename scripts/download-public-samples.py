"""Fetch recorded public examples; validate bytes against the checked-in manifest."""
import hashlib, io, json, pathlib, urllib.request, zipfile
root = pathlib.Path(__file__).resolve().parents[1]
out = root / 'data/public-samples'
out.mkdir(parents=True, exist_ok=True)
cache = {}
for sample in json.loads((root / 'docs/public-samples-manifest.json').read_text()):
    url = sample['url']
    if url not in cache:
        with urllib.request.urlopen(urllib.request.Request(url, headers={'User-Agent': 'Mozilla/5.0'}), timeout=45) as response:
            cache[url] = response.read(20 * 1024 * 1024)
    data = cache[url]
    if 'member' in sample:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            data = archive.read(sample['member'])
    if hashlib.sha256(data).hexdigest() != sample['sha256']:
        raise ValueError('Upstream sample changed: ' + sample['file'])
    (out / sample['file']).write_bytes(data)
    print(sample['file'], len(data))
(out / 'manifest.json').write_text((root / 'docs/public-samples-manifest.json').read_text())
