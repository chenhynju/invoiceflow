import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';
import { MockOcrProvider } from '../providers/mock-ocr.provider';

/**
 * GenericOcrParser — OCR 兜底 parser
 *
 * 处理所有非结构化格式：数字 PDF（美/英/加自由格式）、扫描件/照片。
 * 当前委托给 MockOcrProvider；生产环境替换为 AWS Textract。
 */
export class GenericOcrParser implements InvoiceParser {
  readonly format = 'generic_ocr';
  private readonly provider = new MockOcrProvider();

  async parse(file: Buffer, filename: string): Promise<OcrResult> {
    // MockOcrProvider 返回 OCR 置信度（0.5-0.97），触发人工复核路由
    return this.provider.extract(file, this.guessMime(filename), filename);
  }

  private guessMime(filename: string): string {
    const lower = filename.toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (/\.(jpg|jpeg)$/.test(lower)) return 'image/jpeg';
    if (lower.endsWith('.png')) return 'image/png';
    return 'application/octet-stream';
  }
}
