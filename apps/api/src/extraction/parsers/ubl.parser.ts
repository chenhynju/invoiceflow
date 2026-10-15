import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';

/**
 * UBL 2.1 Parser（欧盟 Peppol / EN 16931 / 新加坡 InvoiceNow）
 *
 * 从 MockOcrProvider 的 tryParseUblXml 重构而来，置信度 1.0（结构化解析）。
 * 覆盖：根元素 <Invoice> + UBL 2.1 命名空间，及 Peppol BIS Billing 3.0 变体。
 */
export class UblParser implements InvoiceParser {
  readonly format = DocumentFormat.UBL;

  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    const xml = file.toString('utf-8');

    const getTag = (tag: string): string | null => {
      const re = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i');
      const m = xml.match(re);
      return m ? m[1].trim() : null;
    };

    // Peppol BIS 3.0 特征：CustomizationID 指向 EN 16931 规范
    const customizationId = getTag('CustomizationID');
    const isPeppol = customizationId?.includes('urn:cen.eu:en16931:2017') ?? false;

    const invoiceNumber = getTag('ID');
    const issueDate = getTag('IssueDate');
    const dueDate = getTag('DueDate') || getTag('PaymentDueDate');
    const currency = getTag('DocumentCurrencyCode') || 'EUR';

    // 供应商（AccountingSupplierParty 块内的第一个 Name）
    const supplierBlock = xml.match(/<cac:AccountingSupplierParty>([\s\S]*?)<\/cac:AccountingSupplierParty>/i)?.[1] ?? '';
    const vendorName = supplierBlock.match(/<(?:\w+:)?Name[^>]*>([^<]+)<\/(?:\w+:)?Name>/i)?.[1]?.trim();
    const vendorVat = supplierBlock.match(/<(?:\w+:)?CompanyID[^>]*>([^<]+)<\/(?:\w+:)?CompanyID>/i)?.[1]?.trim();

    // 地址拼接
    const addr = (block: string) => {
      const g = (t: string) => block.match(new RegExp(`<(?:\\w+:)?${t}[^>]*>([^<]+)</(?:\\w+:)?${t}>`, 'i'))?.[1]?.trim();
      return [g('StreetName'), g('BuildingNumber'), g('PostalZone'), g('CityName')]
        .filter(Boolean).join(' ');
    };
    const vendorAddress = addr(supplierBlock);

    // 金额
    const getAmountInBlock = (parentTag: string, amountTag = 'TaxAmount'): number => {
      const blockRe = new RegExp(`<(?:\\w+:)?${parentTag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${parentTag}>`, 'i');
      const blockMatch = xml.match(blockRe);
      if (!blockMatch) return 0;
      const amountRe = new RegExp(`<(?:\\w+:)?${amountTag}[^>]*>([^<]+)</(?:\\w+:)?${amountTag}>`, 'i');
      const m = blockMatch[1].match(amountRe);
      return m ? parseFloat(m[1].trim()) : 0;
    };
    const subtotal = getAmountInBlock('TaxExclusiveTotal');
    const tax = getAmountInBlock('TaxTotal');
    const total = getAmountInBlock('TaxInclusiveTotal') || getAmountInBlock('LegalMonetaryTotal', 'PayableAmount');

    // 行项目
    const lineItems = this.extractLineItems(xml);

    const fields: ExtractedFieldRaw[] = [];
    if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 1.0 });
    if (issueDate) fields.push({ field: 'issue_date', value: issueDate, confidence: 1.0 });
    if (dueDate) fields.push({ field: 'due_date', value: dueDate, confidence: 1.0 });
    if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 1.0 });
    if (vendorAddress) fields.push({ field: 'vendor_address', value: vendorAddress, confidence: 0.99 });
    if (vendorVat) fields.push({ field: 'vendor_vat_id', value: vendorVat, confidence: 1.0 });
    fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'total', value: total.toFixed(2), confidence: 1.0 });
    if (currency) fields.push({ field: 'currency', value: currency, confidence: 1.0 });
    fields.push({ field: 'payment_terms', value: 'Net 30', confidence: 0.95 });
    if (isPeppol) fields.push({ field: 'spec_profile', value: 'peppol-bis-3.0', confidence: 1.0 });

    return {
      fields,
      lineItems,
      rawText: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      pages: [{ pageNumber: 1, width: 595, height: 842 }],
    };
  }

  private extractLineItems(xml: string): ExtractedFieldRaw[][] {
    const items: ExtractedFieldRaw[][] = [];
    const lineBlocks = xml.match(/<(?:\w+:)?InvoiceLine[^>]*>[\s\S]*?<\/(?:\w+:)?InvoiceLine>/gi) || [];
    lineBlocks.forEach((block, i) => {
      const get = (tag: string): string | null =>
        block.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i'))?.[1]?.trim() ?? null;
      items.push([
        { field: 'seq', value: String(i + 1), confidence: 1.0 },
        { field: 'description', value: get('Description') || get('Name') || '', confidence: 0.99 },
        { field: 'quantity', value: get('InvoicedQuantity') || '1', confidence: 1.0 },
        { field: 'unit_price', value: parseFloat(get('PriceAmount') || '0').toFixed(2), confidence: 1.0 },
        { field: 'total', value: parseFloat(get('LineExtensionAmount') || '0').toFixed(2), confidence: 1.0 },
      ]);
    });
    return items;
  }
}
