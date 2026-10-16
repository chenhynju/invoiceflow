import { parseXml } from './safe-xml';
import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';

/**
 * 中国数电票 XML Parser（全面数字化的电子发票）
 *
 * 结构：根元素 <EInvoice>（无命名空间），UTF-8 编码
 * 发票号码 20 位：YY(年) + 2位省税局码 + 1位渠道 + 15位序列
 * 签名：TaxBureauSignature（SM2，OID 1.2.156.10197.1.501）
 */
export class CnEInvoiceParser implements InvoiceParser {
  readonly format = DocumentFormat.CN_EINVOICE_XML;

  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    if (parseXml(file).name !== 'EInvoice') throw new Error('Unsupported XML root');
    const xml = file.toString('utf-8');

    const get = (tag: string, scope?: string): string | null => {
      const src = scope ?? xml;
      const m = src.match(new RegExp(`<${tag}[^>]*>([^<]+)</${tag}>`, 'i'));
      return m ? m[1].trim() : null;
    };
    const block = (tag: string): string =>
      xml.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i'))?.[1] ?? '';

    // 头部
    const header = block('Header');
    const eiid = get('EIid', header); // 20 位发票号码
    const invoiceNumber = get('InvoiceNumber', block('TaxSupervisionInfo')) || eiid;
    const issueTime = get('IssueTime', block('TaxSupervisionInfo')) || get('RequestTime', block('EInvoiceData'));

    // 卖方信息
    const seller = block('SellerInformation');
    const vendorName = get('SellerName', seller);
    const vendorUscc = get('SellerIdNum', seller); // 统一社会信用代码
    const vendorAddr = get('SellerAddr', seller);
    const vendorTel = get('SellerTelNum', seller);
    const vendorBank = get('SellerBankName', seller);

    // 买方信息
    const buyer = block('BuyerInformation');
    const customerName = get('BuyerName', buyer);
    const customerUscc = get('BuyerIdNum', buyer);

    // 金额汇总
    const basicInfo = block('BasicInformation');
    const subtotal = parseFloat(get('TotalAmWithoutTax', basicInfo) ?? '0');
    const tax = parseFloat(get('TotalTaxAm', basicInfo) ?? '0');
    const total = parseFloat(get('TotalTax-includedAmount', basicInfo) ?? '0');
    const totalChinese = get('TotalTax-includedAmountInChinese', basicInfo); // 大写金额
    const drawer = get('Drawer', basicInfo); // 开票人

    // 行项目（IssuItemInformation 重复块）
    const lineItems: ExtractedFieldRaw[][] = [];
    const itemBlocks = xml.match(/<IssuItemInformation[^>]*>[\s\S]*?<\/IssuItemInformation>/gi) || [];
    itemBlocks.forEach((ib, i) => {
      const desc = get('ItemName', ib) || '';
      const qty = get('Quantity', ib) || '1';
      const unitPrice = parseFloat(get('UnPrice', ib) ?? '0');
      const lineTotal = parseFloat(get('Amount', ib) ?? '0');
      const lineTax = parseFloat(get('ComTaxAm', ib) ?? '0');
      lineItems.push([
        { field: 'seq', value: String(i + 1), confidence: 1.0 },
        { field: 'description', value: desc, confidence: 1.0 },
        { field: 'quantity', value: qty, confidence: 1.0 },
        { field: 'unit_price', value: unitPrice.toFixed(2), confidence: 1.0 },
        { field: 'total', value: lineTotal.toFixed(2), confidence: 1.0 },
      ]);
    });

    // 组装字段
    const fields: ExtractedFieldRaw[] = [];
    if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 1.0 });
    if (eiid) fields.push({ field: 'einvoice_id', value: eiid, confidence: 1.0 });
    if (issueTime) fields.push({ field: 'issue_date', value: this.formatDate(issueTime), confidence: 1.0 });
    if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 1.0 });
    if (vendorUscc) fields.push({ field: 'vendor_vat_id', value: vendorUscc, confidence: 1.0 });
    if (vendorAddr) fields.push({ field: 'vendor_address', value: vendorAddr, confidence: 1.0 });
    if (customerName) fields.push({ field: 'customer_name', value: customerName, confidence: 1.0 });
    if (customerUscc) fields.push({ field: 'customer_vat_id', value: customerUscc, confidence: 1.0 });
    fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'total', value: total.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'currency', value: 'CNY', confidence: 1.0 });
    if (totalChinese) fields.push({ field: 'total_in_chinese', value: totalChinese, confidence: 1.0 });
    if (drawer) fields.push({ field: 'drawer', value: drawer, confidence: 1.0 });
    if (vendorBank) fields.push({ field: 'vendor_bank', value: vendorBank, confidence: 1.0 });
    fields.push({ field: 'spec_profile', value: 'cn-einvoice-xml', confidence: 1.0 });

    return {
      fields,
      lineItems,
      rawText: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      pages: [{ pageNumber: 1, width: 595, height: 842 }],
    };
  }

  /** 数电票时间格式转 ISO 日期（支持 "2026-10-01 12:34:56" / "20261001" 两种） */
  private formatDate(raw: string): string {
    if (/^\d{8}$/.test(raw)) {
      return `${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`;
    }
    return raw.split(' ')[0]; // 取日期部分
  }
}
