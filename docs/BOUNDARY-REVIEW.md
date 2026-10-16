# Boundary review and public invoice trial — 2026-10-15

## Implemented locally

- UBL monetary totals now read LegalMonetaryTotal/TaxExclusiveAmount and TaxInclusiveAmount, preserving zero and leaving missing values absent. Missing currency and payment terms no longer invent EUR or Net 30.
- Supplier legal RegistrationName is supported. LineExtensionAmount is retained separately for line reconciliation when header allowances/charges exist.
- Invalid and missing numeric values cannot pass as zero. Dates require an actual YYYY-MM-DD calendar date. Whitespace-only mandatory fields fail.
- Pagination rejects decimals and trailing junk instead of parseInt truncation.
- Validation returns 404 for missing documents and 409 for uploaded/processing/approved/rejected/error documents. This is sequential protection; concurrent review/validation still needs transactional state enforcement.

## Evidence

API TypeScript compilation passed. scripts/boundary.cjs and scripts/regression.cjs passed. Public sample direct parser tests passed all independent header monetary expectations; expected values were extracted separately with Python ElementTree, not with the application regex parser.

Downloaded 13 original public examples: one China PDF, one UK PDF, one German XRechnung XML, ten OpenPeppol XML examples. These are published examples, not private customer records. Sources and SHA256: public-samples-manifest.json. Local originals: ../data/public-samples (ignored by Git). Re-download with python scripts/download-public-samples.py.

Full HTTP sample trial against isolated SQLite/local storage: 7 approved, 3 needs_review, 3 error. Ten XML invoices parsed; one CreditNote and both PDF files failed without fabricated fields. Review warnings concerned sample VAT checksums or missing VAT. This is observed routing, not invoice authenticity, tax compliance or accuracy certification. Raw evidence: ../artifacts/public-sample-results.json and ../artifacts/public-http-results.json.

HTTP pagination checks page=0/1.5/NaN and pageSize=0/101 all returned 400 after fixing decimal truncation. Invalid extension upload returned 400. scripts/integration.cjs passed upload, extraction, original bytes, duplicate detection, correction, review, CSV/batch exports and repeated-review conflict. Tests used an isolated local API on port 3180, not production.

Official sources: https://docs.peppol.eu/poacc/billing/3.0/ ; https://github.com/itplr-kosit/xrechnung-testsuite ; China and UK direct government PDF links are in the manifest. Australian ATO URL returned 403; NZ URL returned 404; neither counted.

## Next work / release boundary

1. Replace regex XML parsing with a namespace-aware parser with explicit DOCTYPE/entity, depth, size and malformed-input handling. Current parsers still have namespace-prefix, XML entity, multi-tax-currency and invoice-ID scope limitations. Other parsers and line numeric conversion still need equivalent missing-value hardening.
2. Add CreditNote and more countries' actual formats: this run includes China, UK, Germany and GB/SE cross-border Peppol examples; it does not cover all EU member states or country-specific tax rules.
3. Real PDF/image OCR remains unavailable. No OCR quality benchmark can be claimed from these samples.
4. Add atomic review/validation concurrency protection, idempotent validation results, transactional extraction persistence and concurrent duplicate-upload recovery. Current initial status check alone cannot stop a race with review resolution.
5. Browser journey, load/resource limits, backup/restore, production release verification remain outstanding.

This round's source changes have not been deployed. Prior production release remains unchanged. A one-shot continuation was created for 2026-10-16 11:24 America/Tijuana (automation invoiceflow).

## Continuation
See [2026-10-16 continuation](CONTINUATION-2026-10-16.md) for namespace-safe UBL/CreditNote, transactional validation/extraction, 15 public samples and browser review acceptance. These are local changes, not a new production deployment.
