# InvoiceFlow — 发票与业务文档提取系统

> A03 交付物：上传页面、字段提取、原文定位、人工校对、导出和处理记录。
> 证明重点：逐字段准确率、金额校验、重复文档和低质量扫描；低可信结果进入人工复核。

## 1. 架构总览

```
invoiceflow/                     pnpm monorepo
├── apps/
│   ├── api/                     NestJS + Prisma + PostgreSQL
│   ├── web/                     Next.js 14 + Tailwind + shadcn/ui
│   └── eval/                    评测脚本：golden set 回归 + 欺诈测试
├── packages/
│   └── shared/                  共享类型：DTO、枚举、校验规则
├── docker-compose.yml           PostgreSQL + Redis + MinIO
├── pnpm-workspace.yaml
└── DESIGN.md                    本文件
```

### 技术选型

| 层 | 选型 | 理由 |
|---|---|---|
| API | NestJS 10 + TypeScript | 与 Pulse 一致；模块化、DI、Swagger 内置 |
| ORM | Prisma 5 | 类型安全、迁移管理完善 |
| DB | PostgreSQL 16 | JSONB 存 bbox、行项目；RLS 防御层 |
| Queue | BullMQ + Redis | 异步处理 OCR 任务（耗时 3-30s） |
| 文件存储 | MinIO（dev）/ S3（prod） | S3 兼容；dev 自托管 |
| OCR | AWS Textract AnalyzeExpense | 免费 100 页/月；返回 bbox + 置信度 |
| OCR 抽象 | Provider 接口 | 可切换 Azure / Google / 本地 |
| Web | Next.js 14 App Router | 文件级路由、Server Components |
| UI | Tailwind + shadcn/ui | 与 Pulse 一致；Radix 无障碍 |
| PDF 渲染 | pdf.js (pdfjs-dist) | 浏览器侧渲染 + bbox overlay |
| 评测 | Vitest + 自建 golden runner | CI 可跑、可量化 |

### OCR Provider 抽象

```typescript
interface OcrProvider {
  name: string;
  extract(file: Buffer, mimeType: string): Promise<OcrResult>;
}

interface OcrResult {
  fields: ExtractedField[];      // 顶层字段
  lineItems: ExtractedField[][]; // 行项目（每行多字段）
  rawText: string;              // 全文纯文本
  pages: PageInfo[];            // 页码、尺寸
}

interface ExtractedField {
  field: string;                 // 'invoice_number' | 'total' | ...
  value: string;
  confidence: number;           // 0-1
  bbox?: BoundingBox;           // 页码 + 坐标
}

interface BoundingBox {
  page: number;
  x: number; y: number; width: number; height: number; // 归一化 0-1
}
```

## 2. 数据库 Schema

### documents

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| filename | VARCHAR(255) | 原始文件名 |
| file_hash | VARCHAR(64) | SHA-256，用于重复检测 |
| phash | VARCHAR(16) | 感知哈希，疑似重复 |
| mime_type | VARCHAR(50) | application/pdf, image/png... |
| source_type | ENUM | digital_pdf / scanned / xml_ubl |
| status | ENUM | uploaded / processing / extracted / validated / needs_review / approved / rejected |
| overall_confidence | FLOAT | 综合置信度 0-1 |
| file_size | INT | bytes |
| page_count | INT | |
| created_at | TIMESTAMPTZ | |
| updated_at | TIMESTAMPTZ | |

### extracted_fields

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| document_id | UUID FK | |
| field_name | VARCHAR(50) | invoice_number, issue_date, due_date, vendor_name, vendor_address, customer_name, subtotal, tax, total, currency, po_number, payment_terms... |
| field_value | TEXT | |
| confidence | FLOAT | 0-1 |
| bbox_page | INT | |
| bbox_x | FLOAT | 归一化 0-1 |
| bbox_y | FLOAT | |
| bbox_w | FLOAT | |
| bbox_h | FLOAT | |
| source | ENUM | ocr / manual / xml_parse |
| created_at | TIMESTAMPTZ | |
| UNIQUE(document_id, field_name) | | |

