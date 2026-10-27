import { documentWhere } from '../saas/context';
import type { Prisma } from '../../generated/client';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ValidationService } from '../validation/validation.service';
import { ClassifierService } from '../classifier/classifier.service';
import { ForensicsService } from '../forensics/forensics.service';
import { ParserRegistry } from './parsers/invoice-parser.interface';
import { UblParser } from './parsers/ubl.parser';
import { CiiParser } from './parsers/cii.parser';
import { ZugferdParser } from './parsers/zugferd.parser';
import { FatturaPaParser } from './parsers/fatturapa.parser';
import { CnEInvoiceParser } from './parsers/cn-einvoice.parser';
import { MockOcrProvider } from './providers/mock-ocr.provider';
import { LocalOcrProvider } from './providers/local-ocr.provider';
import type { OcrProvider, OcrResult, ExtractedFieldRaw } from './ocr-provider.interface';

/**
 * 提取服务：分类 → 选 parser → 提取 → 存字段 → 校验
 *
 * 核心改动：引入 DocumentClassifier + ParserRegistry。
 * 结构化规格（UBL/CII/ZUGFeRD/FatturaPA/数电票）→ 结构化 parser（置信度 1.0，source=xml_parse）。
 * 非结构化（数字 PDF/扫描件）→ OCR 路径（Mock/AWS Textract，source=ocr）。
 */
