# Verification

## Passed locally

- API TypeScript compilation and build.
- Web TypeScript check (before framework upgrade).
- Regression: durable file storage across service restart; path traversal rejection; corrected review approves; review audit; invalid resolution and resolved task rejection; CSV formula/quote/zero handling; unsupported XLSX rejection.
- HTTP integration on isolated SQLite and port 3180: real UBL upload (11 fields), byte-identical original download, SHA-256 duplicate, invalid pagination 400, CSV export, batch export route, manual correction -> approved, repeated review 409, PDF with disabled OCR -> error with no invented fields.

## Pending

- Final Next.js security upgrade build and browser acceptance.
- Production deployment, domain DNS, HTTPS and full authenticated browser acceptance.

Original database and running processes were preserved. No accuracy claims are made from mock OCR or parser confidence.
