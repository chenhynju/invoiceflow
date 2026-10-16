'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileText, AlertCircle, Loader2 } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { getReviewQueue } from '@/lib/api';
import { formatMoney } from '@/lib/money';

// API 返回的复核任务结构：{ id, document, priority, status, ... }
interface ReviewDocument {
  id?: string;
  filename?: string;
  vendor?: string;
  total?: number;
  currency?: string;
  fields?: Array<{ fieldName: string; fieldValue: string }>;
  overallConfidence?: number;
  confidence?: number;
  reason?: string;
  status?: string;
  [key: string]: unknown;
}

interface ReviewTask {
  id: string;
  document?: ReviewDocument;
  documentId?: string;
  priority?: string;
  status?: string;
  reason?: string;
  confidence?: number;
  filename?: string;
  vendor?: string;
  total?: number;
  [key: string]: unknown;
}

// 优先级排序权重
const PRIORITY_ORDER: Record<string, number> = { high: 0, medium: 1, low: 2 };

const PRIORITY_BADGE: Record<
  string,
  { variant: 'destructive' | 'warning' | 'secondary'; label: string }
> = {
  high: { variant: 'destructive', label: '高优先级' },
  medium: { variant: 'warning', label: '中优先级' },
  low: { variant: 'secondary', label: '低优先级' },
};

const DEFAULT_PRIORITY = { variant: 'secondary' as const, label: '低优先级' };

// 从任务中提取展示所需字段，兼容 document 嵌套或扁平结构
function normalize(task: ReviewTask) {
  const doc = task.document ?? {};
  const filename = task.filename ?? doc.filename ?? '未知文件';
  const fields = Object.fromEntries((doc.fields ?? []).map(field => [field.fieldName, field.fieldValue]));
  const vendor = task.vendor ?? doc.vendor ?? fields.vendor_name ?? '-';
  const total = task.total ?? doc.total ?? (fields.total === undefined ? null : Number(fields.total));
  const currency = doc.currency ?? fields.currency;
  const confidence = task.confidence ?? doc.overallConfidence ?? doc.confidence ?? 0;
  const reason =
    task.reason ??
    (typeof doc.reason === 'string' ? doc.reason : '') ??
    '需要人工复核';
  const priority = (task.priority ?? 'low').toLowerCase();
  const documentId = task.documentId ?? doc.id ?? task.id;
  return { filename, vendor, total, currency, confidence, reason, priority, documentId };
}

export default function ReviewPage() {
  const [queue, setQueue] = useState<ReviewTask[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res = await getReviewQueue();
        // 兼容返回数组或 { data: [...] }
        const list: ReviewTask[] = Array.isArray(res)
          ? res
          : Array.isArray(res?.data)
            ? res.data
            : [];
        if (!cancelled) setQueue(list);
      } catch (err) {
        if (!cancelled) {
          const msg = err instanceof Error ? err.message : '加载失败';
          setError(msg);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  // 按优先级排序
  const sorted = [...queue].sort(
    (a, b) =>
      (PRIORITY_ORDER[(a.priority ?? 'low').toLowerCase()] ?? 2) -
      (PRIORITY_ORDER[(b.priority ?? 'low').toLowerCase()] ?? 2),
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">复核队列</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          低置信度或校验失败的文档需人工复核，按优先级排序
        </p>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="flex h-40 items-center justify-center text-muted-foreground">
          <div className="inline-flex items-center gap-2">
            <Loader2 className="h-4 w-4 animate-spin" />
            加载中...
          </div>
        </div>
      ) : sorted.length === 0 ? (
        <div className="rounded-lg border border-dashed p-12 text-center text-sm text-muted-foreground">
          队列为空，所有文档已处理完毕
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2">
          {sorted.map((task) => {
            const item = normalize(task);
            const badge = PRIORITY_BADGE[item.priority] ?? DEFAULT_PRIORITY;
            return (
              <Link
                key={task.id}
                href={`/documents/${item.documentId}`}
                className="group rounded-lg border bg-card p-4 shadow-sm transition-colors hover:border-foreground/20"
              >
                <div className="flex items-start gap-3">
                  {/* 缩略图占位 */}
                  <div className="flex h-20 w-16 shrink-0 items-center justify-center rounded-md border bg-muted/40">
                    <FileText className="h-6 w-6 text-muted-foreground/50" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium group-hover:underline">
                        {item.filename}
                      </span>
                      <Badge variant={badge.variant}>{badge.label}</Badge>
                    </div>
                    <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
                      <dt className="text-muted-foreground">供应商</dt>
                      <dd className="text-right font-medium">{item.vendor}</dd>
                      <dt className="text-muted-foreground">金额</dt>
                      <dd className="text-right font-medium tabular-nums">
                        {formatMoney(item.total, item.currency)}
                      </dd>
                      <dt className="text-muted-foreground">置信度</dt>
                      <dd className="text-right tabular-nums">
                        {(item.confidence * 100).toFixed(0)}%
                      </dd>
                    </dl>
                  </div>
                </div>
                <div className="mt-3 flex items-start gap-1.5 rounded-md bg-amber-50 p-2 text-xs text-amber-700 dark:bg-amber-950/30 dark:text-amber-400">
                  <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                  <span>{item.reason}</span>
                </div>
              </Link>
            );
          })}
        </div>
      )}
    </div>
  );
}
