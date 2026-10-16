'use client';
import { createContext, useContext, useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { api } from '@/lib/api';

interface Membership { id: string; role: string; organizationId: string; organization: { id: string; name: string } }
interface Account { user: { id: string; name: string; email: string }; memberships: Membership[] }
const Context = createContext<{ account: Account | null; current?: Membership; switchOrganization: (id: string) => void }>({ account: null, switchOrganization: () => {} });
export const useSaas = () => useContext(Context);
const links = [['/workspace', '组织工作台'], ['/upload', '上传票据'], ['/documents', '票据文档'], ['/review', '人工复核'], ['/metrics', '提取指标']];

export function SaasShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname(); const [account, setAccount] = useState<Account | null>(null); const [selected, setSelected] = useState(''); const [error, setError] = useState('');
  useEffect(() => {
    if (pathname === '/login') return;
    let cancelled = false;
    api.get('/saas/me').then(({ data }) => {
      if (cancelled) return;
      const saved = sessionStorage.getItem('invoiceflow.organization');
      const id = data.memberships.find((m: Membership) => m.organizationId === saved)?.organizationId ?? data.memberships[0]?.organizationId ?? '';
      if (id) sessionStorage.setItem('invoiceflow.organization', id); else sessionStorage.removeItem('invoiceflow.organization');
      setSelected(id); setAccount(data);
    }).catch(() => { if (!cancelled) setError('无法读取账号，请重新登录。'); });
    return () => { cancelled = true; };
  }, [pathname]);
  const switchOrganization = (id: string) => { sessionStorage.setItem('invoiceflow.organization', id); window.location.assign('/workspace'); };
  if (pathname === '/login') return <main className="min-h-screen bg-slate-50 p-6">{children}</main>;
  if (!account) return <main className="p-12">{error || '正在加载工作空间…'}</main>;
  const current = account.memberships.find(m => m.organizationId === selected);
  return <Context.Provider value={{ account, current, switchOrganization }}>
    <div className="min-h-screen bg-slate-50 md:flex">
      <aside className="border-r bg-slate-950 p-6 text-slate-100 md:sticky md:top-0 md:h-screen md:w-60 md:shrink-0">
        <a href="/workspace" className="text-xl font-bold">InvoiceFlow</a><p className="mt-1 text-xs text-slate-400">团队财务文档工作空间</p>
        <label className="mt-8 block text-xs text-slate-400" htmlFor="organization">当前组织</label>
        <select id="organization" aria-label="当前组织" className="mt-2 w-full rounded bg-slate-800 p-2 text-sm" value={selected} onChange={e => switchOrganization(e.target.value)}>
          {!selected && <option value="">尚未创建组织</option>}{account.memberships.map(m => <option key={m.id} value={m.organizationId}>{m.organization.name}</option>)}
        </select>
        <nav className="mt-6 flex flex-wrap gap-2 md:flex-col">{links.filter(([href]) => href !== '/upload' || current?.role !== 'VIEWER').map(([href, label]) => <a key={href} href={href} className={`rounded px-3 py-2 text-sm ${pathname.startsWith(href) ? 'bg-blue-600 text-white' : 'text-slate-300 hover:bg-slate-800'}`}>{label}</a>)}</nav>
      </aside>
      <div className="min-w-0 flex-1"><header className="flex flex-wrap items-center justify-between gap-3 border-b bg-white px-8 py-4"><div><strong>{current?.organization.name ?? '欢迎加入 InvoiceFlow'}</strong><span className="ml-3 text-xs text-slate-500">{current?.role}</span></div><div className="flex items-center gap-4 text-sm"><span>{account.user.name}</span><button onClick={async () => { await api.post('/saas/auth/logout'); sessionStorage.removeItem('invoiceflow.organization'); window.location.assign('/login'); }} className="text-slate-500">退出登录</button></div></header>
        <main className="mx-auto max-w-7xl p-5 md:p-8">{!current && pathname !== '/workspace' ? <a href="/workspace">请先创建组织或让管理员添加你的账号。</a> : current?.role === 'VIEWER' && pathname === '/upload' ? <p>当前角色只能查看票据，请联系组织管理员申请上传权限。</p> : children}</main>
      </div>
    </div>
  </Context.Provider>;
}
