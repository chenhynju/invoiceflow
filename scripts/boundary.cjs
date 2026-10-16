const assert = require('node:assert/strict');
const { UblParser } = require('../apps/api/dist/extraction/parsers/ubl.parser');
const { ValidationService } = require('../apps/api/dist/validation/validation.service');
(async () => {
 const parse = async body => {
  const aggregates = new Set(['LegalMonetaryTotal','TaxTotal','AccountingSupplierParty','Party','PartyLegalEntity']);
  body=body.replace(/<(\/?)(?:\w+:)?([\w]+)([^>]*)>/g,(_,close,name,rest)=>`<${close}${aggregates.has(name)?'cac':'cbc'}:${name}${rest}>`);
  return Object.fromEntries((await new UblParser().parse(Buffer.from(`<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2">${body}</Invoice>`),'edge.xml')).fields.map(f=>[f.field,f.value]));
 };
 const f = await parse('<LegalMonetaryTotal><TaxExclusiveAmount currencyID="EUR">100</TaxExclusiveAmount><TaxInclusiveAmount>120</TaxInclusiveAmount><PayableAmount>0</PayableAmount></LegalMonetaryTotal><TaxTotal><TaxAmount>20</TaxAmount></TaxTotal>');
 assert.equal(f.subtotal,'100.00'); assert.equal(f.total,'120.00'); assert.equal(f.payment_terms,undefined); assert.equal(f.currency,undefined);
 const empty=await parse(''); assert.equal(empty.total,undefined); assert.equal(empty.subtotal,undefined);
 await assert.rejects(()=>parse('<LegalMonetaryTotal><TaxExclusiveAmount>100oops</TaxExclusiveAmount></LegalMonetaryTotal>'));
 const checks = new ValidationService({}, {}, {}).getChecks({overallRisk:0,signals:[]});
 const check=(name,fieldMap,lineItems=[])=>checks.find(c=>c.name===name).check({fieldMap,lineItems}).passed;
 assert.equal(check('tax_calc',{}),false);assert.equal(check('tax_calc',{subtotal:'10x',tax:'2',total:'12'}),false);
 assert.equal(check('tax_calc',{subtotal:'0',tax:'0',total:'0'}),true);
 assert.equal(check('amount_sum',{subtotal:'90',line_extension_amount:'100'},[{total:100}]),true);
 assert.equal(check('amount_sum',{subtotal:'0'},[{total:null}]),false);
 const legal=await parse('<AccountingSupplierParty><Party><PartyLegalEntity><RegistrationName>Legal Seller</RegistrationName></PartyLegalEntity></Party></AccountingSupplierParty>');
 assert.equal(legal.vendor_name,'Legal Seller');
 assert.equal(check('date_valid',{issue_date:'2025-02-29'}),false);assert.equal(check('date_valid',{issue_date:'2024-02-29'}),true);
 assert.equal(check('date_valid',{issue_date:'2024-04-31'}),false);
 assert.equal(check('required_fields',{invoice_number:' ',vendor_name:' ',total:'0'}),false);
 for (const status of ['uploaded','processing','approved','rejected','error']) {
  const service=new ValidationService({document:{findUnique:async()=>({status,fields:[]})}}, {}, {});
  await assert.rejects(()=>service.runChecks('test'),e=>e.getStatus()===409);
 }
 await assert.rejects(()=>new ValidationService({document:{findUnique:async()=>null}}, {}, {}).runChecks('missing'),e=>e.getStatus()===404);
 console.log('PASS parser/validation boundary assertions');
})().catch(e=>{console.error(e);process.exit(1)});
