'use client';
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
  ArrowLeft,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Loader2,
} from 'lucide-react';
import { cn, confidenceColor } from '@/lib/utils';
import { Badge } from '@/components/ui/badge';
import { api, getDocument, submitReview } from '@/lib/api';
import { useSaas } from '@/components/saas-shell';

// PdfPreview 内部依赖 pdfjs-dist，必须在客户端运行，禁用 SSR
const PdfPreview = dynamic(() => import('@/components/pdf-preview'), {
  ssr: false,
  loading: () => (
    <div className="flex h-full min-h-[500px] items-center justify-center rounded-lg border bg-muted/20 text-muted-foreground">
      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
      加载预览...
    </div>
  ),
});

// API 返回的提取字段结构：{ fieldName, fieldValue, confidence, source }
interface ApiField {
  fieldName: string;
  fieldValue: string;
  confidence: number;
  source?: string;
}

interface ApiValidation {
  rule?: string;
  passed?: boolean;
  detail?: string;
  message?: string;
  status?: string;
  [key: string]: unknown;
}

interface ApiTimelineStep {
  step?: string;
  time?: string;
  status?: string;
  [key: string]: unknown;
}

interface ApiDocument {
  id: string;
  filename: string;
  status: string;
  vendor?: string;
  total?: number;
  createdAt?: string;
  overallConfidence?: number;
  confidence?: number;
  fields?: ApiField[];
  validationResults?: ApiValidation[];
  validations?: ApiValidation[];
  timeline?: ApiTimelineStep[];
  rawText?: string | null;
  textExtraction?: { warnings: string[]; pages: Array<{ pageNumber: number; textLayer: string; ocrText: string; rotation: number }> } | null;
  [key: string]: unknown;
}

// 字段名（英文）→ 中文标签
const FIELD_LABEL_MAP: Record<string, string> = {
  invoice_number: '发票号码',
  invoice_no: '发票号码',
  vendor_name: '供应商',
  supplier: '供应商',
  vendor: '供应商',
  invoice_date: '开票日期',
  date: '开票日期',
  tax_id: '税号',
  buyer_tax_id: '购方税号',
  seller_tax_id: '销方税号',
  amount: '金额（不含税）',
  subtotal: '金额（不含税）',
  tax: '税额',
  tax_amount: '税额',
  total: '价税合计',
  total_amount: '价税合计',
  grand_total: '价税合计',
  payee: '收款人',
  reviewer: '复核人',
  issuer: '开票人',
  currency: '币种',
};

function labelFor(field: ApiField): string {
  const key = (field.fieldName || '').toLowerCase();
  return FIELD_LABEL_MAP[key] ?? field.fieldName ?? '未知字段';
}

// 文档状态对应的 Badge 变体与中文标签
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
const EXTRACTION_WARNINGS: Record<string, string> = { HUMAN_REVIEW_REQUIRED:'需要人工复核', LOW_RESOLUTION:'分辨率较低', LOW_OCR_CONFIDENCE:'文字识别质量较低', TEXT_VISUAL_CONFLICT:'PDF 文字层与可见金额不一致', VISUAL_TEXT_UNCONFIRMED:'文字层未获视觉确认', EMPTY_TEXT:'页面未识别出文字' };

const DOT_COLOR: Record<string, string> = {
  green: 'bg-emerald-500',
  yellow: 'bg-amber-500',
  red: 'bg-red-500',
};

const TIMELINE_ICON: Record<string, React.ReactNode> = {
  done: <CheckCircle2 className="h-4 w-4 text-emerald-500" />,
  pending: <Clock className="h-4 w-4 text-muted-foreground" />,
  failed: <XCircle className="h-4 w-4 text-red-500" />,
};

function formatTime(t?: string): string {
  if (!t) return '-';
  const d = new Date(t);
  if (isNaN(d.getTime())) return t;
  return d.toLocaleString('zh-CN', { hour12: false });
}

