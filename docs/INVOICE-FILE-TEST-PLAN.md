# 发票文件读取、文本识别与真实性测试方案

本方案针对用户关心的三个独立问题：文件是否能正确解码、文字是否被正确提取、真实性是否有可验证依据。2026-10-27 已执行的结果见 [实测报告](FILE-TRIAL-2026-10-27.md)。测试代码在 `scripts/file-trial/`，原始样本和运行产物保存在被 Git 忽略的目录；代码及报告可归档，凭据不归档。

## 1. 判定规则

| 层级 | 成功需要的证据 | 不能替代的证据 |
| --- | --- | --- |
| 存储 | 上传响应、文档 ID、原文件下载、SHA-256 一致 | 上传 201 不能证明 PDF/图片可解码 |
| 解码 | PDF 能打开、页数合理；图片能真实解码、尺寸与帧数可读 | 扩展名、浏览器 MIME、文件头均不足以证明有效 |
| 文本 | 保存全文、逐页来源、引擎版本；与标注文字及金额比较 | 返回非空文本或高置信度不能代表正确 |
| 风险 | 可追溯信号、适用范围、文本层与视觉冲突、金额校验 | Producer/Creator 可以被任意修改，不能作为验真凭据 |
| 真实性 | 税务机关/发行方查验结果，或明确受信链、覆盖范围与撤销检查的签名验证 | 没有执行查验时必须为 `not_verified`，不能自动变成“真”或“假” |

合成样本的已知编辑事实用于验证风险检测盲区，不用来测算真实世界税务验真准确率。官方票样、教程、公开示例也不是已经验真的真实交易。无查验来源、无签名测试集时，验真功能验收为 NOT_VERIFIED。

## 2. 冻结样本矩阵

本轮 30 份合成文件，另加 3 份历史已下载的公开票样/示例，总计 33 份；所有文件记录 SHA-256。线上只上传预选的合成文件，另加 1 份结构化 XML 阳性对照。公开示例不在本轮上传生产。

| 维度 | 测试样本 | 核心断言 |
| --- | --- | --- |
| PDF | 文字层、扫描、3 页、旋转、空白、AES-256 加密、损坏、截断、超 10 MiB | 按页提取；空白为空；加密需要密码；损坏拒绝；体积限制生效 |
| 图片 | PNG、JPEG、WebP、BMP、2 帧 TIFF | 解码所有帧；分别记录独立参考支持与产品上传支持 |
| 质量 | 90° 旋转、低清 JPEG、模糊、金额遮挡 | 记录误读；被遮挡的金额不得凭空补全；低质量转人工复核 |
| 语言 | 英文、简体中文、日文、韩文；中国/英国/新加坡公开票样 | 当前小样本只看可读性及指定金额，不宣称全语言准确率 |
| 内容编辑 | 图片金额 132→999、PDF 金额编辑、伪造 Oracle 元数据、仅改 Word/Photoshop 元数据 | 不把低风险当真，不把工具名当假 |
| PDF 冲突 | 可见金额 132、不可见文字层金额 999 | 同时保存文字层和视觉 OCR，冲突必须进入人工复核 |
| 上传异常 | PDF 改名 PNG 并声明 image/png | 内容与声明类型不一致时应拒绝 |
| 阳性对照 | 既有 golden UBL XML | 确认认证、API、队列/提取链路可用，避免将 OCR 缺失误判为整体服务故障 |

本轮未覆盖：真实税务机关查验、可信/过期/撤销签名、EXIF 方向矩阵、手写票据、极端透视/阴影、HEIC、恶意解压炸弹、内存与并发压力、所有国家票制。既有 EU 结构化样例测试不计入本轮 PDF/图片覆盖。后续需要单独补充这些测试及每种语言的人工逐字标注。

## 3. 执行方式

### 本地应用基线

1. 保留现有改动并记录 Git SHA；构建 API 以免引用过期 dist。
2. `generate.py` 生成带合成标识的样本；已有公开文件需匹配 `docs/public-samples-manifest.json` 的哈希。缺少公开样本时跳过，不能宣称仍有 33 份。
3. `application.cjs` 调用项目实际 classifier、forensics、extraction；设置 production/disabled OCR。此基线绕过 HTTP 上传控制器，不代表 WebP/BMP/TIFF 获得产品上传支持。

