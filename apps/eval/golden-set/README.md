# Golden Set — 评测基准集

本目录存放 `apps/eval` 评测脚本使用的测试文档与期望值。运行 `pnpm --filter @invoiceflow/eval run eval` 时，`run-eval.ts` 会读取本目录下的文档文件与 `expected.json`，逐张上传到 API（默认 `http://localhost:3010`）完成 提取 → 校验，再与期望值比对并计算指标。

## 分层（Tier）

来源见 `DESIGN.md` 5.1：

| 层 | 来源 | 数量 | 预期 |
|----|------|------|------|
| **Tier A** | 欧洲 XML（构造 UBL 2.1 发票，符合 EN 16931） | 5 | 解析正确率 100% |
| **Tier B** | 北美 PDF（GPT-4o 生成不同供应商版式发票） | 15 | 字段准确率 ≥ 95% |
| **Tier C** | 低质扫描（Tier B 打印 → 手机拍照，倾斜/低光） | 5 | 降级路由人审 |

Tier A 命中 XML 解析路径（`source_type = xml_ubl`），不触发 OCR；Tier B/C 命中 PDF/OCR 路径，C 类预期综合置信度低于阈值而进入人工复核（`needs_review`）。

## 目录结构

```
golden-set/
├── README.md            # 本文件
├── expected.json        # 所有用例的期望值（GoldenTestCase 数组）
├── tier-a/              # Tier A XML 文档
│   └── invoice-a01.xml
├── tier-b/              # Tier B 数字 PDF
│   └── invoice-b01.pdf
├── tier-c/              # Tier C 低质扫描
│   └── invoice-c01.pdf
└── fraud/               # 欺诈测试构造文档（run-fraud-tests.ts 使用）
    ├── fraud-duplicate.pdf
    ├── fraud-amount-tamper.pdf
    ├── fraud-fake-vat.pdf
    ├── fraud-homoglyph.pdf
    └── fraud-new-vendor-large.pdf
```

> 文档文件名需与 `expected.json` 中每条用例的 `filename` 字段一致。子目录仅用于组织，`filename` 可包含相对路径前缀（如 `tier-b/invoice-b01.pdf`）。

## expected.json 格式

`expected.json` 是一个 `GoldenTestCase[]` 数组，类型定义见 `packages/shared/src/index.ts`：

```json
[
  {
    "filename": "tier-a/invoice-a01.xml",
    "tier": "A",
    "expected": {
      "invoice_number": "INV-2024-0001",
      "issue_date": "2024-03-01",
      "due_date": "2024-03-31",
      "vendor_name": "Acme GmbH",
      "vendor_address": "Hauptstraße 1, 10115 Berlin, Germany",
      "customer_name": "Buyer AG",
      "subtotal": "1000.00",
      "tax": "190.00",
      "total": "1190.00",
      "currency": "EUR",
      "po_number": "PO-9001",
      "payment_terms": "Net 30"
    },
    "expectedLineItems": [
      { "description": "Consulting", "quantity": "10", "unit_price": "100.00", "total": "1000.00" }
    ]
  },
  {
    "filename": "tier-b/invoice-b01.pdf",
    "tier": "B",
    "expected": {
      "invoice_number": "US-55512",
      "vendor_name": "Northwind Traders",
      "total": "4500.00",
      "currency": "USD"
    }
  }
]
```

### 字段说明

| 字段 | 类型 | 说明 |
|------|------|------|
| `filename` | string | 文档在 `golden-set/` 下的相对路径 |
| `tier` | `'A' \| 'B' \| 'C'` | 分层标识，决定期望准确率档位 |
| `expected` | `Record<string, string>` | 顶层字段期望值，键名与 API 返回的 `field_name` 一致（`invoice_number`、`issue_date`、`due_date`、`vendor_name`、`subtotal`、`tax`、`total`、`currency`、`po_number`、`payment_terms` 等） |
| `expectedLineItems` | `Record<string, string>[]` | 可选，行项目期望值，每行含 `description` / `quantity` / `unit_price` / `total` |

## 评测指标

对比完成后，`run-eval.ts` 计算（见 `DESIGN.md` 5.3）：

| 指标 | 计算 | 阈值 |
|------|------|------|
| `fieldAccuracy` | 正确字段数 / 总字段数 | ≥ 95% |
| `amountBlockRate` | 金额不一致拦截数 / 金额不一致总数 | 100% |
| `dupRecall` | 拦截的重复 / 实际重复数 | 100% |
| `stpRate` | 无需人审的文档 / 总文档 | ≥ 80% |
| `reviewAccuracy` | 人审改后正确 / 人审总数 | 验证人审价值 |

任一指标低于阈值脚本以 `exit(1)` 退出，CI 失败。金额/重复类负面用例由 `golden-set/fraud/` 下的欺诈测试集覆盖（见 `run-fraud-tests.ts`）。
