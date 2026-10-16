# 日本、韩国、新加坡票据：来源与开发设计

核查与下载日期：2026-10-16。本文件用于工程适配和样例验证，不替代当地税务专业意见。公开示例中的号码、税率和历史日期不是系统可以默认套用到所有交易的值。

## 1. 样例收集结果

原有 15 份公开资料基础上增加 9 份，共 24 份。原始字节保存在忽略目录 `data/public-samples`，来源、档案成员名、字节数和 SHA256 在 [public-samples-manifest.json](public-samples-manifest.json)。Git 只保存清单、独立预期与测试程序。

| 国家 | 新增样例 | 来源与性质 | 当前实际处理 |
|---|---|---|---|
| 日本 | JP-pint-1/2/3.xml | OpenPeppol PINT-JP 官方 UBL 示例 | 提取 header/行项目、JPY、税号与 pint-jp 标记 |
| 日本 | JP-invoice-guide.pdf | 日本国税厅手引，含适格請求書等票样；2022 历史版本 | 可上传/预览；未配置 OCR，提取明确失败 |
| 韩国 | KR-tax-invoice-guide.pdf | 韩国国税厅 2019 开票操作说明，含视觉示例 | 可上传/预览；不是可解析的韩国原生电子 XML |
| 新加坡 | SG-pint-1/2/3.xml | OpenPeppol PINT-SG 官方 UBL 示例，含完整、保理、信用卡场景 | 提取字段、SGD、GST 标识和 pint-sg 标记 |
| 新加坡 | SG-tax-invoice.png | IRAS 官方税务发票视觉票样 | 可上传/预览；未配置 OCR，提取明确失败 |

这三份视觉资料不是三份已经完成 OCR 的发票；指南可能包含说明文字和多个屏幕。只有独立选定页面/票据区域并标注字段之后，才能进入 OCR 字段质量基准。

## 2. 一手资料

