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
    const currency = getTag('DocumentCurrencyCode');

    // 供应商（AccountingSupplierParty 块内的第一个 Name）
    const supplierBlock = xml.match(/<cac:AccountingSupplierParty>([\s\S]*?)<\/cac:AccountingSupplierParty>/i)?.[1] ?? '';
    const vendorName = supplierBlock.match(/<(?:\w+:)?RegistrationName\b[^>]*>([^<]+)<\/(?:\w+:)?RegistrationName>/i)?.[1]?.trim() || supplierBlock.match(/<(?:\w+:)?Name\b[^>]*>([^<]+)<\/(?:\w+:)?Name>/i)?.[1]?.trim();
    const vendorVat = supplierBlock.match(/<(?:\w+:)?CompanyID[^>]*>([^<]+)<\/(?:\w+:)?CompanyID>/i)?.[1]?.trim();

    // 地址拼接
    const addr = (block: string) => {
      const g = (t: string) => block.match(new RegExp(`<(?:\\w+:)?${t}[^>]*>([^<]+)</(?:\\w+:)?${t}>`, 'i'))?.[1]?.trim();
      return [g('StreetName'), g('BuildingNumber'), g('PostalZone'), g('CityName')]
        .filter(Boolean).join(' ');
    };
    const vendorAddress = addr(supplierBlock);

    // 金额
    const getAmountInBlock = (parentTag: string, amountTag = 'TaxAmount'): number | null => {
      const blockRe = new RegExp(`<(?:\\w+:)?${parentTag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${parentTag}>`, 'i');
      const blockMatch = xml.match(blockRe);
      if (!blockMatch) return null;
      const amountRe = new RegExp(`<(?:\\w+:)?${amountTag}[^>]*>([^<]+)</(?:\\w+:)?${amountTag}>`, 'i');
      const m = blockMatch[1].match(amountRe);
      if (!m) return null;
      const value = m[1].trim();
      if (!/^-?\d+(?:\.\d+)?$/.test(value) || !Number.isFinite(Number(value))) throw new Error('Invalid XML amount');
      return Number(value);
    };
    const lineTotal = getAmountInBlock('LegalMonetaryTotal', 'LineExtensionAmount');
    const subtotal = getAmountInBlock('LegalMonetaryTotal', 'TaxExclusiveAmount');
    const tax = getAmountInBlock('TaxTotal');
    const total = getAmountInBlock('LegalMonetaryTotal', 'TaxInclusiveAmount');

    // 行项目
    const lineItems = this.extractLineItems(xml);

    const fields: ExtractedFieldRaw[] = [];
    if (lineTotal !== null) fields.push({ field: 'line_extension_amount', value: lineTotal.toFixed(2), confidence: 1.0 });
    if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 1.0 });
    if (issueDate) fields.push({ field: 'issue_date', value: issueDate, confidence: 1.0 });
    if (dueDate) fields.push({ field: 'due_date', value: dueDate, confidence: 1.0 });
    if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 1.0 });
    if (vendorAddress) fields.push({ field: 'vendor_address', value: vendorAddress, confidence: 0.99 });
    if (vendorVat) fields.push({ field: 'vendor_vat_id', value: vendorVat, confidence: 1.0 });
    if (subtotal !== null) fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 1.0 });
    if (tax !== null) fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 1.0 });
    if (total !== null) fields.push({ field: 'total', value: total.toFixed(2), confidence: 1.0 });
    if (currency) fields.push({ field: 'currency', value: currency, confidence: 1.0 });
    const termsBlock = xml.match(/<(?:\w+:)?PaymentTerms\b[^>]*>([\s\S]*?)<\/(?:\w+:)?PaymentTerms>/i)?.[1];
    const terms = termsBlock?.match(/<(?:\w+:)?Note\b[^>]*>([^<]+)<\/(?:\w+:)?Note>/i)?.[1]?.trim();
    if (terms) fields.push({ field: 'payment_terms', value: terms, confidence: 1.0 });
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
