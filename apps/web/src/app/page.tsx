import Link from 'next/link';

// 首页快捷入口卡片
const CARDS = [
  {
    href: '/upload',
    title: '上传文档',
    description: '拖拽或选择发票 / 业务文档，系统自动提取字段',
  },
  {
    href: '/documents',
    title: '文档列表',
    description: '查看已处理文档、提取结果与置信度',
  },
  {
    href: '/review',
    title: '复核队列',
    description: '处理低置信度或校验失败的文档',
  },
  {
    href: '/metrics',
    title: '指标看板',
    description: '字段准确率、金额校验、STP 直通率等 KPI',
  },
];

export default function Home() {
  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">InvoiceFlow</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          发票与业务文档智能提取系统 - 上传、提取、校验、复核、指标全流程
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        {CARDS.map((card) => (
          <Link
            key={card.href}
            href={card.href}
            className="group rounded-lg border bg-card p-5 text-card-foreground shadow-sm transition-colors hover:border-foreground/20"
          >
            <div className="text-base font-semibold group-hover:underline">{card.title}</div>
            <p className="mt-2 text-sm text-muted-foreground">{card.description}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}