@Injectable()
export class ExtractionService implements OcrProvider {
  private readonly logger = new Logger(ExtractionService.name);
  private readonly registry = new ParserRegistry();
  private readonly ocrProvider: OcrProvider;

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly validation: ValidationService,
    private readonly classifier: ClassifierService,
    private readonly forensics: ForensicsService,
    private readonly config: ConfigService,
  ) {
    // 注册所有结构化 parser
    this.registry.register(new UblParser());
    this.registry.register(new CiiParser());
    this.registry.register(new ZugferdParser());
    this.registry.register(new FatturaPaParser());
    this.registry.register(new CnEInvoiceParser());
    // OCR 兜底：不注册进 registry，作为 fallback
    this.ocrProvider = this.config.get('OCR_PROVIDER') === 'local' ? new LocalOcrProvider() : new MockOcrProvider();
    this.logger.log('Parser registry initialized with UBL, CII, ZUGFeRD, FatturaPA, CN-EInvoice');
  }

  get name() {
    return 'pipeline';
  }

  async validateFile(file: Buffer, mimeType: string, filename: string) {
    if (this.ocrProvider instanceof LocalOcrProvider) await this.ocrProvider.validate(file, mimeType, filename);
  }

  /** 供外部直接调用的提取接口 */
  async extract(file: Buffer, mimeType: string, filename: string): Promise<OcrResult> {
    const classification = this.classifier.classify(file, mimeType, filename);
    this.logger.log(`Classified ${filename} as ${classification.format} (${classification.signal})`);

    // 取证分析（PDF/图像）
    const forensic = this.forensics.analyze(file, mimeType, filename);

    const parser = this.registry.resolve(classification);
    if (parser && classification.certainty >= 0.9) {
      this.logger.log(`Using structured parser: ${parser.format}`);
      const result = await parser.parse(file, filename);
      // 结构化解析的 source 标记为 xml_parse，置信度已设为 1.0
      this.logger.log(`Forensics: risk=${forensic.overallRisk.toFixed(2)}, signals=${forensic.signals.length}`);
      return result;
    }

    this.logger.log(`Fallback to OCR: ${this.ocrProvider.name}`);
    this.requireOcr();
    return this.ocrProvider.extract(file, mimeType, filename);
  }

  /** 入队提取任务（dev：同步执行） */
  async enqueue(documentId: string) {
    if (!await this.prisma.document.findUnique({ where: documentWhere({ id: documentId }) })) throw new NotFoundException('文档不存在');
    this.logger.log(`Enqueue extraction for document ${documentId}`);
    this.process(documentId).catch((err) => {
      this.logger.error(`Extraction failed for ${documentId}: ${err}`);
    });
    return { documentId, message: '提取已入队（同步执行中）' };
  }

  /** 执行完整提取流程 */
  async process(documentId: string) {
    const claimed = await this.prisma.document.updateMany({
      where: documentWhere({ id: documentId, status: { in: ['uploaded', 'error'] } }),
      data: { status: 'processing' },
    });
    if (!claimed.count) return;
    await this.logStage(documentId, 'extract', 'started');

    try {
      const doc = await this.prisma.document.findUnique({ where: documentWhere({ id: documentId }) });
      if (!doc) throw new Error('文档不存在');

      const fileBuffer = await this.storage.get(doc.storageKey);

      // 取证分析 → 记录
      await this.logStage(documentId, 'preprocess', 'started');
      const forensic = this.forensics.analyze(fileBuffer, doc.mimeType, doc.filename);
      await this.logStage(documentId, 'preprocess', 'success', undefined, {
        forensics: forensic.signals,
        overallRisk: forensic.overallRisk,
      });

      // 分类 + 提取
      const classification = this.classifier.classify(fileBuffer, doc.mimeType, doc.filename);
      this.logger.log(`[${documentId}] classified as ${classification.format} (${classification.signal})`);

      await this.logStage(documentId, 'ocr', 'started');
      const parser = this.registry.resolve(classification);
      let result: OcrResult;
      let isStructured = false;

      if (parser && classification.certainty >= 0.9) {
        result = await parser.parse(fileBuffer, doc.filename);
        isStructured = true;
        await this.logStage(documentId, 'ocr', 'success', undefined, {
          format: classification.format,
          parser: parser.format,
          fieldsCount: result.fields.length,
          lineItemsCount: result.lineItems.length,
        });
      } else {
        this.requireOcr();
        result = await this.ocrProvider.extract(fileBuffer, doc.mimeType, doc.filename);
        await this.logStage(documentId, 'ocr', 'success', undefined, {
          provider: this.ocrProvider.name,
          fieldsCount: result.fields.length,
          lineItemsCount: result.lineItems.length,
        });
      }

      const avgConfidence = isStructured ? 1.0 : this.computeOverallConfidence(result.fields, result.lineItems);
      await this.prisma.$transaction(async tx => {
        await this.saveFields(documentId, result.fields, isStructured ? 'xml_parse' : 'ocr', tx);
        await this.saveLineItems(documentId, result.lineItems, tx);
        await tx.document.update({ where: documentWhere({ id: documentId }), data: {
          status: 'extracted', overallConfidence: avgConfidence, pageCount: result.pages.length,
          rawText: result.rawText,
          extractionMetadata: result.textExtraction ? JSON.stringify(result.textExtraction) : null,
        } });
      });
      await this.logStage(documentId, 'extract', 'success', undefined, {
        overallConfidence: avgConfidence,
        isStructured,
      });

      // 自动进入校验
      await this.validation.runChecks(documentId);

      this.logger.log(`Extraction complete: ${documentId} (confidence: ${avgConfidence.toFixed(2)}, structured: ${isStructured})`);
    } catch (err) {
      await this.prisma.document.updateMany({
        where: documentWhere({ id: documentId, status: { in: ['processing', 'extracted'] } }),
        data: { status: 'error' },
      });
      await this.logStage(documentId, 'extract', 'failed', String(err));
      this.logger.error(`Extraction error: ${err instanceof Error ? err.message : err}`);
    }
  }

  // ------------------------------------------------------------------
  // 存储辅助
  // ------------------------------------------------------------------
  private requireOcr() {
    if (this.config.get('OCR_PROVIDER') === 'local') return;
    if (this.config.get('OCR_PROVIDER', 'disabled') !== 'mock' || this.config.get('NODE_ENV') === 'production') {
      throw new Error('OCR 尚未配置。当前支持结构化 XML；PDF/图片需接入真实 OCR。');
    }
  }

  private async saveFields(documentId: string, fields: OcrResult['fields'], source: 'ocr' | 'xml_parse', tx: Prisma.TransactionClient) {
    await tx.extractedField.deleteMany({ where: { documentId } });
    for (const f of fields) {
      await tx.extractedField.create({
        data: {
          documentId,
          fieldName: f.field,
          fieldValue: f.value,
          confidence: f.confidence,
          bboxPage: f.bbox?.page,
          bboxX: f.bbox?.x,
          bboxY: f.bbox?.y,
          bboxW: f.bbox?.width,
          bboxH: f.bbox?.height,
          source,
        },
      });
    }
  }

  private async saveLineItems(documentId: string, lineItems: ExtractedFieldRaw[][], tx: Prisma.TransactionClient) {
    await tx.lineItem.deleteMany({ where: { documentId } });
    for (let i = 0; i < lineItems.length; i++) {
      const row = lineItems[i];
      const fieldMap: Record<string, ExtractedFieldRaw> = {};
      for (const f of row) fieldMap[f.field] = f;

      await tx.lineItem.create({
        data: {
          documentId,
          seq: i + 1,
          description: fieldMap.description?.value,
          quantity: fieldMap.quantity ? parseFloat(fieldMap.quantity.value) : null,
          unitPrice: fieldMap.unit_price ? parseFloat(fieldMap.unit_price.value) : null,
          total: fieldMap.total ? parseFloat(fieldMap.total.value) : null,
          confidence: fieldMap.total?.confidence ?? 0,
        },
      });
    }
  }

  private computeOverallConfidence(fields: OcrResult['fields'], lineItems: ExtractedFieldRaw[][]): number {
    const all = [
      ...fields.map((f) => f.confidence),
      ...lineItems.reduce<number[]>((acc, row) => acc.concat(row.map((f) => f.confidence)), []),
    ];
    if (all.length === 0) return 0;
    return all.reduce((a, b) => a + b, 0) / all.length;
  }

  private async logStage(documentId: string, stage: string, status: string, error?: string, metadata?: any) {
    await this.prisma.processingLog.create({
      data: {
        documentId,
        stage: stage as any,
        status: status as any,
        errorMessage: error,
        metadata: metadata ? JSON.stringify(metadata) : undefined,
      },
    });
  }
}