- [日本国税厅：適格請求書等の記載事項](https://www.nta.go.jp/taxes/shiraberu/taxanswer/shohi/6625.htm)
- [日本国税厅：インボイス制度手引](https://www.nta.go.jp/taxes/shiraberu/zeimokubetsu/shohi/keigenzeiritsu/invoice_tebiki.htm)
- [OpenPeppol PINT-JP 1.1.3](https://docs.peppol.eu/poac/jp/pint-jp/)
- [韩国国税厅：电子税务发票开具方法](https://www.nts.go.kr/nts/cm/cntnts/cntntsView.do?cntntsId=7786&mi=2462)
- [韩国国税厅：公开操作说明附件页](https://www.nts.go.kr/gwangjunts/na/ntt/selectNttInfo.do?mi=5418&nttSn=158450)
- [IRAS：Invoicing Customers](https://www.iras.gov.sg/taxes/goods-services-tax-(gst)/basics-of-gst/invoicing-price-display-and-record-keeping/invoicing-customers/index)
- [OpenPeppol PINT-SG 1.4.1](https://docs.peppol.eu/poac/sg/pint-sg/)

官方 PINT 资源包 URL 为各规格目录下 resources.zip。示例和规则会演进；下载脚本对原字节校验哈希，版本漂移会失败，须人工审查后更新。

## 3. 日本的工程关注点

日本资料涉及发行者登记号、交易日期、品名、按税率区分的金额与税额、买方等信息。工程上应保留原始日文、税号文本和不同税率分组，不要只保留一个合计后丢掉原始证据。

本次复用 UBL 读取 PINT-JP，保留 JPY 和 profile；不实现国税厅登记状态查询，不验证完整 PINT Schematron，也不推断日本各业务场景的法律有效性。当前通用金额显示最多两位小数，并不是日本税务舍入实现；后续国家插件要显式规定金额/税额精度与舍入层级。

回归应覆盖：日文 Unicode、标准/轻减税率混合、退货/修正/贷项、免税项、按税率税额、日期和登记号缺失、纸面与 XML 字段不一致。现有三个官方 XML 只覆盖其原示例，不能替代全部这些场景。

## 4. 韩国的工程关注点

本次收集的是国税厅开票说明中的公开视觉内容，尚未获得经核对版本的韩国原生电子税金计算书 XML/XSD，所以不新增猜测标签的“韩国解析器”。普通韩文 PDF 与图片的真实 OCR、表格识别、字段标注仍待实现。

下一步先取得正式结构规范和可再分发测试数据，建立业务登记号、供给方/受供给方、开票/交易日期、供给价额、税额、合计等字段映射。保留原始韩文和号码格式；登记号校验位通过与登记状态有效必须分开。未完成前 UI 不得宣称支持韩国电子发票验真、开具或申报。

## 5. 新加坡的工程关注点

IRAS 将税务发票信息和 InvoiceNow 数据传输分开说明。工程上应区分 UEN、GST 登记号与 InvoiceNow/Peppol 端点标识，不能因号码外观类似就相互覆盖。

本次新增 GST TaxScheme 识别和 pint-sg profile；原有仅识别 VAT 的供应商税号提取会漏掉这些样例。header TaxAmount 按文档币种选择，避免会计币种税额覆盖交易币种税额。当前未实现 IRAS 或 Peppol 网络提交、AP 注册、传输回执与申报对账；解析 XML 不等于已接入 InvoiceNow。

后续规则应保留交易币种与 SGD 税务金额、汇率来源/时点、免税/零税率分组、简化发票和贷项通知单等差异。不能统一硬编码当前 GST 税率计算所有历史/跨境票据。IRAS 当前页面含舍入与外币换算说明，规则必须引用适用版本而不是从样例猜测。

## 6. 统一字段与国家插件建议

首版已有 `invoice_number / issue_date / due_date / vendor_name / vendor_vat_id / subtotal / tax / total / currency / spec_profile / doc_type` 和行项目。

后续逐步新增：

| 字段 | 含义 |
|---|---|
| supplier_country / buyer_country | 票面国家信息，不凭文件名或浏览器语言猜测 |
| tax_registration_scheme | VAT / GST / 日本登记号 / 韩国业务登记号等 |
| tax_breakdowns[] | 税类、税率、计税基础、税额、币种、豁免原因 |
| accounting_currency / accounting_tax | 法定/会计币种金额，与交易币种分开 |
| source_page / source_xml_path | 字段证据定位 |
| rule_set / rule_version | 实际使用的国家规则版本 |
| verification_status | not_run / format_checked / externally_verified / failed |

建议接口：

```ts
interface JurisdictionRules {
  country: string;
  version: string;
  supports(profile: string): boolean;
  validate(document: NormalizedInvoice): RuleResult[];
}
```

插件只计算确定性结果；网络登记查询放在独立适配器，具有超时、缓存、来源与执行时间。尚未运行的在线检查必须显示 not_run，而不是 passed=true 的绿色“已验证”。现有通用检查仍有这方面的展示改进空间。

## 7. 数据与质量验收

1. 下载原件并保留公开来源、发布时间、SHA256、样例性质和许可说明；不使用来源不明的私人账单。
2. 使用独立读取器或人工标注获得 expected。当前 XML 金额预期由 Python ElementTree 独立读取。
3. 分类测试、字段提取、金额/日期规则、租户授权和人工复核分别报告，不只计“请求 200”。
4. 对 PDF/图像先确定页面/区域和人工真值，再评测 OCR；当前只有“不伪造字段”的失败边界验证。
5. 扩充失败/边界集：乱码、假 MIME、超大小、DOCTYPE、重复字段、错币种、税号空缺、金额负数、跨租户重复上传。
6. 每次 parser 或规则变更都重跑原有 CN/EU/英语国家样例，避免新增国家破坏旧流程。

当前新样例直接解析结果见 `artifacts/apac-parser-results.log`；完整验收结论见 [SAAS-VERIFICATION.md](SAAS-VERIFICATION.md)。
