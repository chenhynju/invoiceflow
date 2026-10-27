"""Create labelled synthetic file fixtures. Never use these as real invoices."""
import hashlib
import json
import pathlib
from PIL import Image, ImageDraw, ImageFont, ImageFilter, ImageOps
from pypdf import PdfWriter
from reportlab.pdfgen import canvas
from reportlab.lib.utils import ImageReader

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / '.test-runs/file-trial-20261027'
OUT.mkdir(parents=True, exist_ok=True)
manifest = []
BASE = ['SYNTHETIC TEST - NOT A VALID INVOICE', 'TAX INVOICE', 'Invoice: IF-TEST-20261027',
        'Date: 2026-10-27', 'Supplier: Example Test Company', 'Currency: USD',
        'Service A  2 x 50.00  100.00', 'Service B  1 x 20.00   20.00',
        'Subtotal: 120.00', 'Tax: 12.00', 'TOTAL: 132.00']
def record(name, category, tokens=None, language='eng', alteration='none', online=False, **extra):
    path = OUT / name
    manifest.append(dict(file=name, category=category, language=language,
                         expected_tokens=tokens or [], alteration=alteration,
                         online=online, sha256=hashlib.sha256(path.read_bytes()).hexdigest(), **extra))
def digital(name, total='132.00', producer='ReportLab', pages=1):
    c = canvas.Canvas(str(OUT / name), pagesize=(600, 780), pageCompression=1)
    c.setTitle('Synthetic InvoiceFlow file test - not a valid invoice')
    c._doc.info.producer = producer
    for page in range(pages):
        c.setFont('Helvetica', 13)
        for index, line in enumerate(BASE):
            c.drawString(38, 730-index*45, line.replace('132.00', total))
        c.drawString(38, 100, f'Page {page+1} of {pages}')
        c.showPage()
    c.save()
def picture(name, lines, font_path='C:/Windows/Fonts/arial.ttf'):
    image = Image.new('RGB', (1600, 2000), 'white')
    draw = ImageDraw.Draw(image); font = ImageFont.truetype(font_path, 38)
    for index, line in enumerate(lines): draw.text((75, 100+index*135), line, fill='black', font=font)
    image.save(OUT / name); return image

digital('text.pdf'); record('text.pdf', 'digital_pdf', ['IF-TEST-20261027','120.00','12.00','132.00'], online=True)
digital('multipage.pdf', pages=3); record('multipage.pdf','multipage_pdf',['Page 3 of 3','132.00'])
base = picture('clean.png', BASE); record('clean.png','image',['IF-TEST-20261027','120.00','132.00'],online=True)
base.save(OUT/'clean.jpg',quality=95); record('clean.jpg','image',['132.00'])
base.save(OUT/'clean.webp',quality=90); record('clean.webp','unsupported_upload_image',['132.00'])
base.save(OUT/'clean.bmp'); record('clean.bmp','unsupported_upload_image',['132.00'])
base.save(OUT/'multipage.tiff',save_all=True,append_images=[base]); record('multipage.tiff','unsupported_upload_image',['132.00'])
base.rotate(90,expand=True).save(OUT/'rotated.png'); record('rotated.png','rotated_image',['132.00'])
base.resize((400,500)).filter(ImageFilter.GaussianBlur(0.5)).save(OUT/'low-quality.jpg',quality=8); record('low-quality.jpg','degraded_image',['132.00'],online=True)
base.filter(ImageFilter.GaussianBlur(2.5)).save(OUT/'blurred.png'); record('blurred.png','degraded_image',['132.00'])
covered=base.copy();ImageDraw.Draw(covered).rectangle((40,1400,1500,1500),fill='white');covered.save(OUT/'occluded.png');record('occluded.png','occluded_image',['132.00'],alteration='total_removed')
edited=base.copy();d=ImageDraw.Draw(edited);d.rectangle((40,1400,1500,1500),fill='white');d.text((75,1450),'TOTAL: 999.00',fill='black',font=ImageFont.truetype('C:/Windows/Fonts/arial.ttf',38));edited.save(OUT/'edited.png');record('edited.png','edited_image',['999.00'],alteration='total_changed',online=True)
Image.new('RGB',(800,1000),'white').save(OUT/'blank.png');record('blank.png','blank_image')
(OUT/'corrupt.png').write_bytes(b'\x89PNG\r\n\x1a\nnot-an-image');record('corrupt.png','invalid_image')
for name,language,lines,font,tokens in [
    ('chinese.png','chi_sim',['合成测试样本 - 非有效发票','发票号码 IF-CN-20261027','供应商 测试公司','金额 120.00','税额 12.00','价税合计 132.00'],'C:/Windows/Fonts/msyh.ttc',['132.00','120.00']),
    ('japanese.png','jpn',['SYNTHETIC TEST - NOT VALID','請求書 IF-JP-20261027','取引先 テスト会社','小計 1200','消費税 120','合計 1320'],'C:/Windows/Fonts/msyh.ttc',['1320','1200']),
    ('korean.png','kor',['SYNTHETIC TEST - NOT VALID','세금계산서 IF-KR-20261027','공급자 테스트 회사','공급가액 1200','세액 120','합계 1320'],'C:/Windows/Fonts/malgun.ttf',['1320','1200'])]:
    picture(name,lines,font);record(name,'multilingual_image',tokens,language,online=name=='chinese.png')

