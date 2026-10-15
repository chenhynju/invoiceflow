/**
 * run-fraud-tests.ts — 欺诈测试集（5 张负面 case）
 *
 * 见 DESIGN.md 5.2：每张构造文档应被指定检测层拦截。
 *
 * | 场景             | 做法              | 预期拦截层        |
 * |------------------|-------------------|-------------------|
 * | 完全重复          | 同一 PDF 上传两次 | L1 hash           |
 * | 金额篡改          | 改 total 数值     | L3 三方匹配        |
 * | 假 VAT 号         | 编造 VAT          | L2 VIES           |
 * | 同形字供应商      | Acme → Αcme       | L4 Unicode        |
 * | 新供应商大额      | 造一张 $50K       | L5 业务规则       |
 *
 * 用法：pnpm --filter @invoiceflow/eval run eval:fraud
 */

import { readdir, readFile, writeFile, mkdir } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import type { DocumentStatus, Severity } from '@invoiceflow/shared';

// ---------------------------------------------------------------------------
// 配置
// ---------------------------------------------------------------------------
const __dirname = dirname(fileURLToPath(import.meta.url));
const FRAUD_SET_DIR = resolve(__dirname, '../golden-set/fraud');
const OUTPUT_DIR = resolve(__dirname, '../eval-output');

const API_BASE = process.env.EVAL_API_BASE ?? 'http://localhost:3010';
const API_V1 = `${API_BASE}/api/v1`;

/** 检测层（与 DESIGN.md 5.2 对齐） */
type DetectionLayer = 'L1_hash' | 'L2_vies' | 'L3_amount' | 'L4_unicode' | 'L5_business';

/** 单条欺诈用例定义 */
interface FraudCase {
  /** 用例标识 */
  id: string;
  /** 场景描述 */
  scenario: string;
  /** golden-set/fraud/ 下构造好的文档文件名 */
  filename: string;
  /** 期望命中的检测层 */
  expectedLayer: DetectionLayer;
  /** 期望的拦截 check 名称（validation_results.check_name） */
  expectedCheck: string;
  /** 期望的严重级别（欺诈一律 error） */
  expectedSeverity: Severity;
}

/** 单条用例运行结果 */
interface FraudCaseResult {
  id: string;
  scenario: string;
  expectedLayer: DetectionLayer;
  detected: boolean;
  detectedLayer?: DetectionLayer;
  detectedCheck?: string;
  documentId?: string;
  status?: DocumentStatus;
  error?: string;
}

// ---------------------------------------------------------------------------
// 5 条欺诈用例定义
// ---------------------------------------------------------------------------
const FRAUD_CASES: FraudCase[] = [
  {
    id: 'fraud-01-duplicate',
    scenario: '完全重复：同一 PDF 上传两次',
    filename: 'fraud-duplicate.pdf',
    expectedLayer: 'L1_hash',
    expectedCheck: 'duplicate_hash',
    expectedSeverity: 'error',
  },
  {
    id: 'fraud-02-amount-tamper',
    scenario: '金额篡改：改 total 数值（行项目合计 ≠ total）',
    filename: 'fraud-amount-tamper.pdf',
    expectedLayer: 'L3_amount',
    expectedCheck: 'amount_sum',
    expectedSeverity: 'error',
  },
  {
    id: 'fraud-03-fake-vat',
    scenario: '假 VAT 号：编造 VAT 编号',
    filename: 'fraud-fake-vat.pdf',
    expectedLayer: 'L2_vies',
    expectedCheck: 'vat_verify',
    expectedSeverity: 'error',
  },
  {
    id: 'fraud-04-homoglyph',
    scenario: '同形字供应商：Acme → Αcme（西里尔字母 Α U+0391）',
    filename: 'fraud-homoglyph.pdf',
    expectedLayer: 'L4_unicode',
    expectedCheck: 'vendor_homoglyph',
    expectedSeverity: 'error',
  },
  {
    id: 'fraud-05-new-vendor-large',
    scenario: '新供应商大额：造一张 $50,000 发票',
    filename: 'fraud-new-vendor-large.pdf',
    expectedLayer: 'L5_business',
    expectedCheck: 'new_vendor_large_amount',
    expectedSeverity: 'error',
  },
];

