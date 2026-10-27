'use client';
import { useState, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Upload, FileText, X, CheckCircle2, AlertCircle, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { uploadDocument } from '@/lib/api';

interface UploadItem {
  file: File;
  status: 'pending' | 'uploading' | 'done' | 'error';
  progress: number;
  error?: string;
}

export default function UploadPage() {
  const router = useRouter();
  const [items, setItems] = useState<UploadItem[]>([]);
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const addFiles = useCallback((files: FileList | null) => {
    if (!files) return;
    const next = Array.from(files).map((file) => ({
      file,
      status: 'pending' as const,
      progress: 0,
    }));
    setItems((prev) => [...prev, ...next]);
  }, []);

  const removeItem = (idx: number) => {
    setItems((prev) => prev.filter((_, i) => i !== idx));
  };

  // 单个文件上传，更新对应 item 的状态与进度
  const uploadOne = async (idx: number) => {
    setItems((prev) =>
      prev.map((it, i) => (i === idx ? { ...it, status: 'uploading' as const, progress: 0 } : it)),
    );
    try {
      await uploadDocument([items[idx].file], (pct) => {
        setItems((prev) =>
          prev.map((it, i) => (i === idx ? { ...it, progress: pct } : it)),
        );
      });
      setItems((prev) =>
        prev.map((it, i) => (i === idx ? { ...it, status: 'done' as const, progress: 100 } : it)),
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '上传失败';
      setItems((prev) =>
        prev.map((it, i) => (i === idx ? { ...it, status: 'error' as const, error: msg } : it)),
      );
      return false;
    }
  };

  // 点击「开始上传」：依次上传所有 pending 文件，全部成功后跳转
  const handleUploadAll = async () => {
    if (items.length === 0 || uploading) return;
    setUploading(true);
    setGlobalError(null);
    let allOk = true;
    for (let i = 0; i < items.length; i++) {
      if (items[i].status === 'pending' || items[i].status === 'error') {
        const ok = await uploadOne(i);
        if (!ok) allOk = false;
      }
    }
    setUploading(false);
    if (allOk) {
      // 全部成功，短暂延迟后跳转到文档列表
      setTimeout(() => router.push('/documents'), 600);
    } else {
      setGlobalError('部分文件上传失败，请查看状态后重试');
    }
  };

  const hasPending = items.some((it) => it.status === 'pending' || it.status === 'error');
  const allDone = items.length > 0 && items.every((it) => it.status === 'done');

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight">上传文档</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          支持 PDF、XML、PNG、JPG、WebP、BMP、TIFF，单个文件限 10MB；PDF/多帧图片最多 10 页。PDF 和图片可识别文字，结果需人工复核；不提供税务验真。
        </p>
      </div>

      {/* 拖拽上传区 */}
      <div
        className={cn(
          'flex min-h-[200px] cursor-pointer flex-col items-center justify-center rounded-lg border-2 border-dashed p-8 text-center transition-colors',
          dragging
            ? 'border-primary bg-primary/5'
            : 'border-muted-foreground/25 hover:border-foreground/40',
        )}
        onClick={() => inputRef.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          addFiles(e.dataTransfer.files);
        }}
      >
        <Upload className="h-10 w-10 text-muted-foreground" />
        <p className="mt-3 text-sm font-medium">拖拽文件到此处，或点击选择</p>
        <p className="mt-1 text-xs text-muted-foreground">支持 PDF、XML 和常见图片；加密 PDF 请解密后上传</p>
        <input
          ref={inputRef}
          type="file"
          multiple
          accept=".pdf,.xml,.png,.jpg,.jpeg,.webp,.bmp,.tif,.tiff"
          className="hidden"
          onChange={(e) => addFiles(e.target.files)}
        />
      </div>

      {/* 全局错误提示 */}
      {globalError && (
        <div className="flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/5 p-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 shrink-0" />
          <span>{globalError}</span>
        </div>
      )}

      {/* 全部完成提示 */}
      {allDone && !uploading && (
        <div className="flex items-center gap-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 text-sm text-emerald-700 dark:bg-emerald-950/30 dark:text-emerald-400">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>全部文件上传成功，正在跳转到文档列表...</span>
        </div>
      )}

      {/* 已选文件列表 */}
      {items.length > 0 && (
        <div>
          <h2 className="mb-3 text-sm font-semibold">已选文件（{items.length}）</h2>
          <div className="overflow-hidden rounded-lg border">
            <table className="w-full text-sm">
              <thead className="bg-muted/50">
                <tr className="text-left">
                  <th className="px-4 py-2.5 font-medium">文件名</th>
                  <th className="px-4 py-2.5 font-medium">大小</th>
                  <th className="px-4 py-2.5 font-medium">状态</th>
                  <th className="px-4 py-2.5 font-medium text-right">操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item, idx) => (
                  <tr key={idx} className="border-t">
                    <td className="px-4 py-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{item.file.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">
                      {(item.file.size / 1024).toFixed(1)} KB
                    </td>
                    <td className="px-4 py-2.5">
                      {item.status === 'pending' && (
                        <span className="text-muted-foreground">等待中</span>
                      )}
                      {item.status === 'uploading' && (
                        <span className="flex items-center gap-1.5 text-primary">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          上传中 {item.progress}%
                        </span>
                      )}
                      {item.status === 'done' && (
                        <span className="flex items-center gap-1.5 text-emerald-600">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          完成
                        </span>
                      )}
                      {item.status === 'error' && (
                        <span className="flex items-center gap-1.5 text-destructive">
                          <AlertCircle className="h-3.5 w-3.5" />
                          {item.error ?? '失败'}
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      <button
                        onClick={() => removeItem(idx)}
                        disabled={uploading}
                        className="text-muted-foreground hover:text-foreground disabled:opacity-50"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-4 flex gap-3">
            <button
              onClick={handleUploadAll}
              disabled={!hasPending || uploading}
              className="inline-flex items-center gap-1.5 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 disabled:opacity-50"
            >
              {uploading && <Loader2 className="h-4 w-4 animate-spin" />}
              {uploading ? '上传中...' : '开始上传'}
            </button>
            <button
              onClick={() => setItems([])}
              disabled={uploading}
              className="inline-flex items-center rounded-md border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent disabled:opacity-50"
            >
              清空
            </button>
            <Link
              href="/documents"
              className="inline-flex items-center rounded-md border bg-background px-4 py-2 text-sm font-medium transition-colors hover:bg-accent"
            >
              查看文档列表
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
