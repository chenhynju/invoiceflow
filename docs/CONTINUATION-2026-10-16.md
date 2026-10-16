# Scheduled continuation — 2026-10-16

## Changes

- Replaced UBL regex field extraction with a strict saxes 6.0.0 XML tree. Selectors check namespace URIs and direct hierarchy, so changing prefixes works and nested invoice IDs or spoofed namespaces cannot supply header fields. Scalars reject duplicate ambiguity. DTDs, malformed XML, unknown entities, non-UTF-8 input/declarations, input over 10MB, depth over 64 and over 100000 nodes are rejected. Standard entities and CDATA are decoded.
- UBL tax selection uses document currency; a second accounting-currency tax total cannot overwrite it. Header and line numeric values reject partial numbers. Added CreditNote parsing with explicit doc_type=credit_note and mandatory manual review; XML amount signs are preserved.
- Other XML formats receive strict well-formedness/security preflight, but their field selectors still use legacy regex. This is not XSD/Schematron validation or signature verification. saxes is a non-validating parser; its upstream is archived, so dependency maintenance remains a review consideration.
- Validation computes from a snapshot, then uses a monotonic updatedAt compare-and-set and one SQLite transaction for results, status and review task. Corrections advance the same parent version transactionally; resolution only claims needs_review. Revalidation replaces result rows. A task with manual corrections cannot be silently auto-approved by revalidation.
- Extraction replaces fields, lines and extracted status in one transaction; failures retain previous data. Error handling does not overwrite a concurrently finalized document.
- Italian FatturaPA tax is read from DatiRiepilogo; an absent document total stays absent.
- Browser acceptance found all amounts displayed with a hardcoded yuan symbol and zero/negative amounts hidden. API now supplies currency/document type; document list and review queue format actual currencies and signed values, and CreditNote gets a visible label. Review queue also reads real extracted vendor/amount fields.

## Reproducible evidence

- API and web TypeScript checks PASS.
- scripts/boundary.cjs, scripts/xml-security.cjs, scripts/money.cjs and scripts/regression.cjs PASS.
- scripts/concurrency.cjs against dedicated SQLite .test-runs/continuation-20261016.db PASS: validator paused after reading fields loses to a later approval or correction (409); repeated validation keeps one result set and one pending task; correction after resolution rejected; injected line write failure rolls back replacement fields.
- Public samples increased from 13 to 15: added Italy tax authority FatturaPA and Germany KoSIT CII. Source URLs and hashes are in public-samples-manifest.json. Exact originals remain in ignored data/public-samples. All 13 XML files parse, including the previously unsupported CreditNote. Both ordinary PDFs fail clearly with zero extracted fields because OCR remains disabled.
- Independent monetary expectations include Italian tax 1.10 and subtotal 5.00 (the official sample omits document total), German CII 314.86 + 22.04 = 336.90, and CreditNote amounts checked against ElementTree.
- Isolated HTTP sample sweep PASS: 8 approved, 5 needs_review, 2 error. Each XML upload adds only a unique trailing comment to prevent duplicate detection from returning stale results; original file SHA256 is checked first. Original downloads remain unchanged. Results: artifacts/public-http-results.json and artifacts/public-sample-results.json. Routing is not a claim of authenticity, tax compliance or field accuracy.
- Full isolated HTTP integration PASS: upload/extraction, SHA256 duplicate detection, original byte equality, pagination errors, CSV/batch export, correction, approval, duplicate resolution 409, unsupported OCR without fabricated data.
- Interactive browser: local document list loaded; Italian XML original preview, extracted tax 1.10, missing-total warning and editable fields visible. Changed vendor to 'InvoiceFlow browser acceptance vendor', saved and approved; page showed approved state and review timeline. This changes only the isolated test record. Screenshot emitted in chat. Initial browser navigation timed out while Next development routes compiled; retry after compilation succeeded.

## Remaining / release limits

Real OCR, all-EU country coverage, country-specific tax compliance, CII/CN/FatturaPA field-selector migration, decimal money storage, PDF attachment handling, concurrent upload dedup cleanup, durable jobs, backup/restore and load tests remain unfinished. Missing fields still cannot be added through the correction UI; manual approval can override failed validations and should be treated as a human decision, not successful automated validation. Browser upload and download interaction were not tested in this run (HTTP upload/export were tested).

This continuation changes local source only; it has not been deployed. The previous production release remains active. Local API/frontend processes are stopped at the end of acceptance.

The heartbeat arrived at 2026-10-16 07:40 UTC (00:40 America/Tijuana), earlier than the originally requested 11:24. Work was performed on that wake; automation invoiceflow was then set PAUSED as requested for a single run. Exact-time execution at 11:24 was not achieved.

Final browser list check also confirmed EUR 336.90, SEK 3,200.00, GBP 1,200.00, EUR -1,656.25 and the CreditNote label after the API reload. Currency formatter unit regression includes zero values.