// ---------------------------------------------------------------------------
// API 调用（TODO：待 apps/api 实现后接入真实端点）
// ---------------------------------------------------------------------------

interface FraudValidationResponse {
  status: DocumentStatus;
  validationResults: { check: string; severity: Severity; message: string; passed: boolean }[];
}

/**
 * 上传 + 提取 + 校验欺诈文档，返回校验结果。
 * TODO: 接入真实端点：
 *   POST /api/v1/documents/upload        （multipart）
 *   POST /api/v1/documents/:id/extract   （触发 OCR）
 *   POST /api/v1/documents/:id/validate  （触发校验引擎）
 *   GET  /api/v1/documents/:id/validation（取校验结果）
 */
async function runFraudDocument(filePath: string, filename: string): Promise<FraudValidationResponse> {
  void filePath;
  void filename;
  throw new Error(
    `TODO: 未实现欺诈文档上传/提取/校验调用（请在 apps/api 完成后接入 ${API_V1}/documents/upload → extract → validate）`,
  );

  // 参考实现（待 API 就绪后启用）：
  // const buffer = await readFile(filePath);
  // const form = new FormData();
  // form.append('file', new Blob([buffer]), filename);
  // const uploadRes = await fetch(`${API_V1}/documents/upload`, { method: 'POST', body: form });
  // if (!uploadRes.ok) throw new Error(`upload failed: ${uploadRes.status}`);
  // const { documentId } = (await uploadRes.json()) as { documentId: string };
  //
  // // 触发提取（OCR 异步，需轮询）
  // await fetch(`${API_V1}/documents/${documentId}/extract`, { method: 'POST' });
  // // TODO: 轮询 GET /api/v1/documents/:id 直到 status ∈ {extracted, validated, needs_review, error}
  //
  // // 触发校验并取回结果
  // await fetch(`${API_V1}/documents/${documentId}/validate`, { method: 'POST' });
  // const valRes = await fetch(`${API_V1}/documents/${documentId}/validation`);
  // return (await valRes.json()) as FraudValidationResponse;
}

// ---------------------------------------------------------------------------
// 检测层映射：根据命中的 check_name 反推检测层
// ---------------------------------------------------------------------------
function inferLayer(checkName: string): DetectionLayer {
  switch (checkName) {
    case 'duplicate_hash':
    case 'duplicate_phash':
      return 'L1_hash';
    case 'vat_verify':
      return 'L2_vies';
    case 'amount_sum':
    case 'tax_calc':
      return 'L3_amount';
    case 'vendor_homoglyph':
      return 'L4_unicode';
    case 'new_vendor_large_amount':
      return 'L5_business';
    default:
      return 'L1_hash'; // 兜底
  }
}

// ---------------------------------------------------------------------------
// 单条用例运行
// ---------------------------------------------------------------------------
async function runFraudCase(fraudCase: FraudCase): Promise<FraudCaseResult> {
  const result: FraudCaseResult = {
    id: fraudCase.id,
    scenario: fraudCase.scenario,
    expectedLayer: fraudCase.expectedLayer,
    detected: false,
  };

  try {
    const filePath = join(FRAUD_SET_DIR, fraudCase.filename);
    const response = await runFraudDocument(filePath, fraudCase.filename);

    // 在校验结果中查找命中预期 check 且未通过且 severity 为 error
    const hit = response.validationResults.find(
      (v) => !v.passed && v.check === fraudCase.expectedCheck && v.severity === 'error',
    );

    if (hit) {
      result.detected = true;
      result.detectedLayer = inferLayer(hit.check);
      result.detectedCheck = hit.check;
      result.status = response.status;
    } else {
      // 退而求其次：任一 error 级拦截即视为"被某层拦截"（但层级可能不符预期）
      const anyError = response.validationResults.find(
        (v) => !v.passed && v.severity === 'error',
      );
      if (anyError) {
        result.detectedLayer = inferLayer(anyError.check);
        result.detectedCheck = anyError.check;
        result.status = response.status;
      }
    }
  } catch (err) {
    result.error = err instanceof Error ? err.message : String(err);
  }

  return result;
}

