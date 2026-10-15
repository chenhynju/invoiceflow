import type { OcrResult } from '../../extraction/ocr-provider.interface';
import type { ClassificationResult } from '@invoiceflow/shared';

/**
 * InvoiceParser — 结构化发票 parser 接口
 *
 * 每个规格一个实现：UBL / CII / ZUGFeRD / FatturaPA / 数电票 / 通用 OCR。
 * 结构化 parser 置信度恒为 1.0，不进入人工复核路由。
 */
export interface InvoiceParser {
  /** 对应 DocumentFormat 值 */
  readonly format: string;
  /** 解析文件 → 统一 OcrResult */
  parse(file: Buffer, filename: string): Promise<OcrResult>;
}

/** Parser 注册表：按分类结果查找对应 parser */
export class ParserRegistry {
  private parsers = new Map<string, InvoiceParser>();

  register(parser: InvoiceParser) {
    this.parsers.set(parser.format, parser);
  }

  resolve(classification: ClassificationResult): InvoiceParser | null {
    return this.parsers.get(classification.format) ?? null;
  }
}
