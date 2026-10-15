/**
 * OCR Provider 接口（见 DESIGN.md 第 1 节）
 * 可插拔设计：dev 用 MockOcrProvider，prod 用 AwsTextractProvider
 */

export interface BoundingBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ExtractedFieldRaw {
  field: string;
  value: string;
  confidence: number;
  bbox?: BoundingBox;
}

export interface OcrResult {
  fields: ExtractedFieldRaw[];
  lineItems: ExtractedFieldRaw[][];
  rawText: string;
  pages: { pageNumber: number; width: number; height: number }[];
}

export interface OcrProvider {
  readonly name: string;
  extract(file: Buffer, mimeType: string, filename: string): Promise<OcrResult>;
}
