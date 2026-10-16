'use client';
import { useState } from 'react';
import { api } from '@/lib/api';
export default function LoginPage() {
  const [register, setRegister] = useState(false); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  return <div className="mx-auto mt-16 max-w-md rounded-2xl border bg-white p-8 shadow-sm"><a href="/" className="text-xl font-bold">InvoiceFlow</a><h1 className="mt-7 text-2xl font-semibold">{register ? '创建账号' : '登录工作空间'}</h1><p className="mt-2 text-sm text-slate-500">在团队内上传、提取与复核多国财务文档。</p>
    <form className="mt-6 space-y-4" onSubmit={async e => { e.preventDefault(); setBusy(true); setError(''); const fields = Object.fromEntries(new FormData(e.currentTarget)); sessionStorage.removeItem('invoiceflow.organization'); try { await api.post('/saas/auth/' + (register ? 'register' : 'login'), fields); window.location.assign('/workspace'); } catch (err: any) { setError(err.response?.data?.message ?? '操作失败，请重试'); } finally { setBusy(false); } }}>
      {register && <label className="block text-sm">姓名<input name="name" required maxLength={120} className="mt-1 w-full rounded border p-2" autoComplete="name" /></label>}
      <label className="block text-sm">邮箱<input name="email" type="email" required className="mt-1 w-full rounded border p-2" autoComplete="email" /></label>
      <label className="block text-sm">密码<input name="password" type="password" required minLength={12} maxLength={128} className="mt-1 w-full rounded border p-2" autoComplete={register ? 'new-password' : 'current-password'} /></label>
      {error && <p role="alert" className="text-sm text-red-600">{error}</p>}<button disabled={busy} className="w-full rounded bg-blue-600 p-2.5 text-white disabled:opacity-50">{busy ? '请稍候…' : register ? '创建账号' : '登录'}</button>
    </form><button className="mt-5 text-sm text-blue-700" onClick={() => { setRegister(!register); setError(''); }}>{register ? '已有账号？登录' : '新用户？创建账号'}</button>
  </div>;
}
