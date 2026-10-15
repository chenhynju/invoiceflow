/**
 * @invoiceflow/shared
 * 共享类型：DTO、枚举、校验规则。
 * 供 api / web / eval 各端复用，保证字段命名与状态机一致。
 */

// ---------------------------------------------------------------------------
// 文档状态（见 DESIGN.md 第 6 节状态机）
// uploaded → processing → extracted → validated → approved
//                                     ↓
//                               needs_review → approved / rejected
//                             ↓ (任何阶段失败)
//                                   error（可重试）
// ---------------------------------------------------------------------------
// 注：使用 const 对象 + 联合类型而非 enum，兼容 Node 原生 TS 类型剥离（type-stripping）
// 及打包器 isolatedModules 场景，无需构建步骤即可被 require。
export const DocumentStatus = {
  UPLOADED: 'uploaded',
  PROCESSING: 'processing',
  EXTRACTED: 'extracted',
  VALIDATED: 'validated',
  NEEDS_REVIEW: 'needs_review',
  APPROVED: 'approved',
  REJECTED: 'rejected',
  ERROR: 'error',
} as const;
export type DocumentStatus = (typeof DocumentStatus)[keyof typeof DocumentStatus];

// 文档来源类型
export const SourceType = {
  DIGITAL_PDF: 'digital_pdf',
  SCANNED: 'scanned',
  XML_UBL: 'xml_ubl',
} as const;
export type SourceType = (typeof SourceType)[keyof typeof SourceType];

// 复核任务状态
export const ReviewStatus = {
  PENDING: 'pending',
  IN_PROGRESS: 'in_progress',
  RESOLVED: 'resolved',
  REJECTED: 'rejected',
} as const;
export type ReviewStatus = (typeof ReviewStatus)[keyof typeof ReviewStatus];

// 校验严重级别
export const Severity = {
  INFO: 'info',
  WARNING: 'warning',
  ERROR: 'error',
} as const;
export type Severity = (typeof Severity)[keyof typeof Severity];

// 处理阶段（processing_logs.stage）
export const ProcessingStage = {
  UPLOAD: 'upload',
  PREPROCESS: 'preprocess',
  OCR: 'ocr',
  EXTRACT: 'extract',
  VALIDATE: 'validate',
  REVIEW: 'review',
  EXPORT: 'export',
} as const;
export type ProcessingStage = (typeof ProcessingStage)[keyof typeof ProcessingStage];

// ---------------------------------------------------------------------------
// OCR 结果类型（与 DESIGN.md 第 1 节 OcrProvider 抽象对齐）
// ---------------------------------------------------------------------------

/** 归一化边界框，坐标 0-1，便于在前端 pdf.js overlay 上缩放 */
export interface BoundingBox {
  page: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 单个提取字段：field 为 invoice_number / total / ... */
export interface ExtractedField {
  field: string;
  value: string;
  confidence: number;
  bbox?: BoundingBox;
}

/** OCR Provider 返回的统一结构 */
export interface OcrResult {
  fields: ExtractedField[];
  lineItems: ExtractedField[][];
  rawText: string;
  pages: { pageNumber: number; width: number; height: number }[];
}

// ---------------------------------------------------------------------------
// 评测指标与用例（apps/eval 使用）
// ---------------------------------------------------------------------------

/**
 * 评测指标（见 DESIGN.md 5.3）
 * fieldAccuracy    逐字段准确率 ≥ 95%
 * amountBlockRate  金额不一致拦截率 100%
 * dupRecall        重复检测召回 100%
 * stpRate          直通率（无需人审）≥ 80%
 * reviewAccuracy   人审改后正确率
 */
export interface EvalMetrics {
  fieldAccuracy: number;
  amountBlockRate: number;
  dupRecall: number;
  stpRate: number;
  reviewAccuracy: number;
  totalDocuments: number;
  passedDocuments: number;
}

/**
 * Golden set 单条用例
 * tier A: 欧洲 XML（UBL 2.1 / EN 16931）
 * tier B: 北美 PDF（多供应商版式）
 * tier C: 低质量扫描（倾斜/低光，预期降级人审）
 */
export interface GoldenTestCase {
  filename: string;
  tier: 'A' | 'B' | 'C';
  expected: Record<string, string>;
  expectedLineItems?: Record<string, string>[];
}

// ---------------------------------------------------------------------------
// 文档规格识别（DocumentClassifier 输出）
// 结构化规格可直解析（置信度 1.0），非结构化走 OCR 路径
// ---------------------------------------------------------------------------

/** 识别出的发票规格标准 */
export const DocumentFormat = {
  /** UBL 2.1 XML（欧盟 Peppol / EN 16931 / 新加坡 InvoiceNow） */
  UBL: 'ubl',
  /** UN/CEFACT CII XML（德国 XRechnung / 法国 Chorus Pro） */
  CII: 'cii',
  /** ZUGFeRD / Factur-X：PDF/A-3 内嵌 CII XML（德/法混合格式） */
  ZUGFERD: 'zugferd',
  /** 意大利 FatturaPA（SDI 强制，含 .p7m 签名变体） */
  FATTURAPA: 'fatturapa',
  /** 中国数电票 XML（全面数字化的电子发票） */
  CN_EINVOICE_XML: 'cn_einvoice_xml',
  /** 中国数电票 OFD 版式（GB/T 33190，zip 容器内嵌 XML） */
  CN_OFD: 'cn_ofd',
  /** 数字 PDF（无内嵌 XML，美/英/加等自由格式） */
  DIGITAL_PDF: 'digital_pdf',
  /** 扫描件/照片（JPG/PNG/TIFF） */
  RASTER: 'raster',
  /** 无法识别 */
  UNKNOWN: 'unknown',
} as const;
export type DocumentFormat = (typeof DocumentFormat)[keyof typeof DocumentFormat];

/** 分类器输出：规格 + 判断依据 + 确定性 */
export interface ClassificationResult {
  format: DocumentFormat;
  /** 命中的信号描述，如 'namespace:urn:oasis:names:specification:ubl...' */
  signal: string;
  /** 分类确定性：结构化信号 1.0，推断信号 <1 */
  certainty: number;
}

// ---------------------------------------------------------------------------
// 文档取证（Forensics 模块输出）
// ---------------------------------------------------------------------------

/** 单项取证信号 */
export interface ForensicSignal {
  /** 信号名，如 pdf_metadata_producer / incremental_updates / font_anomaly */
  name: string;
  /** 风险分值增量 0-1（0=无风险） */
  riskScore: number;
  /** 人类可读说明 */
  detail: string;
}

/** 取证汇总结果 */
export interface ForensicReport {
  signals: ForensicSignal[];
  /** 综合风险分 0-1：各信号取 max 而非 sum，避免低危信号叠加误报 */
  overallRisk: number;
}

/** 税号校验结果 */
export interface TaxIdCheckResult {
  valid: boolean;
  /** 命中的校验方案，如 'gb32100' / 'uk_vat_mod97' / 'abn' / 'iban_mod97' */
  scheme: string;
  detail: string;
}
