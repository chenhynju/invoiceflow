"""Bounded local invoice decoding/OCR. stdout is a JSON protocol, never logs."""
import csv
import io
import json
import os
import pathlib
import re
import subprocess
import sys
import warnings
from PIL import Image, ImageOps

if os.name == 'posix':
    import resource
    resource.setrlimit(resource.RLIMIT_AS, (768*1024*1024, 768*1024*1024))
    resource.setrlimit(resource.RLIMIT_FSIZE, (24*1024*1024, 24*1024*1024))
    resource.setrlimit(resource.RLIMIT_CPU, (100, 100))
Image.MAX_IMAGE_PIXELS = 20_000_000
warnings.simplefilter('error', Image.DecompressionBombWarning)
MAX_PAGES = 10
MAX_TEXT = 500_000

class Failure(Exception):
    pass

def command(args, timeout=25, optional=False):
    result = subprocess.run(args, capture_output=True, timeout=timeout, env={**os.environ, 'OMP_THREAD_LIMIT':'1', 'LC_ALL':'C.UTF-8'})
    if len(result.stdout) > 4*1024*1024:
        raise Failure('OUTPUT_LIMIT: 提取结果超过限制')
    if result.returncode and not optional:
        if b'password' in result.stderr.lower():
            raise Failure('PDF_PASSWORD_REQUIRED: 加密 PDF 需要解密后上传')
        raise Failure('INVALID_FILE: 文件不能解码或内容损坏')
    return result.stdout.decode('utf-8', 'replace')

def ocr(image, prefix):
    warnings_out = []
    if min(image.size) < 650:
        warnings_out.append('LOW_RESOLUTION')
    oriented = prefix.with_suffix('.png')
    image.save(oriented)
    orientation = command(['tesseract',str(oriented),'stdout','-l','osd','--psm','0'],timeout=12,optional=True)
    rotation = re.search(r'Rotate:\s*(\d+)',orientation)
    degrees = int(rotation.group(1)) if rotation else 0
    if degrees:
        image = image.rotate(-degrees, expand=True)
        image.save(oriented)
    languages = os.environ.get('OCR_LANGUAGES','eng+chi_sim+jpn+kor')
    # The setting is operator controlled; no request can select files or CLI flags.
    if not re.fullmatch(r'[a-z_]+(?:\+[a-z_]+)*',languages):
        raise Failure('OCR_CONFIGURATION: OCR 语言配置无效')
    command(['tesseract',str(oriented),str(prefix),'-l',languages,'--psm','3','txt','tsv'],timeout=35)
    text = prefix.with_suffix('.txt').read_text(encoding='utf-8')
    confidences=[]
    for row in csv.DictReader(io.StringIO(prefix.with_suffix('.tsv').read_text(encoding='utf-8')),delimiter='\t',quoting=csv.QUOTE_NONE):
        if row.get('text','').strip() and float(row.get('conf','-1')) >= 0:
            confidences.append(float(row['conf']))
    confidence = sum(confidences)/len(confidences)/100 if confidences else 0
    if confidence < 0.8 and text.strip(): warnings_out.append('LOW_OCR_CONFIDENCE')
    return text, confidence, degrees, warnings_out, image.size

