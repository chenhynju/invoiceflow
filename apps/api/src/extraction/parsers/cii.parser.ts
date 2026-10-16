import { parseXml } from './safe-xml';
import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';

/**
 * CII Parser（UN/CEFACT Cross-Industry Invoice，D16B）
 *
 * 覆盖：德国 XRechnung（纯 XML）、ZUGFeRD/Factur-X 的 XML 部分、法国 Chorus Pro。
 * 命名空间：urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100
 * 结构：rsm:CrossIndustryInvoice > rsm:SupplyChainTradeTransaction
 */
export class CiiParser implements InvoiceParser {
  readonly format = DocumentFormat.CII;

  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    if (parseXml(file).name !== 'CrossIndustryInvoice') throw new Error('Unsupported XML root');
    const xml = file.toString('utf-8');

    const get = (tag: string, scope?: string): string | null => {
      const src = scope ?? xml;
      const m = src.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i'));
      return m ? m[1].trim() : null;
    };
    const block = (tag: string): string =>
      xml.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i'))?.[1] ?? '';

    // 头部信息
    const invoiceNumber = get('ID', block('ExchangedDocument'));
    const issueDateRaw = get('DateTimeString', block('ExchangedDocument'));
    // CII 日期格式为 102 型：YYYYMMDD → 转 ISO
    const issueDate = issueDateRaw
      ? `${issueDateRaw.slice(0, 4)}-${issueDateRaw.slice(4, 6)}-${issueDateRaw.slice(6, 8)}`
      : null;

    // 供应商（SellerTradeParty）
    const sellerBlock = block('SellerTradeParty');
    const vendorName = get('Name', sellerBlock);
    const vendorVat = get('ID', block('SpecifiedTaxRegistration')) || null;

    // 金额（SpecifiedTradeSettlementHeaderMonetarySummation）
    const sumBlock = block('SpecifiedTradeSettlementHeaderMonetarySummation');
    const subtotal = parseFloat(get('TaxBasisTotalAmount', sumBlock) ?? '0');
    const tax = parseFloat(get('TaxTotalAmount', sumBlock) ?? '0');
    const total = parseFloat(get('GrandTotalAmount', sumBlock) ?? get('DuePayableAmount', sumBlock) ?? '0');
    const currency = get('InvoiceCurrencyCode') || 'EUR';

    // 行项目（IncludedSupplyChainTradeLineItem）
    const lineItems: ExtractedFieldRaw[][] = [];
    const lineBlocks = xml.match(/<(?:\w+:)?IncludedSupplyChainTradeLineItem[^>]*>[\s\S]*?<\/(?:\w+:)?IncludedSupplyChainTradeLineItem>/gi) || [];
    lineBlocks.forEach((lb, i) => {
      const desc = get('Name', lb) || '';
      const qty = get('BilledQuantity', lb) || '1';
      const price = get('ChargeAmount', lb) || '0';
      const lineTotal = get('LineTotalAmount', lb) || '0';
      lineItems.push([
        { field: 'seq', value: String(i + 1), confidence: 1.0 },
        { field: 'description', value: desc, confidence: 0.99 },
        { field: 'quantity', value: qty, confidence: 1.0 },
        { field: 'unit_price', value: parseFloat(price).toFixed(2), confidence: 1.0 },
        { field: 'total', value: parseFloat(lineTotal).toFixed(2), confidence: 1.0 },
      ]);
    });

    const fields: ExtractedFieldRaw[] = [];
    if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 1.0 });
    if (issueDate) fields.push({ field: 'issue_date', value: issueDate, confidence: 1.0 });
    if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 1.0 });
    if (vendorVat) fields.push({ field: 'vendor_vat_id', value: vendorVat, confidence: 1.0 });
    fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'total', value: total.toFixed(2), confidence: 1.0 });
    if (currency) fields.push({ field: 'currency', value: currency, confidence: 1.0 });

    return {
      fields,
      lineItems,
      rawText: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      pages: [{ pageNumber: 1, width: 595, height: 842 }],
    };
  }
}
