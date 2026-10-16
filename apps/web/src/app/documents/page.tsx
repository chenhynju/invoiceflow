'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, FileText, Loader2, AlertCircle } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { getDocuments } from '@/lib/api';
import { formatMoney } from '@/lib/money';

// API 返回的单条文档结构（按需选取展示字段）
interface ApiDocument {
  id: string;
  filename: string;
  status: string;
  overallConfidence?: number;
  confidence?: number;
  vendor?: string;
  total?: number;
  currency?: string;
  documentType?: string;
  createdAt?: string;
  [key: string]: unknown;
}

interface DocumentsResponse {
  data: ApiDocument[];
  total: number;
  page: number;
  pageSize: number;
}

// 文档状态对应的 Badge 变体与中文标签
// API 状态值：approved / needs_review / rejected / error / processing / uploaded / extracted
const STATUS_MAP: Record<
  string,
  { variant: 'success' | 'warning' | 'destructive' | 'secondary' | 'default'; label: string }
> = {
  approved: { variant: 'success', label: '已通过' },
  needs_review: { variant: 'warning', label: '待复核' },
  rejected: { variant: 'destructive', label: '已拒绝' },
  error: { variant: 'destructive', label: '失败' },
  processing: { variant: 'default', label: '处理中' },
  uploaded: { variant: 'default', label: '已上传' },
  extracted: { variant: 'default', label: '已提取' },
};

const DEFAULT_STATUS = { variant: 'secondary' as const, label: '未知' };

// 兼容 API 可能返回 confidence 或 overallConfidence
function pickConfidence(doc: ApiDocument): number {
  const v = doc.overallConfidence ?? doc.confidence ?? 0;
  return typeof v === 'number' ? v : 0;
}

function formatTime(t?: string): string {
  if (!t) return '-';
  // 直接回显，若已是字符串则保留；如果是 ISO 时间，尝试格式化
  const d = new Date(t);
  if (isNaN(d.getTime())) return t;
  return d.toLocaleString('zh-CN', { hour12: false });
}

export default function DocumentsPage() {
  const [docs, setDocs] = useState<ApiDocument[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const res: DocumentsResponse = await getDocuments({ page: 1, limit: 50 });
        if (!cancelled) {
          setDocs(Array.isArray(res?.data) ? res.data : []);
        }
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

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight">文档列表</h1>
          <p className="mt-1 text-sm text-muted-foreground">查看已上传文档的提取结果与状态</p>
        </div>
        <Link
          href="/upload"
          className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
        >
          <Plus className="h-4 w-4" />
          新建上传
        </Link>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr className="text-left">
              <th className="px-4 py-3 font-medium">文件名</th>
              <th className="px-4 py-3 font-medium">状态</th>
              <th className="px-4 py-3 font-medium">置信度</th>
              <th className="px-4 py-3 font-medium">供应商</th>
              <th className="px-4 py-3 font-medium text-right">金额</th>
              <th className="px-4 py-3 font-medium">创建时间</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  <div className="inline-flex items-center gap-2">
                    <Loader2 className="h-4 w-4 animate-spin" />
                    加载中...
                  </div>
                </td>
              </tr>
            ) : docs.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-muted-foreground">
                  暂无文档，点击右上角「新建上传」开始
                </td>
              </tr>
            ) : (
              docs.map((doc) => {
                const st = STATUS_MAP[doc.status] ?? DEFAULT_STATUS;
                const conf = pickConfidence(doc);
                const confPct = `${(conf * 100).toFixed(0)}%`;
                return (
                  <tr key={doc.id} className="border-t hover:bg-muted/30">
                    <td className="px-4 py-3">
                      <Link
                        href={`/documents/${doc.id}`}
                        className="flex items-center gap-2 font-medium hover:underline"
                      >
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        {doc.filename}
                        {doc.documentType === 'credit_note' && <Badge variant="warning">贷项通知单</Badge>}
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant={st.variant}>{st.label}</Badge>
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={
                          conf >= 0.85
                            ? 'text-emerald-600'
                            : conf >= 0.6
                              ? 'text-amber-600'
                              : 'text-red-600'
                        }
                      >
                        {confPct}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{doc.vendor || '-'}</td>
                    <td className="px-4 py-3 text-right tabular-nums">
                      {formatMoney(doc.total, doc.currency)}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{formatTime(doc.createdAt)}</td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