### line_items

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| document_id | UUID FK | |
| seq | INT | 行序号 |
| description | TEXT | |
| quantity | DECIMAL(12,2) | |
| unit_price | DECIMAL(12,2) | |
| total | DECIMAL(12,2) | |
| confidence | FLOAT | |
| bbox_page | INT | |
| bbox_x/y/w/h | FLOAT | |

### validation_results

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| document_id | UUID FK | |
| check_name | VARCHAR(50) | amount_sum, tax_calc, duplicate_hash, duplicate_phash, vat_verify, date_valid, required_fields |
| passed | BOOLEAN | |
| severity | ENUM | info / warning / error |
| message | TEXT | 人类可读说明 |
| metadata | JSONB | 差异明细、期望值 vs 实际值 |
| created_at | TIMESTAMPTZ | |

### review_tasks

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| document_id | UUID FK | |
| status | ENUM | pending / in_progress / resolved / rejected |
| priority | ENUM | low / medium / high |
| assigned_to | VARCHAR(100) | 审核人（dev 用 admin） |
| created_at | TIMESTAMPTZ | |
| resolved_at | TIMESTAMPTZ | |
| resolution | ENUM | approved / corrected / rejected |

### review_corrections

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| review_task_id | UUID FK | |
| field_name | VARCHAR(50) | |
| original_value | TEXT | 提取值 |
| corrected_value | TEXT | 修正值 |
| original_confidence | FLOAT | |
| created_at | TIMESTAMPTZ | |

### processing_logs

| 列 | 类型 | 说明 |
|---|---|---|
| id | UUID PK | |
| document_id | UUID FK | |
| stage | ENUM | upload / preprocess / ocr / extract / validate / review / export |
| status | ENUM | started / success / failed |
| duration_ms | INT | |
| error_message | TEXT | |
| metadata | JSONB | OCR raw response、校验明细等 |
| created_at | TIMESTAMPTZ | |

## 3. API 模块设计

### 3.1 DocumentsModule — 文档上传与管理

```
POST   /api/v1/documents/upload      上传文件（multipart）
GET    /api/v1/documents               文档列表（分页 + 状态过滤）
GET    /api/v1/documents/:id           文档详情（含字段、行项目、校验结果）
GET    /api/v1/documents/:id/file      获取原始文件（流式）
GET    /api/v1/documents/:id/preview   PDF 预览数据（base64 或 URL）
DELETE /api/v1/documents/:id           删除文档
```

上传流程：接收文件 → 计算 SHA-256 + pHash → 写 documents 表（status=uploaded） → 入 BullMQ 队列 → 返回 document_id。

### 3.2 ExtractionModule — 分类 → 解析 → 校验

```
POST   /api/v1/documents/:id/extract  手动触发提取（通常自动）
```

#### 3.2.1 文档规格分类（DocumentClassifier）

按确定性从高到低分层识别，避免「一刀切 OCR」：

| 层 | 检测信号 | 命中格式 |
|---|---|---|
| L1 | MIME + 扩展名 | xml / pdf / ofd / image |
| L2 | XML 命名空间 | UBL（`urn:oasis:names:specification:ubl:schema:xsd:Invoice-2`）、CII（`CrossIndustryInvoice`）、FatturaPA（`ivaservizi.agenziaentrate.gov.it`）、数电票（`<EInvoice>` 根元素，无命名空间） |
| L3 | PDF/A-3 内嵌附件 | ZUGFeRD / Factur-X / XRechnung（附件名 `factur-x.xml` 等 + XMP 标记） |
| L4 | 兜底 | 数字 PDF / 扫描件 → OCR Provider |

#### 3.2.2 Parser Registry

结构化规格走专用 parser（`source=xml_parse`，置信度恒 1.0，不进人审路由）；非结构化走 OCR（`source=ocr`）：

| Parser | 覆盖 | 说明 |
|---|---|---|
| UblParser | UBL 2.1 / Peppol BIS / EN 16931 / 新加坡 InvoiceNow | CustomizationID 识别 Peppol profile |
| CiiParser | UN/CEFACT CII D16B / XRechnung / Chorus Pro | |
| ZugferdParser | ZUGFeRD / Factur-X | 从 PDF 二进制定位内嵌 XML 后委托 UBL/CII |
| FatturaPaParser | 意大利 SDI | 剥离 .p7m 前置字节（完整 CMS 解包待 forge） |
| CnEInvoiceParser | 中国数电票 XML | 20 位发票号码、大写金额、SM2 签名标记 |
| GenericOcrParser | 数字 PDF / 扫描件 | 包装 OcrProvider（Mock/Textract） |