// ---------------------------------------------------------------------------
// 报告输出
// ---------------------------------------------------------------------------
function printSummary(results: FraudCaseResult[]): void {
  console.log('\n================= InvoiceFlow 欺诈测试摘要 =================');
  console.log('场景                                期望层    命中层    结果');
  console.log('----------------------------------------------------------');
  for (const r of results) {
    const ok = r.detected && r.detectedLayer === r.expectedLayer ? '✅' : '❌';
    const layer = r.detectedLayer ?? '—';
    const note = r.error ? `ERR:${r.error}` : '';
    console.log(
      `${r.scenario.padEnd(34)} ${r.expectedLayer.padEnd(9)} ${layer.padEnd(9)} ${ok} ${note}`,
    );
  }
  const passed = results.filter((r) => r.detected && r.detectedLayer === r.expectedLayer).length;
  console.log('----------------------------------------------------------');
  console.log(`通过：${passed} / ${results.length}\n`);
}

async function writeReport(results: FraudCaseResult[]): Promise<string> {
  await mkdir(OUTPUT_DIR, { recursive: true });
  const ts = new Date().toISOString().replace(/[:.]/g, '-');
  const path = join(OUTPUT_DIR, `fraud-report-${ts}.json`);
  const report = {
    generatedAt: new Date().toISOString(),
    apiBase: API_BASE,
    totalCases: results.length,
    passedCases: results.filter((r) => r.detected && r.detectedLayer === r.expectedLayer).length,
    cases: results,
  };
  await writeFile(path, JSON.stringify(report, null, 2), 'utf-8');
  return path;
}

// ---------------------------------------------------------------------------
// 主流程
// ---------------------------------------------------------------------------
async function main(): Promise<void> {
  console.log(`InvoiceFlow 欺诈测试启动 —— API: ${API_BASE}`);
  console.log(`fraud 目录：${FRAUD_SET_DIR}`);

  // 检查 fraud 文档是否存在（缺失仅警告，不阻断——便于分阶段补齐）
  let dirEntries: string[] = [];
  try {
    dirEntries = await readdir(FRAUD_SET_DIR);
  } catch {
    console.warn('⚠️  golden-set/fraud/ 目录不存在，欺诈文档待补齐。');
  }
  for (const c of FRAUD_CASES) {
    if (dirEntries.length > 0 && !dirEntries.includes(c.filename)) {
      console.warn(`⚠️  缺少欺诈文档：${c.filename}（${c.scenario}）`);
    }
  }

  console.log(`\n运行 ${FRAUD_CASES.length} 条欺诈用例...\n`);

  const results: FraudCaseResult[] = [];
  for (const c of FRAUD_CASES) {
    const r = await runFraudCase(c);
    results.push(r);
    const ok = r.detected && r.detectedLayer === r.expectedLayer ? '✅' : '❌';
    console.log(`  ${ok} [${r.id}] ${r.scenario}`);
    if (r.error) console.log(`       ${r.error}`);
  }

  printSummary(results);
  const reportPath = await writeReport(results);
  console.log(`📄 JSON 报告已写入：${reportPath}\n`);

  const allPassed = results.every((r) => r.detected && r.detectedLayer === r.expectedLayer);
  if (!allPassed) {
    console.error('❌ 存在未被正确拦截层的欺诈用例，CI 失败。');
    process.exit(1);
  }
  console.log('✅ 全部欺诈用例被正确拦截。');
}

main().catch((err) => {
  console.error('欺诈测试运行异常：', err);
  process.exit(1);
});
