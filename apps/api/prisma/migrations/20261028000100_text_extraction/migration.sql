-- Nullable additions preserve every existing document and its review state.
ALTER TABLE "Document" ADD COLUMN "rawText" TEXT;
ALTER TABLE "Document" ADD COLUMN "extractionMetadata" TEXT;