队列消费流程：
1. status=processing → **取证分析**（ForensicsService，结果记入 preprocess 日志）
2. 分类 → certainty ≥ 0.9 走结构化 parser，否则 OCR 兜底
3. 存 extracted_fields + line_items（含 bbox / source）
4. status=extracted → 自动进入校验

### 3.3 ValidationModule — 校验引擎

```
POST   /api/v1/documents/:id/validate  手动触发校验（通常自动）
GET    /api/v1/documents/:id/validation  查看校验结果
```

校验链条（每项独立记录到 validation_results）：

| 检查 | 逻辑 | 失败动作 |
|---|---|---|
| fraud_score | 文件取证风险分（见 3.6）：≥0.7 error，0.3-0.7 warning | 动态 severity |
| amount_sum | Σ(line_items.total) ≈ subtotal（容差 ±0.01） | severity=error |
| tax_calc | subtotal + tax ≈ total（容差 ±0.01） | severity=error |
| duplicate_hash | file_hash 在 documents 表中重复 | severity=error |
| duplicate_phash | pHash 汉明距离 < 5 + 供应商+金额相似 | severity=warning |
| tax_id_checksum | 税号校验位本地算法（见 3.7），无需外部 API | severity=warning |
| vat_verify | vendor VAT 号调 VIES API 校验 | severity=warning |
| date_valid | issue_date ≤ due_date ≤ today+365 | severity=warning |
| required_fields | invoice_number / total / vendor_name 非空 | severity=error |
| confidence_gate | overall_confidence < 阈值（0.85） | → needs_review |

综合结果：有 error → needs_review（high priority）；仅 warning → needs_review（low priority）；全通过 → approved。

### 3.4 ReviewModule — 人工复核

```
GET    /api/v1/review/queue              复核队列（状态 + 优先级过滤）
GET    /api/v1/review/:taskId            复核任务详情（含原文 bbox）
PATCH  /api/v1/review/:taskId            提交复核结果（approved/corrected/rejected）
POST   /api/v1/review/:taskId/corrections  提交字段修正
```

### 3.5 ExportModule — 导出

```
GET    /api/v1/documents/:id/export?format=json   JSON
GET    /api/v1/documents/:id/export?format=csv    CSV（字段 + 行项目）
GET    /api/v1/documents/:id/export?format=xlsx   Excel
GET    /api/v1/documents/export?format=csv&status=approved  批量导出
```

### 3.6 EvalModule — 评测（dev only）

```
POST   /api/v1/eval/run                  运行 golden set 评测
GET    /api/v1/eval/results              最近一次评测结果
```

### 3.7 ForensicsModule — 文件取证（伪造/篡改检测）

设计参考 AppZen / Veryfi / Tungsten 公开技术资料，遵循三条原则：
1. **元数据可剥离** → 任何单一信号不能定罪，只做风险评分
2. **风险分取 max 不叠加** → 避免低危信号叠加误报（同行教训）
3. **本地确定性算法** → 不依赖外部 API，可离线运行

| 信号 | 检测 | 风险分 |
|---|---|---|
| pdf_metadata_suspicious | Producer/Creator 含 Photoshop/Canva/iLovePDF/ChatGPT 等编辑工具 | 0.7 |
| pdf_metadata_trusted | SAP/Oracle/Peppol 等业务系统白名单 | 0 |
| pdf_incremental_updates | 多 xref 表 + 创建/修改日期不一致 | 0.5 |
| pdf_date_inconsistency | ModDate 早于 CreationDate | 0.8 |
| pdf_future_date | 元数据日期为未来 | 0.6 |

图像 ELA（Error Level Analysis）预留接口，JPEG 有效、PNG 无效，按需后续实现。

### 3.8 税号校验位算法（checksum.util）

本地确定性校验，命中格式自动路由，未识别格式跳过（不误伤）：

