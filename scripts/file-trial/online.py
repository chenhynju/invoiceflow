"""Authorized live trial: labelled synthetic files only; no deletion or config changes."""
import argparse
import base64
import hashlib
import json
import pathlib
import time
import urllib.error
import urllib.request
import uuid

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / '.test-runs/file-trial-20261027'
OUT = ROOT / 'artifacts/file-trial-20261027'
parser = argparse.ArgumentParser()
parser.add_argument('--live', action='store_true', help='Required opt-in: uploads synthetic test files to current production')
args = parser.parse_args()
if not args.live:
    raise SystemExit('Use --live only for an authorized production synthetic-file trial.')
secrets = json.loads((ROOT / '.test-runs/deployment-secrets.json').read_text(encoding='utf-8'))
authorization = 'Basic ' + base64.b64encode((secrets['ACCESS_USERNAME']+':'+secrets['ACCESS_PASSWORD']).encode()).decode()
BASE = 'https://invoiceflow.purelamp.uk/api/v1'
def request(path, data=None, headers=None):
    req = urllib.request.Request(BASE+path, data=data, headers={'Authorization':authorization, **(headers or {})})
    try:
        with urllib.request.urlopen(req,timeout=35) as response:
            return response.status,response.read()
    except urllib.error.HTTPError as error:
        return error.code,error.read()

cases = [case for case in json.loads((SOURCE/'manifest.json').read_text(encoding='utf-8'))['cases'] if case['online']]
control = SOURCE/'xml-control.xml'
control.write_bytes((ROOT/'apps/eval/golden-set/invoice-ubl-01.xml').read_bytes()+('\n<!-- live control '+str(uuid.uuid4())+' -->').encode())
cases.append({'file':control.name,'category':'xml_positive_control'})
rows=[]
for case in cases:
    path=SOURCE/case['file']; content=path.read_bytes()
    mime='application/pdf' if path.suffix=='.pdf' else 'application/xml' if path.suffix=='.xml' else 'image/jpeg' if path.suffix=='.jpg' else 'image/png'
    boundary='InvoiceFlowTest'+uuid.uuid4().hex
    filename='test-20261027-'+case['file']
    payload=(f'--{boundary}\r\nContent-Disposition: form-data; name="file"; filename="{filename}"\r\nContent-Type: {mime}\r\n\r\n').encode()+content+f'\r\n--{boundary}--\r\n'.encode()
    row={'file':case['file'],'category':case['category'],'filenameSubmitted':filename,'sha256':hashlib.sha256(content).hexdigest(),'authenticity':'not_verified'}
    try:
        status,body=request('/documents/upload',payload,{'Content-Type':'multipart/form-data; boundary='+boundary});row['uploadStatus']=status
        if status==201:
            uploaded=json.loads(body);row['documentId']=uploaded['documentId'];row['duplicate']=uploaded.get('duplicate',False)
            doc={}
            for attempt in range(60):
                read_status,data=request('/documents/'+row['documentId']);row['detailStatus']=read_status
                if read_status!=200:break
                doc=json.loads(data)
                if doc.get('status') not in ['uploaded','processing','extracted']:break
                time.sleep(0.2)
            row['documentStatus']=doc.get('status');row['fieldCount']=len(doc.get('fields',[]));row['fields']=doc.get('fields',[])
            row['rawTextReturned']=any(isinstance(doc.get(key),str) and bool(doc[key].strip()) for key in ['rawText','ocrText','fullText','extractedText'])
            row['extractionErrors']=[log.get('errorMessage') for log in doc.get('processingLogs',[]) if log.get('status')=='failed']
            row['forensicsMetadata']=[]
            for log in doc.get('processingLogs',[]):
                try:
                    metadata=json.loads(log.get('metadata') or '{}')
                    if 'overallRisk' in metadata:row['forensicsMetadata'].append(metadata)
                except (ValueError,TypeError):pass
            original_status,original=request('/documents/'+row['documentId']+'/file')
            row['originalFileStatus']=original_status;row['originalBytesMatch']=original_status==200 and original==content
            (OUT/(case['file']+'.production.json')).write_text(json.dumps(row,ensure_ascii=False,indent=2),encoding='utf-8')
        else:row['uploadMessage']=body.decode(errors='replace')[:300]
    except Exception as error:row['requestError']=type(error).__name__+': '+str(error)[:200]
    rows.append(row);(OUT/'online.json').write_text(json.dumps(rows,ensure_ascii=False,indent=2),encoding='utf-8')
    print(case['file'],row.get('uploadStatus'),row.get('documentStatus'),row.get('fieldCount'), 'stored_bytes_match='+str(row.get('originalBytesMatch')))
print('Live trial finished; test records retained with their IDs. Existing documents were not modified.')