def extract(path, mime, validate_only):
    if path.stat().st_size > 10*1024*1024:
        raise Failure('FILE_TOO_LARGE: 文件超过 10 MiB')
    expected={'image/png':'PNG','image/jpeg':'JPEG','image/webp':'WEBP','image/bmp':'BMP','image/tiff':'TIFF'}
    images=[];layers=[]
    if mime == 'application/pdf':
        if not path.read_bytes()[:1024].lstrip().startswith(b'%PDF-'):
            raise Failure('TYPE_MISMATCH: 声明的 PDF 与实际内容不一致')
        info=command(['pdfinfo',str(path)])
        if re.search(r'^Encrypted:\s+yes',info,re.M):
            raise Failure('PDF_PASSWORD_REQUIRED: 加密 PDF 需要解密后上传')
        match=re.search(r'^Pages:\s+(\d+)',info,re.M)
        if not match: raise Failure('INVALID_PDF: 无法读取 PDF 页数')
        count=int(match.group(1))
        if count < 1 or count > MAX_PAGES: raise Failure('PAGE_LIMIT: 每个文件最多 10 页')
        if validate_only:
            command(['pdftoppm','-f','1','-l','1','-singlefile','-scale-to','100','-png',str(path),str(path.parent/'probe')])
            with Image.open(path.parent/'probe.png') as check: check.load()
            return {'valid':True,'pageCount':count}
        for number in range(1,count+1):
            layer=command(['pdftotext','-f',str(number),'-l',str(number),'-layout',str(path),'-'])
            prefix=path.parent/f'pdf-{number}'
            command(['pdftoppm','-f',str(number),'-l',str(number),'-singlefile','-scale-to','2400','-png',str(path),str(prefix)])
            images.append(prefix.with_suffix('.png'));layers.append(layer)
    elif mime in expected:
        with Image.open(path) as original:
            if original.format != expected[mime]: raise Failure('TYPE_MISMATCH: 声明的图片类型与实际内容不一致')
            count=getattr(original,'n_frames',1)
            if count > MAX_PAGES: raise Failure('PAGE_LIMIT: 每个文件最多 10 帧')
            for frame in range(count):
                original.seek(frame);original.load()
                if original.width*original.height > 20_000_000: raise Failure('PIXEL_LIMIT: 图片超过 2000 万像素')
                if not validate_only:
                    image=ImageOps.exif_transpose(original).convert('RGB')
                    target=path.parent/f'image-{frame+1}.png';image.save(target);images.append(target);layers.append('')
        if validate_only: return {'valid':True,'pageCount':count}
    else:
        raise Failure('UNSUPPORTED_FILE: 不支持此 OCR 文件格式')
    pages=[];all_warnings=[]
    for index,image_path in enumerate(images):
        with Image.open(image_path) as source:
            text,confidence,rotation,page_warnings,size=ocr(source.convert('RGB'),path.parent/f'ocr-{index+1}')
        layer=layers[index].strip()
        amounts=lambda value:set(re.findall(r'(?<![\d.])\d+\.\d{2}(?!\d)',value.replace(',','')))
        if layer and text.strip() and amounts(layer) != amounts(text): page_warnings.append('TEXT_VISUAL_CONFLICT')
        if layer and not text.strip(): page_warnings.append('VISUAL_TEXT_UNCONFIRMED')
        # Visible OCR is primary; retain the independent text layer for review.
        if not text.strip(): page_warnings.append('EMPTY_TEXT')
        if len(text)+len(layer) > MAX_TEXT: raise Failure('TEXT_LIMIT: 单页文字超过限制')
        pages.append({'pageNumber':index+1,'width':size[0],'height':size[1],'textLayer':layer,
                      'ocrText':text,'rotation':rotation,'confidence':confidence,'warnings':page_warnings})
        all_warnings.extend(page_warnings)
    raw='\n\n'.join(page['ocrText'] for page in pages)
    if len(raw) > MAX_TEXT: raise Failure('TEXT_LIMIT: 全文超过限制')
    return {'rawText':raw,'pages':pages,'warnings':sorted(set(all_warnings)),
            'engine':'tesseract-local','engineVersion':command(['tesseract','--version']).splitlines()[0],
            'languages':os.environ.get('OCR_LANGUAGES','eng+chi_sim+jpn+kor'),
            'authenticity':{'status':'not_verified','reason':'未执行税务机关查验或可信签名验证'}}

try:
    result=extract(pathlib.Path(sys.argv[1]),sys.argv[2],len(sys.argv)>3 and sys.argv[3]=='validate')
    print(json.dumps(result,ensure_ascii=False))
except Exception as error:
    message=str(error) if isinstance(error,Failure) else ('PROCESS_TIMEOUT: 识别超时' if isinstance(error,subprocess.TimeoutExpired) else 'INVALID_FILE: 文件无法安全解码')
    print(json.dumps({'error':message},ensure_ascii=False));sys.exit(2)
