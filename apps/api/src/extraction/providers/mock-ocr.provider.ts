import { Injectable, Logger } from '@nestjs/common';
import type { OcrProvider, OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';

/**
 * Mock OCR Provider（dev 环境）
 *
 * 根据文件名 hash 生成确定性的发票字段，让整条 pipeline 端到端可跑。
 * 不依赖任何外部 API，方便本地开发和 CI。
 *
 * 支持的文件名关键词：
 * - "ubl" 或 .xml → 模拟 UBL XML 解析（高置信度）
 * - "scan" 或 .jpg/.png → 模拟低质量扫描（低置信度）
 * - 其他 → 模拟数字 PDF OCR（中等置信度）
 */
@Injectable()
export class MockOcrProvider implements OcrProvider {
  private readonly logger = new Logger(MockOcrProvider.name);
  readonly name = 'mock';

  async extract(file: Buffer, mimeType: string, filename: string): Promise<OcrResult> {
    this.logger.log(`Mock OCR extract: ${filename} (${mimeType}, ${file.length} bytes)`);

    const lower = filename.toLowerCase();
    const isXml = lower.endsWith('.xml') || lower.includes('ubl') || mimeType.includes('xml');

    // XML 文件：直接解析实际字段，而非 mock
    if (isXml) {
      const parsed = this.tryParseUblXml(file.toString('utf-8'));
      if (parsed) return parsed;
    }

    const isScan = lower.includes('scan') || /\.(jpg|jpeg|png)$/.test(lower);

    // 基于文件内容 hash 生成确定性 seed
    const crypto = require('crypto');
    const hash = crypto.createHash('sha256').update(file).digest('hex');
    const seed = parseInt(hash.slice(0, 8), 16);

    if (isXml) {
      return this.mockUblResult(seed);
    }
    if (isScan) {
      return this.mockScanResult(seed);
    }
    return this.mockPdfResult(seed);
  }

  /**
   * 解析 UBL 2.1 XML 发票
   * 提取实际字段值，置信度设为 0.99（XML 解析是确定性的）
   */
  private tryParseUblXml(xml: string): OcrResult | null {
    try {
      // 简单 XML 标签提取，不依赖外部 XML 解析库
      const getTag = (tag: string): string | null => {
        // UBL 使用带命名空间的标签，如 <cbc:InvoiceNumber>
        const re = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i');
        const m = xml.match(re);
        return m ? m[1].trim() : null;
      };

      const invoiceNumber = getTag('ID') || getTag('InvoiceNumber');
      if (!invoiceNumber) return null; // 不是有效的 UBL XML

      const issueDate = getTag('IssueDate');
      const dueDate = getTag('DueDate') || getTag('PaymentDueDate');
      const currency = getTag('DocumentCurrencyCode') || 'EUR';
      const vendorName = getTag('Name') || getTag('PartyName');
      const vendorAddress = [
        getTag('StreetName'),
        getTag('BuildingNumber'),
        getTag('PostalZone'),
        getTag('CityName'),
        getTag('Country') || getTag('Identification'),
      ].filter(Boolean).join(' ');

      // 金额提取
      const amounts = this.extractAmounts(xml);
      const subtotal = amounts.taxExclusiveTotal ?? 0;
      const tax = amounts.taxTotal ?? 0;
      const total = amounts.taxInclusiveTotal ?? 0;
      const vendorVat = getTag('CompanyID') || getTag('EndpointID');

      // 行项目提取
      const lineItems = this.extractLineItemsXml(xml);

      const fields: ExtractedFieldRaw[] = [];
      if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 0.99 });
      if (issueDate) fields.push({ field: 'issue_date', value: issueDate, confidence: 0.99 });
      if (dueDate) fields.push({ field: 'due_date', value: dueDate, confidence: 0.99 });
      if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 0.99 });
      if (vendorAddress) fields.push({ field: 'vendor_address', value: vendorAddress, confidence: 0.98 });
      if (vendorVat) fields.push({ field: 'vendor_vat_id', value: vendorVat, confidence: 0.99 });
      fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 0.99 });
      fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 0.99 });
      fields.push({ field: 'total', value: total.toFixed(2), confidence: 0.99 });
      if (currency) fields.push({ field: 'currency', value: currency, confidence: 0.99 });
      if (dueDate) fields.push({ field: 'payment_terms', value: `Net 30`, confidence: 0.95 });

      return {
        fields,
        lineItems,
        rawText: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
        pages: [{ pageNumber: 1, width: 595, height: 842 }],
      };
    } catch {
      return null;
    }
  }

  /** 从 UBL XML 提取金额汇总 */
  private extractAmounts(xml: string): { taxExclusiveTotal: number; taxTotal: number; taxInclusiveTotal: number } {
    // UBL XML 中金额标签为 <cbc:TaxAmount> 而非 <cbc:Amount>
    // 直接在对应父标签块内查找 TaxAmount / PayableAmount
    const getAmountInBlock = (parentTag: string, amountTag: string = 'TaxAmount'): number => {
      // 匹配父标签块内的金额
      const blockRe = new RegExp(`<(?:\\w+:)?${parentTag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${parentTag}>`, 'i');
      const blockMatch = xml.match(blockRe);
      if (!blockMatch) return 0;
      const block = blockMatch[1];
      const amountRe = new RegExp(`<(?:\\w+:)?${amountTag}[^>]*>([^<]+)</(?:\\w+:)?${amountTag}>`, 'i');
      const m = block.match(amountRe);
      return m ? parseFloat(m[1].trim()) : 0;
    };
    return {
      taxExclusiveTotal: getAmountInBlock('TaxExclusiveTotal'),
      taxTotal: getAmountInBlock('TaxTotal'),
      taxInclusiveTotal: getAmountInBlock('TaxInclusiveTotal') || getAmountInBlock('LegalMonetaryTotal', 'PayableAmount'),
    };
  }

  /** 从 UBL XML 提取行项目 */
  private extractLineItemsXml(xml: string): ExtractedFieldRaw[][] {
    const items: ExtractedFieldRaw[][] = [];
    // 匹配 <cac:InvoiceLine> ... </cac:InvoiceLine> 块
    const lineBlocks = xml.match(/<(?:\w+:)?InvoiceLine[^>]*>[\s\S]*?<\/(?:\w+:)?InvoiceLine>/gi) || [];
    lineBlocks.forEach((block, i) => {
      const getItem = (tag: string): string | null => {
        const re = new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i');
        const m = block.match(re);
        return m ? m[1].trim() : null;
      };
      const desc = getItem('Description') || getItem('Name') || '';
      const qty = getItem('InvoicedQuantity') || getItem('Quantity') || '1';
      const price = getItem('PriceAmount') || getItem('UnitPrice') || '0';
      const total = getItem('LineExtensionAmount') || getItem('LineTotalAmount') || '0';
      items.push([
        { field: 'seq', value: String(i + 1), confidence: 0.99 },
        { field: 'description', value: desc, confidence: 0.98 },
        { field: 'quantity', value: qty, confidence: 0.99 },
        { field: 'unit_price', value: parseFloat(price).toFixed(2), confidence: 0.99 },
        { field: 'total', value: parseFloat(total).toFixed(2), confidence: 0.99 },
      ]);
    });
    return items;
  }

  /** 模拟 UBL XML 解析：字段完整、置信度 0.98+ */
  private mockUblResult(seed: number): OcrResult {
    const vendor = this.pickVendor(seed);
    const subtotal = 1000 + (seed % 5000);
    const taxRate = 0.19; // 欧洲 19% VAT
    const tax = Math.round(subtotal * taxRate * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;

    return {
      fields: this.buildFields({
        invoice_number: { value: `INV-UBL-${seed.toString(36).toUpperCase()}`, confidence: 0.99 },
        issue_date: { value: '2026-10-01', confidence: 0.99 },
        due_date: { value: '2026-10-31', confidence: 0.99 },
        vendor_name: { value: vendor.name, confidence: 0.99 },
        vendor_address: { value: vendor.address, confidence: 0.98 },
        vendor_vat_id: { value: vendor.vat, confidence: 0.99 },
        customer_name: { value: 'InvoiceFlow GmbH', confidence: 0.99 },
        subtotal: { value: subtotal.toFixed(2), confidence: 0.99 },
        tax: { value: tax.toFixed(2), confidence: 0.99 },
        total: { value: total.toFixed(2), confidence: 0.99 },
        currency: { value: 'EUR', confidence: 0.99 },
        payment_terms: { value: 'Net 30', confidence: 0.98 },
      }),
      lineItems: [
        this.buildLineItem(1, 'Cloud Hosting Services', 6, subtotal / 2, subtotal / 2, 0.99),
        this.buildLineItem(2, 'Managed Database', 1, subtotal / 2, subtotal / 2, 0.99),
      ],
      rawText: `UBL Invoice ${seed}\nVendor: ${vendor.name}\nSubtotal: ${subtotal}\nTax: ${tax}\nTotal: ${total}`,
      pages: [{ pageNumber: 1, width: 595, height: 842 }],
    };
  }

  /** 模拟数字 PDF OCR：字段齐全、置信度 0.90-0.97 */
  private mockPdfResult(seed: number): OcrResult {
    const vendor = this.pickVendor(seed);
    const subtotal = 500 + (seed % 3000);
    const taxRate = 0.13;
    const tax = Math.round(subtotal * taxRate * 100) / 100;
    const total = Math.round((subtotal + tax) * 100) / 100;

    return {
      fields: this.buildFields({
        invoice_number: { value: `INV-${seed.toString().padStart(6, '0')}`, confidence: 0.95 },
        issue_date: { value: '2026-10-05', confidence: 0.93 },
        due_date: { value: '2026-11-05', confidence: 0.91 },
        vendor_name: { value: vendor.name, confidence: 0.96 },
        vendor_address: { value: vendor.address, confidence: 0.88 },
        subtotal: { value: subtotal.toFixed(2), confidence: 0.94 },
        tax: { value: tax.toFixed(2), confidence: 0.92 },
        total: { value: total.toFixed(2), confidence: 0.97 },
        currency: { value: 'USD', confidence: 0.93 },
      }),
      lineItems: [
        this.buildLineItem(1, 'Professional Services', 10, 50, 500, 0.91),
        this.buildLineItem(2, 'License Fee', 1, subtotal - 500, subtotal - 500, 0.90),
      ],
      rawText: `Invoice ${seed}\nVendor: ${vendor.name}\nTotal: ${total}`,
      pages: [{ pageNumber: 1, width: 612, height: 792 }],
    };
  }

  /** 模拟低质量扫描：字段残缺、置信度 0.50-0.75（预期降级人审） */
  private mockScanResult(seed: number): OcrResult {
    const vendor = this.pickVendor(seed);
    // 扫描件：有些字段缺失，置信度低
    const fields: Record<string, { value: string; confidence: number }> = {
      invoice_number: { value: `SCAN-${seed.toString(36)}`, confidence: 0.72 },
      vendor_name: { value: vendor.name, confidence: 0.68 },
      total: { value: (2000 + (seed % 8000)).toFixed(2), confidence: 0.61 },
      currency: { value: 'USD', confidence: 0.55 },
    };
    // 故意缺 subtotal / tax → 金额校验失败 → 进人审
    return {
      fields: this.buildFields(fields),
      lineItems: [
        this.buildLineItem(1, 'Scanned Item (low quality)', 1, 0, 0, 0.45),
      ],
      rawText: `[scan] ${vendor.name} ... total: ...`,
      pages: [{ pageNumber: 1, width: 612, height: 792 }],
    };
  }

  // ------- 辅助 -------

  private buildFields(map: Record<string, { value: string; confidence: number }>): ExtractedFieldRaw[] {
    return Object.entries(map).map(([field, { value, confidence }]) => ({
      field,
      value,
      confidence,
      bbox: {
        page: 1,
        x: 0.1 + Math.random() * 0.3,
        y: 0.1 + Math.random() * 0.3,
        width: 0.2,
        height: 0.03,
      },
    }));
  }

  private buildLineItem(
    seq: number,
    description: string,
    quantity: number,
    unitPrice: number,
    total: number,
    confidence: number,
  ): ExtractedFieldRaw[] {
    return [
      { field: 'seq', value: String(seq), confidence },
      { field: 'description', value: description, confidence },
      { field: 'quantity', value: String(quantity), confidence },
      { field: 'unit_price', value: unitPrice.toFixed(2), confidence },
      { field: 'total', value: total.toFixed(2), confidence },
    ];
  }

  private pickVendor(seed: number): { name: string; address: string; vat: string } {
    const vendors = [
      { name: 'Acme Corp', address: '123 Main St, Springfield, US', vat: 'US123456789' },
      { name: 'Globex GmbH', address: 'Industriestr. 42, 80331 München, DE', vat: 'DE123456789' },
      { name: 'Initech Ltd', address: '100 Business Park, London UK', vat: 'GB123456789' },
      { name: 'Umbrella SA', address: 'Rue de Rivoli 1, 75001 Paris, FR', vat: 'FR123456789' },
      { name: 'Stark Industries', address: '200 Park Ave, New York, US', vat: 'US987654321' },
    ];
    return vendors[seed % vendors.length];
  }
}