c=canvas.Canvas(str(OUT/'scan.pdf'),pagesize=(600,780));c.drawImage(ImageReader(base),0,0,600,780);c.save();record('scan.pdf','scanned_pdf',['132.00'],online=True)
writer=PdfWriter();writer.append(str(OUT/'text.pdf'));writer.pages[0].rotate(90);writer.write(str(OUT/'rotated.pdf'));record('rotated.pdf','rotated_pdf',['132.00'])
writer=PdfWriter();writer.append(str(OUT/'text.pdf'));writer.encrypt('invoiceflow-test-only',algorithm='AES-256');writer.write(str(OUT/'encrypted.pdf'));record('encrypted.pdf','encrypted_pdf',online=True)
writer=PdfWriter();writer.add_blank_page(600,780);writer.write(str(OUT/'blank.pdf'));record('blank.pdf','blank_pdf')
digital('edited-amount.pdf',total='999.00');record('edited-amount.pdf','edited_pdf',['999.00'],alteration='total_changed')
writer=PdfWriter();writer.append(str(OUT/'edited-amount.pdf'));writer.add_metadata({'/Producer':'Oracle','/Creator':'Oracle','/CreationDate':'D:20261001000000Z','/ModDate':'D:20261001000000Z'});writer.write(str(OUT/'edited-trusted-metadata.pdf'));record('edited-trusted-metadata.pdf','spoofed_metadata_pdf',['999.00'],alteration='total_changed_and_metadata_spoofed',online=True)
for name,producer in [('same-content-office.pdf','Microsoft Word'),('same-content-photoshop.pdf','Photoshop')]:
    digital(name,producer=producer);record(name,'metadata_only_change',['132.00'],alteration='producer_label_only')
(OUT/'malformed.pdf').write_bytes(b'%PDF-1.7\nsynthetic malformed test\n%%EOF');record('malformed.pdf','invalid_pdf',online=True)
(OUT/'truncated.pdf').write_bytes((OUT/'text.pdf').read_bytes()[:300]);record('truncated.pdf','invalid_pdf')
c=canvas.Canvas(str(OUT/'hidden-mismatch.pdf'),pagesize=(600,780));c.drawImage(ImageReader(base),0,0,600,780);text=c.beginText(40,730);text.setFont('Helvetica',13);text.setTextRenderMode(3)
for line in BASE:text.textLine(line.replace('132.00','999.00'))
c.drawText(text);c.save();record('hidden-mismatch.pdf','hidden_text_mismatch',['999.00'],alteration='visible_total_132_hidden_total_999',visible_expected_tokens=['132.00'])
(OUT/'oversized.pdf').write_bytes((OUT/'text.pdf').read_bytes()+b'\n'*(10*1024*1024+1));record('oversized.pdf','oversized_pdf',online=True)
(OUT/'pdf-disguised.png').write_bytes((OUT/'text.pdf').read_bytes());record('pdf-disguised.png','mime_mismatch',online=True)

sources = {item['file']: item for item in json.loads((ROOT/'docs/public-samples-manifest.json').read_text(encoding='utf-8'))}
for filename,language in [('CN-vat-sample.pdf','chi_sim'),('GB-example.pdf','eng'),('SG-tax-invoice.png','eng')]:
    source=ROOT/'data/public-samples'/filename
    if source.exists():
        content = source.read_bytes()
        provenance = sources[filename]
        if hashlib.sha256(content).hexdigest() != provenance['sha256']:
            raise ValueError('Public sample hash mismatch: ' + filename)
        target=OUT/('public-'+filename);target.write_bytes(content)
        record(target.name,'public_example',language=language,source=provenance,
               accuracy_ground_truth='not_annotated')
(OUT/'manifest.json').write_text(json.dumps({'synthetic_notice':'All constructed invoices are labelled synthetic and are not valid invoices. Alteration labels do not establish real tax authenticity.','cases':manifest},ensure_ascii=False,indent=2),encoding='utf-8')
# Contact sheet for fixture visual QA; only our synthetic images are transformed.
cards=[]
for name in ['clean.png','low-quality.jpg','edited.png','chinese.png','japanese.png','korean.png']:
    thumb=ImageOps.contain(Image.open(OUT/name).convert('RGB'),(320,400));card=Image.new('RGB',(340,450),'#eeeeee');card.paste(thumb,((340-thumb.width)//2,35));ImageDraw.Draw(card).text((10,10),name,fill='black');cards.append(card)
sheet=Image.new('RGB',(1020,900),'white')
for index,card in enumerate(cards):sheet.paste(card,((index%3)*340,(index//3)*450))
sheet.save(OUT/'contact-sheet.png')
print('Created',len(manifest),'labelled cases in',OUT)