| 税号 | 算法 |
|---|---|
| 中国统一社会信用代码 | GB 32100-2015：31 字符集、加权 mod 31 |
| 英国 VAT | HMRC 双方案：标准 mod 97 + MOD 9755，任一通过即有效 |
| 澳洲 ABN | 首位减 1，加权 mod 89 |
| 德国 VAT | ISO/IEC 7064 MOD 11,10 |
| 法国 TVA | SIREN Luhn + key = (12 + 3×(SIREN mod 97)) mod 97 |
| IBAN | ISO 13616 MOD-97（分块计算防大数溢出） |

官方在线核验（VIES / SAT UUID / 中国查验平台）作为 L3 层预留，本地校验位为 L2 层。

## 4. 前端页面设计

### 4.1 上传页面 `/upload`
- 拖拽上传区（react-dropzone）
- 支持多文件（PDF/PNG/JPG）
- 上传后显示文件列表 + 状态徽章

### 4.2 文档列表 `/documents`
- 表格：文件名、状态、置信度、供应商、金额、创建时间
- 状态过滤：全部 / 待复核 / 已通过 / 已拒绝
- 点击行 → 文档详情

### 4.3 文档详情 `/documents/:id`
- 分屏布局：
  - 左侧（60%）：pdf.js 渲染 + bbox overlay（点击字段高亮原文位置）
  - 右侧（40%）：字段表单（每个字段显示值 + 置信度色标 + 可编辑）
- 底部：行项目表格、校验结果列表、处理日志时间线
- 操作栏：保存修改、提交复核、导出

### 4.4 复核队列 `/review`
- 卡片列表：每张显示缩略图 + 供应商 + 金额 + 失败原因
- 优先级排序（high → medium → low）
- 点击 → 进入文档详情的复核模式

### 4.5 评测看板 `/metrics`
- KPI 卡片：逐字段准确率、金额校验拦截率、重复检测召回、STP 直通率
- 趋势图：最近 N 次评测的准确率变化
- 欺诈测试结果表

## 5. 评测方案

### 5.1 Golden Set 设计

| 层 | 来源 | 数量 | 预期 |
|---|---|---|---|
| Tier A: 欧洲 XML | 构造 UBL 2.1 发票（符合 EN 16931） | 5 | 解析正确率 100% |
| Tier B: 北美 PDF | GPT-4o 生成不同供应商版式发票 | 15 | 字段准确率 ≥ 95% |
| Tier C: 低质扫描 | Tier B 打印→手机拍照（倾斜/低光） | 5 | 降级路由人审 |

### 5.2 欺诈测试集（5 张负面 case）

| 场景 | 做法 | 预期拦截层 |
|---|---|---|
| 完全重复 | 同一 PDF 上传两次 | L1 hash |
| 金额篡改 | 改 total 数值 | L3 三方匹配 |
| 假 VAT 号 | 编造 VAT | L2 VIES |
| 同形字供应商 | Acme → Αcme | L4 Unicode |
| 新供应商大额 | 造一张 $50K | L5 业务规则 |

### 5.3 评测指标

```
field_accuracy    = 正确字段数 / 总字段数          ≥ 95%
amount_block_rate = 金额不一致时拦截数 / 金额不一致总数   100%
dup_recall        = 拦截的重复 / 实际重复数         100%
stp_rate          = 无需人审的文档 / 总文档          ≥ 80%
review_accuracy   = 人审改后正确 / 人审总数          验证人审价值
```

### 5.4 CI 集成

`apps/eval` 暴露 `pnpm eval` 命令：
1. 读取 `golden-set/` 目录下的测试文档 + `expected.json`
2. 逐张调用 API 上传 + 提取 + 校验
3. 对比提取结果与 expected，计算指标
4. 输出 JSON 报告 + 控制台摘要
5. 阈值不达标则 exit(1)

## 6. 核心状态机

```
uploaded → processing → extracted → validated → approved
                                    ↓
                              needs_review → approved (人审通过)
                                    ↓
                              needs_review → rejected (人审拒绝)
                    ↓ (任何阶段失败)
                  error（可重试）
```

每个状态变更写入 processing_logs，含 actor、duration、metadata。

## 7. 安全与审计

- 文件存储隔离：每文档独立路径，不暴露原始路径
- 审计日志：review_corrections 记录操作前后值、操作人、时间
- 环境变量：API key 不入仓库，.env.example 仅占位
- 文件上传限制：max 10MB，仅 PDF/PNG/JPG
