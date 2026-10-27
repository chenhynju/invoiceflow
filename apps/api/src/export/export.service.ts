import { documentWhere } from '../saas/context';
import { Injectable, NotFoundException, BadRequestException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ExportService {
  constructor(private readonly prisma: PrismaService) {}

  // 单文档导出
  async exportDocument(id: string, format: string) {
    const doc = await this.prisma.document.findUnique({
      where: documentWhere({ id }),
      include: {
        fields: true,
        lineItems: { orderBy: { seq: 'asc' } },
        validationResults: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!doc) throw new NotFoundException('文档不存在');
    if (!['json', 'csv'].includes(format)) throw new BadRequestException('仅支持 JSON / CSV');

    switch (format) {
      case 'json':
        return this.toJson(doc);
      case 'csv':
        return this.toCsv(doc);
      case 'xlsx':
        // TODO: 用 exceljs 生成 xlsx
        return this.toJson(doc);
      default:
        return this.toJson(doc);
    }
  }

  // 批量导出
  async exportBatch(format: string, status?: string) {
    if (!['json', 'csv'].includes(format)) throw new BadRequestException('仅支持 JSON / CSV');
    const docs = await this.prisma.document.findMany({
      where: documentWhere(status ? { status: status as any } : {}),
      include: { fields: true },
    });

    if (format === 'json') {
      return JSON.stringify(docs, null, 2);
    }
    // CSV 批量
    return this.toBatchCsv(docs);
  }

  private toJson(doc: any): string {
    const fieldMap: Record<string, any> = {};
    for (const f of doc.fields) {
      fieldMap[f.fieldName] = {
        value: f.fieldValue,
        confidence: f.confidence,
        source: f.source,
      };
    }
    return JSON.stringify(
      {
        id: doc.id,
        filename: doc.filename,
        status: doc.status,
        confidence: doc.overallConfidence,
        rawText: doc.rawText ?? null,
        textExtraction: doc.extractionMetadata ? JSON.parse(doc.extractionMetadata) : null,
        authenticity: { status: 'not_verified', reason: '未执行税务机关查验或可信签名验证' },
        fields: fieldMap,
        lineItems: doc.lineItems,
        validation: doc.validationResults.map((v: any) => ({
          check: v.checkName,
          passed: v.passed,
          severity: v.severity,
          message: v.message,
        })),
      },
      null,
      2,
    );
  }

  private cell(value: unknown): string {
    let text = String(value ?? '');
    if (/^[\s]*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replace(/"/g, '""') + '"';
  }
  private toCsv(doc: any): string {
    const rows = ['field_name,field_value,confidence,source'];
    for (const f of doc.fields) {
      rows.push(
        [f.fieldName, f.fieldValue, f.confidence, f.source].map(v => this.cell(v)).join(','),
      );
    }
    rows.push('');
    rows.push('seq,description,quantity,unit_price,total,confidence');
    for (const li of doc.lineItems) {
      rows.push(
        [li.seq, li.description, li.quantity, li.unitPrice, li.total, li.confidence].map(v => this.cell(v)).join(','),
      );
    }
    return rows.join('\n');
  }

  private toBatchCsv(docs: any[]): string {
    const rows = ['document_id,filename,status,vendor_name,total,confidence'];
    for (const doc of docs) {
      const vendor = doc.fields.find((f: any) => f.fieldName === 'vendor_name');
      const total = doc.fields.find((f: any) => f.fieldName === 'total');
      rows.push(
        [doc.id, doc.filename, doc.status, vendor?.fieldValue, total?.fieldValue, doc.overallConfidence].map(v => this.cell(v)).join(','),
      );
    }
    return rows.join('\n');
  }
}