export default function DocumentDetailPage() {
  const { account, current } = useSaas();
  const canReview = !account || ['OWNER', 'ADMIN', 'REVIEWER'].includes(current?.role ?? '');
  const params = useParams<{ id: string }>();
  const id = params?.id ?? '';
  const [doc, setDoc] = useState<ApiDocument | null>(null);
  const [loading, setLoading] = useState(true);
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [actionError, setActionError] = useState('');
  const tasks = (doc?.reviewTasks ?? []) as Array<{ id: string; status: string }>;
  const task = canReview ? tasks.find(t => t.status === 'pending') : undefined;
  async function resolveReview(resolution: string) {
    if (!task) return;
    setSaving(true); setActionError('');
    try {
      const corrections = Object.entries(edits).filter(([name, value]) => doc?.fields?.find(f => f.fieldName === name)?.fieldValue !== value).map(([fieldName, correctedValue]) => ({ fieldName, correctedValue }));
      if (corrections.length && resolution !== 'rejected') await api.post('/review/' + task.id + '/corrections', { corrections });
      await submitReview(task.id, { resolution: corrections.length && resolution === 'approved' ? 'corrected' : resolution });
      setDoc(await getDocument(id)); setEdits({});
    } catch (e) { setActionError(e instanceof Error ? e.message : '复核提交失败'); }
    finally { setSaving(false); }
  }
  async function download(format: string) {
    setActionError('');
    try {
      const { data } = await api.get('/documents/' + id + '/export', { params: { format }, responseType: 'blob' });
      const url = URL.createObjectURL(data); const a = document.createElement('a'); a.href = url; a.download = id + '.' + format; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (e) { setActionError(e instanceof Error ? e.message : '导出失败'); }
  }
  function downloadText() {
    const url = URL.createObjectURL(new Blob([doc?.rawText ?? ''], { type: 'text/plain;charset=utf-8' }));
    const anchor = document.createElement('a'); anchor.href = url; anchor.download = id + '.txt'; anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  async function retry() {
    setSaving(true); setActionError('');
    try { await api.post('/documents/' + id + '/retry'); window.location.reload(); }
    catch (e) { setActionError(e instanceof Error ? e.message : '重新识别失败'); }
    finally { setSaving(false); }
  }
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    async function load() {
      try {
        const res: ApiDocument = await getDocument(id);
        if (cancelled) return;
        setDoc(res); setError(null);
        if (['uploaded', 'processing', 'extracted'].includes(res.status)) timer = setTimeout(load, 1500);
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : '加载失败');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; clearTimeout(timer); };
  }, [id]);

  const st = doc ? STATUS_MAP[doc.status] ?? DEFAULT_STATUS : DEFAULT_STATUS;
  const fields = doc?.fields ?? [];
  const validations = doc?.validationResults ?? doc?.validations ?? [];
  const timeline: ApiTimelineStep[] = doc?.timeline ?? ((doc?.processingLogs ?? []) as Array<{stage: string; createdAt: string; status: string}>).map(log => ({ step: log.stage, time: log.createdAt, status: log.status === 'success' ? 'done' : log.status }));

  if (loading) {
    return (
      <div className="flex h-64 items-center justify-center text-muted-foreground">
        <div className="inline-flex items-center gap-2">
          <Loader2 className="h-4 w-4 animate-spin" />
          加载中...
        </div>
      </div>
    );
  }

  if (error || !doc) {
    return (
      <div className="space-y-6">
        <Link
          href="/documents"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          返回列表
        </Link>
        <div className="rounded-md border border-destructive/30 bg-destructive/5 p-6 text-sm text-destructive">
          {error ?? '未找到文档'}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link
          href="/documents"
          className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          返回列表
        </Link>
        <div className="flex-1">
          <h1 className="text-xl font-bold tracking-tight">{doc.filename}</h1>
          <p className="mt-0.5 text-xs text-muted-foreground">文档 ID: {id}</p>
        </div>
        <Badge variant={st.variant}>{st.label}</Badge>
      </div>

      <div className="flex flex-wrap gap-3">
        {task && <><button disabled={saving} onClick={() => resolveReview('approved')} className="rounded-md bg-primary px-4 py-2 text-primary-foreground disabled:opacity-50">保存修正并通过</button><button disabled={saving} onClick={() => resolveReview('rejected')} className="rounded-md border px-4 py-2 disabled:opacity-50">拒绝文档</button></>}
        <button onClick={() => download('json')} className="rounded-md border px-4 py-2">导出 JSON</button>
        <button onClick={() => download('csv')} className="rounded-md border px-4 py-2">导出 CSV</button>
        {doc.rawText && <button onClick={downloadText} className="rounded-md border px-4 py-2">下载识别文本</button>}
        {doc.status === 'error' && (!account || ['OWNER','ADMIN','REVIEWER','UPLOADER'].includes(current?.role ?? '')) && <button disabled={saving} onClick={retry} className="rounded-md border px-4 py-2 disabled:opacity-50">重新识别</button>}
      </div>
      <p className="rounded-md border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">真实性：未验证。文本识别、字段校验和文件风险提示均不能证明发票真实；尚未执行税务机关查验或可信签名验证。</p>
      {doc.status === 'error' && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{((doc.processingLogs ?? []) as Array<{ errorMessage?: string }>).filter(log => log.errorMessage).at(-1)?.errorMessage ?? '提取失败，请检查文档格式或 OCR 配置。'}</p>}
      {actionError && <p role="alert" className="text-destructive">{actionError}</p>}
      {doc.rawText !== null && doc.rawText !== undefined && <section className="rounded-lg border p-4" aria-label="识别原文">
        <h2 className="text-sm font-semibold">识别原文</h2>
        <p className="mt-1 text-xs text-muted-foreground">请对照原件复核。图片与 PDF 使用本地视觉 OCR；自动提取的字段仅是候选值。</p>
        {!!doc.textExtraction?.warnings.length && <p role="status" className="mt-2 text-sm text-amber-700">{doc.textExtraction.warnings.map(code => EXTRACTION_WARNINGS[code] ?? code).join('；')}</p>}
        <pre className="mt-3 max-h-96 overflow-auto whitespace-pre-wrap break-words rounded bg-muted/30 p-3 text-sm">{doc.rawText || '未识别出文字，请检查原件是否为空白或画质过低。'}</pre>
        {doc.textExtraction?.pages.some(page => page.textLayer) && <details className="mt-3"><summary className="cursor-pointer text-sm">查看 PDF 原始文字层（可能与页面内容不一致）</summary><pre className="mt-2 max-h-80 overflow-auto whitespace-pre-wrap text-xs">{doc.textExtraction.pages.map(page => `第 ${page.pageNumber} 页\n${page.textLayer}`).join('\n\n')}</pre></details>}
      </section>}
      <div className="grid gap-6 lg:grid-cols-2">
        {/* 左侧：原文预览（PDF / 图片 / 文本） */}
        <PdfPreview documentId={id} filename={doc.filename} />

        {/* 右侧：字段列表 + 校验结果 */}
        <div className="space-y-6">
          {/* 提取字段 */}
          <div className="rounded-lg border">
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">提取字段</h2>
            </div>
            <div className="divide-y">
              {fields.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                  暂无提取字段
                </div>
              ) : (
                fields.map((field, idx) => {
                  const label = labelFor(field);
                  const dot = confidenceColor(field.confidence ?? 0);
                  return (
                    <div
                      key={`${field.fieldName ?? idx}-${idx}`}
                      className="flex items-center justify-between px-4 py-2.5"
                    >
                      <div className="flex items-center gap-2">
                        <span className={cn('inline-block h-2 w-2 rounded-full', DOT_COLOR[dot])} />
                        <span className="text-xs text-muted-foreground">{label}</span>
                      </div>
                      <div className="flex items-center gap-3">
                        <span className="text-sm font-medium">
                          {task ? <input aria-label={label} disabled={saving} className="w-40 rounded border px-2 py-1" value={edits[field.fieldName] ?? field.fieldValue} onChange={e => setEdits(prev => ({ ...prev, [field.fieldName]: e.target.value }))} /> : field.fieldValue || (
                            <span className="text-muted-foreground">（空）</span>
                          )}
                        </span>
                        <span className="text-xs tabular-nums text-muted-foreground">
                          {((field.confidence ?? 0) * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* 校验结果 */}
          <div className="rounded-lg border">
            <div className="border-b px-4 py-3">
              <h2 className="text-sm font-semibold">校验结果</h2>
            </div>
            <div className="divide-y">
              {validations.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-muted-foreground">
                  暂无校验结果
                </div>
              ) : (
                validations.map((v, idx) => {
                  const passed = v.passed ?? (v.status === 'passed' || v.status === 'success');
                  const rule = v.rule ?? v.message ?? `校验项 ${idx + 1}`;
                  const detail = v.detail ?? v.message ?? '';
                  return (
                    <div key={idx} className="flex items-start gap-3 px-4 py-3">
                      {passed ? (
                        <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-500" />
                      ) : (
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
                      )}
                      <div className="min-w-0 flex-1">
                        <div className="text-sm font-medium">{rule}</div>
                        {detail && (
                          <div className="mt-0.5 text-xs text-muted-foreground">{detail}</div>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>

      {/* 底部：处理时间线 */}
      <div className="rounded-lg border">
        <div className="border-b px-4 py-3">
          <h2 className="text-sm font-semibold">处理时间线</h2>
        </div>
        <div className="p-4">
          {timeline.length === 0 ? (
            <div className="text-center text-xs text-muted-foreground">暂无时间线数据</div>
          ) : (
            <div className="flex flex-col gap-4 sm:flex-row sm:items-center">
              {timeline.map((step, idx) => {
                const status = step.status ?? 'pending';
                return (
                  <div key={idx} className="flex items-center gap-2">
                    {TIMELINE_ICON[status] ?? TIMELINE_ICON.pending}
                    <div>
                      <div className="text-sm font-medium">{step.step}</div>
                      <div className="text-xs text-muted-foreground">{formatTime(step.time)}</div>
                    </div>
                    {idx < timeline.length - 1 && (
                      <div className="ml-2 hidden h-px w-8 bg-border sm:block" />
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
