import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';

/**
 * FatturaPA Parser（意大利 SDI 强制电子发票）
 *
 * 根元素：p:FatturaElettronica
 * 命名空间：http://ivaservizi.agenziaentrate.gov.it/docs/xsd/fatture/v1.2
 * 签名变体：.p7m（CAdES-BES），需先解 CMS wrapper
 */
export class FatturaPaParser implements InvoiceParser {
  readonly format = DocumentFormat.FATTURAPA;

  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    let xml = file.toString('utf-8');

    // 简单 .p7m 剥离：找第一个 <?xml 声明前的内容丢弃
    // 注：完整 CMS 解析需 forge 库，此处做粗剥离
    const xmlStart = xml.indexOf('<?xml');
    if (xmlStart > 0) xml = xml.slice(xmlStart);

    const get = (tag: string, scope?: string): string | null => {
      const src = scope ?? xml;
      const m = src.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([^<]+)</(?:\\w+:)?${tag}>`, 'i'));
      return m ? m[1].trim() : null;
    };
    const block = (tag: string, scope?: string): string => {
      const src = scope ?? xml;
      return src.match(new RegExp(`<(?:\\w+:)?${tag}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, 'i'))?.[1] ?? '';
    };

    // 头部
    const header = block('FatturaElettronicaHeader');
    const trans = block('DatiTrasmissione', header);
    const cedente = block('CedentePrestatore', header);
    const cessionario = block('CessionarioCommittente', header);

    // 供应商信息
    const supplierParty = block('DatiAnagrafici', cedente);
    const vendorName = get('Denominazione', supplierParty) || get('CognomeNome', supplierParty);
    const vendorVat = get('IdCodice', supplierParty); // Partita IVA

    // 买方信息
    const buyerParty = block('DatiAnagrafici', cessionario);
    const customerName = get('Denominazione', buyerParty) || get('CognomeNome', buyerParty);

    // 文档主体（可能有多个 Body）
    const body = block('FatturaElettronicaBody');
    const datiGen = block('DatiGeneraliDocumento', body);
    const invoiceNumber = get('Numero', datiGen);
    const issueDate = get('Data', datiGen);
    const docType = get('TipoDocumento', datiGen); // TD01=发票, TD04=贷方通知单
    const currency = get('Divisa', datiGen) || 'EUR';
    const total = parseFloat(get('ImportoTotaleDocumento', datiGen) ?? '0');

    // 汇总金额（从 DatiBeniServizi 块内提取）
    const datiPag = block('DatiPagamento', body);
    const paymentTerms = get('CondizioniPagamento', datiPag);

    // 行项目
    const lineItems: ExtractedFieldRaw[][] = [];
    const lineBlocks = xml.match(/<(?:\w+:)?DettaglioLinee[^>]*>[\s\S]*?<\/(?:\w+:)?DettaglioLinee>/gi) || [];
    let subtotal = 0;
    let tax = 0;
    lineBlocks.forEach((lb, i) => {
      const desc = get('Descrizione', lb) || '';
      const qty = get('Quantita', lb) || '1';
      const unitPrice = parseFloat(get('PrezzoUnitario', lb) ?? '0');
      const lineTotal = parseFloat(get('PrezzoTotale', lb) ?? '0');
      const lineTax = parseFloat(get('Imposta', lb) ?? '0');
      subtotal += lineTotal;
      tax += lineTax;
      lineItems.push([
        { field: 'seq', value: String(i + 1), confidence: 1.0 },
        { field: 'description', value: desc, confidence: 0.99 },
        { field: 'quantity', value: qty, confidence: 1.0 },
        { field: 'unit_price', value: unitPrice.toFixed(2), confidence: 1.0 },
        { field: 'total', value: lineTotal.toFixed(2), confidence: 1.0 },
      ]);
    });

    const fields: ExtractedFieldRaw[] = [];
    if (invoiceNumber) fields.push({ field: 'invoice_number', value: invoiceNumber, confidence: 1.0 });
    if (issueDate) fields.push({ field: 'issue_date', value: issueDate, confidence: 1.0 });
    if (vendorName) fields.push({ field: 'vendor_name', value: vendorName, confidence: 1.0 });
    if (vendorVat) fields.push({ field: 'vendor_vat_id', value: vendorVat, confidence: 1.0 });
    if (customerName) fields.push({ field: 'customer_name', value: customerName, confidence: 1.0 });
    fields.push({ field: 'subtotal', value: subtotal.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'tax', value: tax.toFixed(2), confidence: 1.0 });
    fields.push({ field: 'total', value: total.toFixed(2), confidence: 1.0 });
    if (currency) fields.push({ field: 'currency', value: currency, confidence: 1.0 });
    if (docType) fields.push({ field: 'doc_type', value: docType, confidence: 1.0 });
    if (paymentTerms) fields.push({ field: 'payment_terms', value: paymentTerms, confidence: 1.0 });

    return {
      fields,
      lineItems,
      rawText: xml.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
      pages: [{ pageNumber: 1, width: 595, height: 842 }],
    };
  }
}
