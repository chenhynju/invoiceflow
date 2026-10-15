export default function MetricsPage() {
  return <div className="space-y-4"><h1 className="text-2xl font-bold">指标看板</h1><div className="rounded-lg border p-6"><h2 className="font-semibold">尚无已验证的评测报告</h2><p className="mt-2 text-sm text-muted-foreground">字段准确率、重复召回率和 STP 直通率需通过带人工标注的独立数据集测量。当前不展示模拟数字。结构化 XML 解析置信度不代表发票真实性，税号在线核验与感知哈希检测尚未实现。</p></div></div>;
}
