'use client';
import { useEffect, useRef, useState } from 'react';
import * as pdfjsLib from 'pdfjs-dist';
import { FileText, AlertTriangle, Loader2 } from 'lucide-react';
import { getDocumentFile } from '@/lib/api';

/**
 * PDF.js worker 配置
 * 使用 CDN 托管的 worker（与 package.json 中 pdfjs-dist 版本锁定一致），
 * 避免 webpack/Next.js 对 worker chunk 的路径解析问题。
 * 生产环境可把 worker 放到 /public 下自建托管。
 */
const PDFJS_VERSION = '4.10.38';
pdfjsLib.GlobalWorkerOptions.workerSrc = `https://cdn.jsdelivr.net/npm/pdfjs-dist@${PDFJS_VERSION}/build/pdf.worker.min.mjs`;

interface PdfPreviewProps {
  documentId: string;
  filename?: string;
}

type PreviewState =
  | { status: 'loading' }
  | { status: 'pdf'; pageCount: number }
  | { status: 'image'; url: string }
  | { status: 'text'; content: string }
  | { status: 'error'; message: string };

/**
 * 文档原文预览组件
 * - PDF → pdfjs-dist 逐页渲染到 canvas
 * - 图片（jpg/png）→ <img>
 * - XML / 文本 → <pre> 原文
 */
export default function PdfPreview({ documentId, filename }: PdfPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<PreviewState>({ status: 'loading' });
  // 保存 pdf 文档引用，卸载时销毁释放内存
  const pdfDocRef = useRef<pdfjsLib.PDFDocumentProxy | null>(null);

  useEffect(() => {
    let cancelled = false;

    const renderPdf = async (arrayBuffer: ArrayBuffer) => {
      try {
        const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
        const pdf = await loadingTask.promise;
        if (cancelled) {
          await pdf.destroy();
          return;
        }
        pdfDocRef.current = pdf;
        setState({ status: 'pdf', pageCount: pdf.numPages });

        // 逐页渲染到 canvas
        for (let i = 1; i <= pdf.numPages; i++) {
          if (cancelled) break;
          const page = await pdf.getPage(i);
          const scale = 1.2;
          const viewport = page.getViewport({ scale });

          const canvas = document.createElement('canvas');
          canvas.style.display = 'block';
          canvas.style.marginBottom = '12px';
          canvas.style.boxShadow = '0 1px 3px rgba(0,0,0,0.12)';
          const ctx = canvas.getContext('2d');
          if (!ctx) continue;

          canvas.width = viewport.width;
          canvas.height = viewport.height;

          await page.render({ canvasContext: ctx, viewport }).promise;
          if (!cancelled && containerRef.current) {
            containerRef.current.appendChild(canvas);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setState({
            status: 'error',
            message: err instanceof Error ? err.message : 'PDF 渲染失败',
          });
        }
      }
    };

    const load = async () => {
      try {
        const { blob, mimeType } = await getDocumentFile(documentId);
        if (cancelled) return;

        const mime = mimeType.toLowerCase();

        if (mime.includes('pdf')) {
          const buf = await blob.arrayBuffer();
          await renderPdf(buf);
        } else if (mime.startsWith('image/')) {
          const url = URL.createObjectURL(blob);
          setState({ status: 'image', url });
        } else {
          // XML / OFD / 文本 → 显示原文
          const text = await blob.text();
          setState({ status: 'text', content: text });
        }
      } catch (err) {
        if (!cancelled) {
          setState({
            status: 'error',
            message: err instanceof Error ? err.message : '文件加载失败',
          });
        }
      }
    };

    load();

    return () => {
      cancelled = true;
      // 释放 blob URL（图片场景）
      setState((prev) => {
        if (prev.status === 'image') URL.revokeObjectURL(prev.url);
        return prev;
      });
      // 销毁 pdf 文档
      if (pdfDocRef.current) {
        pdfDocRef.current.destroy().catch(() => {});
        pdfDocRef.current = null;
      }
    };
  }, [documentId]);

  return (
    <div className="flex h-full min-h-[500px] flex-col overflow-hidden rounded-lg border bg-muted/20">
      {/* 标题栏 */}
      <div className="flex items-center justify-between border-b bg-background/80 px-4 py-2.5">
        <div className="flex items-center gap-2">
          <FileText className="h-4 w-4 text-muted-foreground" />
          <span className="text-sm font-medium">原文预览</span>
        </div>
        {state.status === 'pdf' && (
          <span className="text-xs text-muted-foreground">{state.pageCount} 页</span>
        )}
      </div>

      {/* 内容区 */}
      <div className="flex-1 overflow-auto p-4">
        {state.status === 'loading' && (
          <div className="flex h-full min-h-[300px] items-center justify-center text-muted-foreground">
            <div className="inline-flex items-center gap-2">
              <Loader2 className="h-4 w-4 animate-spin" />
              加载中...
            </div>
          </div>
        )}

        {state.status === 'error' && (
          <div className="flex h-full min-h-[300px] flex-col items-center justify-center gap-2 text-center">
            <AlertTriangle className="h-10 w-10 text-amber-500" />
            <p className="text-sm font-medium">预览失败</p>
            <p className="text-xs text-muted-foreground">{state.message}</p>
          </div>
        )}

        {state.status === 'image' && (
          <div className="flex justify-center">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={state.url} alt={filename ?? 'preview'} className="max-w-full shadow-sm" />
          </div>
        )}

        {state.status === 'text' && (
          <pre className="max-h-full overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/40 p-3 text-xs text-foreground/90">
            {state.content}
          </pre>
        )}

        {/* PDF canvas 容器：renderPdf 会把 canvas 直接 append 到这里 */}
        {state.status === 'pdf' && (
          <div ref={containerRef} className="flex flex-col items-center" />
        )}
      </div>
    </div>
  );
}
