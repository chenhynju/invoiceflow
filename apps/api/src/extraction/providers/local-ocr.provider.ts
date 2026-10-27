import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import type { OcrProvider, OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';

/** One bounded native subprocess at a time; no shell or remote OCR service. */
export class LocalOcrProvider implements OcrProvider {
  readonly name = 'tesseract-local';
  private static tail = Promise.resolve();
  private static pending = 0;

  private async run(file: Buffer, mimeType: string, validate: boolean): Promise<any> {
    if (LocalOcrProvider.pending >= 4) throw new ServiceUnavailableException('OCR_BUSY: 识别任务繁忙，请稍后重试');
    LocalOcrProvider.pending++;
    const previous = LocalOcrProvider.tail;
    let release!: () => void;
    LocalOcrProvider.tail = new Promise<void>(done => { release = done; });
    await previous;
    let directory: string | undefined;
    try {
      directory = await mkdtemp(join(tmpdir(), 'invoiceflow-ocr-'));
      const input = join(directory, 'input');
      await writeFile(input, file, { mode: 0o600 });
      const script = resolve(__dirname, '../../../scripts/ocr_worker.py');
      return await new Promise((done, fail) => {
        const child = spawn(process.env.OCR_PYTHON || 'python3', [script, input, mimeType, validate ? 'validate' : 'extract'], {
          detached: process.platform !== 'win32', stdio: ['ignore', 'pipe', 'pipe'],
        });
        let stdout = '', bytes = 0, settled = false;
        child.stdout.setEncoding('utf8');
        const kill = () => {
          try { if (process.platform !== 'win32' && child.pid) process.kill(-child.pid, 'SIGKILL'); else child.kill('SIGKILL'); } catch { /* already stopped */ }
        };
        const reject = (error: Error) => { if (!settled) { settled = true; clearTimeout(timer); kill(); fail(error); } };
        const timer = setTimeout(() => reject(new BadRequestException('OCR_TIMEOUT: 文件处理超时，请减少页数或提高图像质量')), validate ? 30_000 : 150_000);
        child.stdout.on('data', chunk => {
          bytes += chunk.length;
          if (bytes > 4 * 1024 * 1024) return reject(new BadRequestException('TEXT_LIMIT: 提取文字超过限制'));
          stdout += chunk.toString('utf8');
        });
        // Drain diagnostics without exposing document contents or filesystem paths.
        child.stderr.on('data', () => {});
        child.on('error', () => reject(new ServiceUnavailableException('OCR_UNAVAILABLE: 本地识别程序不可用')));
        child.on('close', code => {
          if (settled) return;
          settled = true; clearTimeout(timer);
          try {
            const result = JSON.parse(stdout);
            if (code || result.error) fail(new BadRequestException(result.error || 'OCR_FAILED: 文件识别失败'));
            else done(result);
          } catch { fail(new BadRequestException('OCR_FAILED: 文件无法识别')); }
        });
      });
    } finally {
      if (directory) await rm(directory, { recursive: true, force: true });
      LocalOcrProvider.pending--; release();
    }
  }

  async validate(file: Buffer, mimeType: string, filename: string) {
    const extension = extname(filename).toLowerCase();
    const types: Record<string,string> = { '.pdf':'application/pdf', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.bmp':'image/bmp', '.tif':'image/tiff', '.tiff':'image/tiff' };
    const expected = types[extension];
    if (!expected) return;
    if (mimeType !== expected && !(expected === 'image/jpeg' && mimeType === 'image/jpg') && mimeType !== 'application/octet-stream') {
      throw new BadRequestException('TYPE_MISMATCH: 文件扩展名与声明类型不一致');
    }
    await this.run(file, expected, true);
  }

  async extract(file: Buffer, mimeType: string, filename: string): Promise<OcrResult> {
    const types: Record<string,string> = { '.pdf':'application/pdf', '.png':'image/png', '.jpg':'image/jpeg', '.jpeg':'image/jpeg', '.webp':'image/webp', '.bmp':'image/bmp', '.tif':'image/tiff', '.tiff':'image/tiff' };
    const data = await this.run(file, types[extname(filename).toLowerCase()] || mimeType, false);
    const fields = this.fields(data.rawText);
    return { fields, lineItems: [], rawText: data.rawText, pages: data.pages,
      textExtraction: { engine: data.engine, engineVersion: data.engineVersion, languages: data.languages,
        warnings: [...new Set<string>(['HUMAN_REVIEW_REQUIRED', ...data.warnings])], pages: data.pages,
        authenticity: data.authenticity } };
  }

  private fields(text: string): ExtractedFieldRaw[] {
    const result = new Map<string,string>();
    // Conservative label-based candidates. Never invent a missing amount/currency.
    for (const line of text.split(/\r?\n/)) {
      const compact = line.replace(/\s/g, '');
      const amount = line.match(/(-?\d+(?:,\d{3})*(?:\.\d{1,2})?)\s*$/)?.[1]?.replace(/,/g,'');
      if (amount) {
        if (/^(?:TOTAL|GRANDTOTAL|AMOUNTDUE|价税合计|合計|합계)[:：]?/i.test(compact)) result.set('total',amount);
        else if (/^(?:SUBTOTAL|金额|金額|小計|공급가액)[:：]?/i.test(compact)) result.set('subtotal',amount);
        else if (/^(?:TAX|税额|税額|消費税|세액)[:：]?/i.test(compact)) result.set('tax',amount);
      }
      const number = line.match(/(?:Invoice(?:\s*(?:No\.?|Number))?|发\s*票\s*号\s*码|請求\s*書|계산서)\s*[:：#]?\s+([A-Z0-9][A-Z0-9-]{3,})\s*$/i);
      if (number) result.set('invoice_number',number[1]);
      const date = line.match(/(?:Date|日期)\s*[:：]?\s*(\d{4}-\d{2}-\d{2})/i);
      if (date) result.set('invoice_date',date[1]);
      const currency = line.match(/(?:Currency|币种)\s*[:：]?\s*(USD|EUR|GBP|CNY|JPY|KRW|SGD|AUD|CAD)\b/i);
      if (currency) result.set('currency',currency[1].toUpperCase());
      const vendor = line.match(/^(?:Supplier|供应商|供應商)\s*[:：]?\s+(.{2,100})$/i);
      if (vendor) result.set('vendor_name',vendor[1]);
    }
    return [...result].map(([field,value]) => ({ field, value, confidence:0.65 }));
  }
}