### 独立参考识别

`reference.py` 使用 Pillow 解码图片、pypdf 提取 PDF 文字层，Poppler 将 PDF 渲染为图片；`ocr.cjs` 用 Tesseract.js 做本地视觉识别。它是诊断参考，未接入应用、未部署。文字保留原始识别结果，不悄悄纠错。

本轮每份 PDF 最多检查 3 页、图片最多 3 帧、单图像素上限 2000 万、PDF 渲染超时 45 秒、已知超体积样本跳过。内容流解压后检查 4 MiB，**不是**恶意输入的硬内存隔离；OCR 尚无强制超时。因此这组脚本只用于受控样本，不能直接作为面向不可信上传的生产 worker。

### 生产 HTTP 验收

`online.py --live` 是显式开启的外部写入测试。只读取忽略目录中的本项目凭据，逐个上传带 `test-20261027-` 前缀的合成文件，轮询终态、下载比对、保存 ID 与错误。不会修改既有文档或配置。重跑会创建测试记录，尤其 XML 含随机注释，不是零副作用检查。请求超时或仍在处理中应记录未完成，不能当成功。

### 复现命令

在仓库根目录执行；Python 需要 `Pillow pypdf reportlab cryptography`，Poppler 的 `pdftoppm` 需在 PATH；Node >=20。当前机器可以使用 Codex bundled Python 和 Node 依赖。其他机器通过 `WORKSPACE_NODE_MODULES` 指向含 `tesseract.js` 的 node_modules，字体路径也需替换为实际可用字体。

```powershell
$env:PYTHONUTF8='1'
pnpm --filter @invoiceflow/api build
python scripts/file-trial/generate.py
node scripts/file-trial/application.cjs
python scripts/file-trial/reference.py
node scripts/file-trial/ocr.cjs
# 可选的生产写入，需要本项目已授权的 .test-runs/deployment-secrets.json
python scripts/file-trial/online.py --live
python scripts/file-trial/report.py
# 产品目标不满足时有意返回非零，不能拿 evidence PASS 当产品 PASS
python scripts/file-trial/report.py --acceptance
```

`report.py` 需要本轮全部证据（包括线上输出）；离线阶段不需要运行它。生成器的 PDF 时间戳/加密随机性会导致重生成哈希变化；必须按顺序重跑全部步骤，或直接使用归档的冻结样本及结果，不能混用旧证据。语言模型首次运行需联网下载，发票识别在本机进行。运行记录保存引擎版本及模型哈希。

## 4. 给开发人员的验收接口建议

建议将结果拆成如下结构，不能让一个 overallRisk 同时代表识别质量和税务真实性：

```json
{
  "file": {"sha256": "...", "declaredType": "image/png", "detectedType": "image/png", "decodeStatus": "ok"},
  "extraction": {
    "status": "needs_review", "engine": "...", "engineVersion": "...",
    "pages": [{"page": 1, "textLayer": "", "ocrText": "...", "rotation": 0}],
    "warnings": ["LOW_QUALITY", "TEXT_VISUAL_CONFLICT"]
  },
  "risk": {"signals": [], "scope": "heuristic_only"},
  "authenticity": {"status": "not_verified", "reason": "No authority or trusted signature verification"}
}
```

开发顺序：内容探测/真实解码 → 有资源隔离和超时的 PDF 渲染与 OCR worker → 原文及页级来源持久化/API/下载 → 质量门限与交叉核对 → 单独的真实性验证适配器。原文、失败原因、使用语言、引擎版本都应可追溯；人工修订应保留版本。多租户中需对原文及下载地址执行同等租户权限控制。

OCR 接入后重跑同一冻结语料。清晰 PDF/图片的全文及关键字段必须通过人工标注验收；空白、加密、损坏、低清、遮挡、冲突样本应产生明确状态，不得静默成功。验真需另建具备合法来源及确定结果的签名/查验数据集；本轮数据不能用作该能力的通过证据。
