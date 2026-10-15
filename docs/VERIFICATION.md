# Verification — 2026-10-15

## Passed

- API build and TypeScript checks; Next.js 15.5.28 production build, all eight routes generated.
- Storage/review/export regression: persistence across service instances; path traversal rejection; corrected review approval; audit creation; invalid resolution and repeated resolution rejection; CSV formula/quote/zero handling; unsupported XLSX rejection.
- Isolated local HTTP integration: XML extraction, SHA-256 duplicate, invalid pagination 400, original byte equality, CSV and batch export, field correction, approved status, repeated review 409, disabled OCR returning error without fabricated fields.
- Independent Tencent Cloud API container: same real HTTP workflow passed against new persistent SQLite volume; anonymous API requests return 401.
- Cloudflare DNS: invoiceflow.purelamp.uk A 76.76.21.21; api.invoiceflow.purelamp.uk A 170.106.161.82. Vercel reports misconfigured=false.
- Both public hostnames have trusted HTTPS certificates. Frontend anonymous request 401 / authenticated request 200; backend no API key 401 / correct API key 200.
- Public-domain integration through Vercel -> Caddy HTTPS -> API: client provided only frontend Basic Auth, with no API key. Unique synthetic XML produced 11 fields, entered review, correction resolved to approved, original bytes and CSV export matched, duplicate upload detected, repeated review rejected with 409, PDF with disabled OCR failed with zero fabricated fields.
- Public synthetic acceptance document: 5cec0fe4-ff3c-4510-8db9-9d6a439e7392. Tests used unique synthetic fixtures rather than real financial records.
- Private GitHub source archive: every uploaded source tree was compared with the local Git tree hash. Original local history retained on local-before-api-archive; main tracks origin/main.

## Not run / limitations

- Interactive browser journey and visual acceptance: browser control repeatedly timed out; public HTTP business workflow was tested instead.
- Real PDF/image OCR, external VAT verification, signature authenticity, pHash recall and field accuracy are not implemented or measured. No simulated KPI claims.
- Backup/restore drill, load testing, multi-user authorization and persistent job queue remain separate work. Current release is a protected single-user XML workflow deployment.

Original local database and unrelated processes were preserved. Other server applications were not redeployed.
