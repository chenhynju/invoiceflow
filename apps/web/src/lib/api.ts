import axios from 'axios';

/**
 * InvoiceFlow 前端 API 客户端
 * baseURL 优先取环境变量 NEXT_PUBLIC_API_URL，默认指向本地 API 服务
 * 后端有全局前缀 /api/v1，统一在此拼接，避免每个调用重复写
 */
const API_BASE = (process.env.NEXT_PUBLIC_API_URL || '').replace(/\/$/, '');
export const api = axios.create({
  baseURL: `${API_BASE}/api/v1`,
  withCredentials: true,
});
api.interceptors.request.use(config => {
  if (typeof window !== 'undefined') {
    const global = config.url === '/saas/me' || config.url === '/saas/organizations' || config.url?.startsWith('/saas/auth/');
    const id = window.sessionStorage.getItem('invoiceflow.organization');
    if (!global && id) config.headers.set('x-organization-id', id);
  }
  return config;
});

api.interceptors.response.use(
  (res) => res,
  (err) => {
    // 统一处理 401，后续接入鉴权时在此清除登录态
    if (err.response?.status === 401 && typeof window !== 'undefined' && window.location.pathname !== '/login') {
      window.location.href = '/login';
    }
    return Promise.reject(err);
  },
);

/* ----------------- 文档相关接口 ----------------- */

/** 上传发票 / 业务文档（支持多文件） */
export async function uploadDocument(files: File[], onProgress?: (pct: number) => void) {
  const form = new FormData();
  // 后端约定的 multipart 字段名为 'file'（单数）
  files.forEach((f) => form.append('file', f));
  const { data } = await api.post('/documents/upload', form, {
    headers: { 'Content-Type': 'multipart/form-data' },
    onUploadProgress: (e) => {
      if (onProgress && e.total) {
        onProgress(Math.round((e.loaded / e.total) * 100));
      }
    },
  });
  return data;
}

/** 获取文档列表 */
export async function getDocuments(params?: { status?: string; page?: number; limit?: number }) {
  const { data } = await api.get('/documents', { params: { ...params, pageSize: params?.limit } });
  return data;
}

/** 获取单个文档详情（含提取字段、校验结果、处理时间线） */
export async function getDocument(id: string) {
  const { data } = await api.get(`/documents/${id}`);
  return data;
}

/** 获取复核队列（按优先级排序的失败 / 低置信度文档） */
export async function getReviewQueue() {
  const { data } = await api.get('/review/queue');
  return data;
}

/** 获取文档原始文件（用于预览渲染），返回 Blob 与 MIME 类型 */
export async function getDocumentFile(id: string): Promise<{ blob: Blob; mimeType: string }> {
  const { data, headers } = await api.get(`/documents/${id}/file`, { responseType: 'blob' });
  return { blob: data, mimeType: headers['content-type'] || data.type || '' };
}

/** 提交复核结果（人工修正字段、通过 / 驳回）
 *  使用 PATCH /review/:taskId，payload 包含 { resolution, assignedTo }
 */
export async function submitReview(taskId: string, payload: { resolution: string; assignedTo?: string }) {
  const { data } = await api.patch(`/review/${taskId}`, payload);
  return data;
}
