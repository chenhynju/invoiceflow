import type { InvoiceParser } from './invoice-parser.interface';
import type { OcrResult, ExtractedFieldRaw } from '../ocr-provider.interface';
import { DocumentFormat } from '@invoiceflow/shared';
import { parseXml, child, children, text, decimal, XmlNode } from './safe-xml';

const INVOICE = 'urn:oasis:names:specification:ubl:schema:xsd:Invoice-2';
const CREDIT = 'urn:oasis:names:specification:ubl:schema:xsd:CreditNote-2';
const CAC = 'urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2';
const CBC = 'urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2';

export class UblParser implements InvoiceParser {
  readonly format = DocumentFormat.UBL;
  async parse(file: Buffer, _filename: string): Promise<OcrResult> {
    const root = parseXml(file);
    const credit = root.name === 'CreditNote' && root.uri === CREDIT;
    if (!credit && !(root.name === 'Invoice' && root.uri === INVOICE)) throw new Error('Unsupported UBL root');
    const value = (node: XmlNode | undefined, name: string) => text(child(node, name, CBC));
    const amount = (node: XmlNode | undefined, name: string, currency?: string) => {
      const element = child(node, name, CBC);
      if (element && currency && element.attributes.currencyID !== currency) throw new Error(`Currency mismatch: ${name}`);
      return decimal(text(element));
    };
    const fields: ExtractedFieldRaw[] = [];
    const add = (field: string, value: string | undefined) => {
      if (value !== undefined) fields.push({ field, value, confidence: 1 });
    };
    const money = (field: string, value: string | undefined) => add(field, value === undefined ? undefined : Number(value).toFixed(2));
    const currency = value(root, 'DocumentCurrencyCode');
    const supplier = child(child(root, 'AccountingSupplierParty', CAC), 'Party', CAC);
    const legal = child(supplier, 'PartyLegalEntity', CAC);
    add('invoice_number', value(root, 'ID'));
    add('issue_date', value(root, 'IssueDate'));
    add('due_date', value(root, 'DueDate'));
    add('vendor_name', value(legal, 'RegistrationName') ?? value(child(supplier, 'PartyName', CAC), 'Name'));
    const vat = children(supplier, 'PartyTaxScheme', CAC).find(scheme => ['VAT', 'GST'].includes(value(child(scheme, 'TaxScheme', CAC), 'ID') ?? ''));
    add('vendor_vat_id', value(vat, 'CompanyID'));
    const address = child(supplier, 'PostalAddress', CAC);
    add('vendor_address', ['StreetName', 'BuildingNumber', 'PostalZone', 'CityName'].map(name => value(address, name)).filter(Boolean).join(' ') || undefined);
    add('currency', currency);
    const monetary = child(root, 'LegalMonetaryTotal', CAC);
    money('line_extension_amount', amount(monetary, 'LineExtensionAmount', currency));
    money('subtotal', amount(monetary, 'TaxExclusiveAmount', currency));
    money('total', amount(monetary, 'TaxInclusiveAmount', currency));
    // Accounting-currency TaxTotal must never override invoice-currency tax.
    const taxes = children(root, 'TaxTotal', CAC).flatMap(t => children(t, 'TaxAmount', CBC))
      .filter(t => !currency || t.attributes.currencyID === currency);
    if (taxes.length > 1) throw new Error('Ambiguous document tax totals');
    money('tax', decimal(text(taxes[0])));
    const terms = children(root, 'PaymentTerms', CAC).flatMap(t => children(t, 'Note', CBC)).map(t => text(t)).filter(Boolean).join('; ');
    add('payment_terms', terms || undefined);
    const profile = value(root, 'CustomizationID');
    if (profile?.includes('urn:cen.eu:en16931:2017')) add('spec_profile', 'peppol-bis-3.0');
    else if (profile?.startsWith('urn:peppol:pint:billing-1@sg-')) add('spec_profile', 'pint-sg');
    else if (profile?.startsWith('urn:peppol:pint:billing-1@jp-')) add('spec_profile', 'pint-jp');
    add('doc_type', credit ? 'credit_note' : 'invoice');
    const lineItems = children(root, credit ? 'CreditNoteLine' : 'InvoiceLine', CAC).map((line, index) => {
      const row: ExtractedFieldRaw[] = [];
      const push = (field: string, value: string | undefined) => {
        if (value !== undefined) row.push({ field, value, confidence: 1 });
      };
      push('seq', String(index + 1));
      const item = child(line, 'Item', CAC);
      push('description', value(item, 'Description') ?? value(item, 'Name'));
      push('quantity', decimal(value(line, credit ? 'CreditedQuantity' : 'InvoicedQuantity')));
      push('unit_price', amount(child(line, 'Price', CAC), 'PriceAmount', currency));
      push('total', amount(line, 'LineExtensionAmount', currency));
      return row;
    });
    return { fields, lineItems, rawText: file.toString('utf-8'), pages: [{ pageNumber: 1, width: 595, height: 842 }] };
  }
}
