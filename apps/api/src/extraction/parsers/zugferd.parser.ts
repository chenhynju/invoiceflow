import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';

/**
 * ZUGFeRD / Factur-X Parser（PDF/A-3 内嵌 CII XML）
 *
 * 检测依据：PDF catalog /Names/EmbeddedFiles 或 /AF 数组
 * 附件名：factur-x.xml / ZUGFeRD-invoice.xml / xrechnung.xml
 *
 * 当前实现：从 PDF 二进制中提取内嵌 XML（简化版，不依赖 pdf-lib 附件 API）。
 * 如果提取失败，退化为标记 "需要 OCR 兜底"。
 */
export class ZugferdParser implements InvoiceParser {
  readonly format = DocumentFormat.ZUGFERD;

  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    // 简化实现：在 PDF 二进制中查找 XML 内容
    // PDF 附件流通常在 /EmbeddedFile 之后，以 <?xml 开头
    const latin1 = file.toString('latin1');
    const xmlStart = latin1.indexOf('<?xml');
    if (xmlStart === -1) {
      throw new Error('ZUGFeRD PDF 中未找到内嵌 XML 附件');
    }

    // 找 XML 结束位置（</rsm:CrossIndustryInvoice> 或文件末尾）
    let xmlEnd = latin1.indexOf('</rsm:CrossIndustryInvoice>', xmlStart);
    if (xmlEnd === -1) {
      xmlEnd = latin1.indexOf('</rsm:Invoice>', xmlStart);
    }
    if (xmlEnd === -1) {
      // 兜底：找 PDF 流结束标记
      xmlEnd = latin1.indexOf('endstream', xmlStart);
    }

    const xmlContent = latin1.slice(xmlStart, xmlEnd > 0 ? xmlEnd + 50 : undefined);
    const xmlBuffer = Buffer.from(xmlContent, 'latin1');

    // 检测内嵌 XML 是 CII 还是 UBL
    const xmlStr = xmlBuffer.toString('utf-8');
    const isUbl = xmlStr.includes('urn:oasis:names:specification:ubl:schema:xsd:Invoice-2');

    // 委托给对应 parser
    const { CiiParser } = await import('./cii.parser');
    const { UblParser } = await import('./ubl.parser');
    const parser = isUbl ? new UblParser() : new CiiParser();
    const result = await parser.parse(xmlBuffer, _filename);

    // 标记来源为 ZUGFeRD（便于前端区分 PDF 视觉层 vs 内嵌 XML）
    result.fields.push({
      field: 'spec_profile',
      value: `zugferd/${isUbl ? 'ubl' : 'cii'}`,
      confidence: 1.0,
    });

    return result;
  }
}
