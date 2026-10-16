import './globals.css';
import type { Metadata } from 'next';
import { Inter } from 'next/font/google';
import Link from 'next/link';
import { SaasShell } from '@/components/saas-shell';

const inter = Inter({ subsets: ['latin'], variable: '--font-sans' });

export const metadata: Metadata = {
  title: 'InvoiceFlow',
  description: '发票与业务文档智能提取系统',
};

// 顶部导航栏链接
const NAV_LINKS = [
  { href: '/upload', label: '上传' },
  { href: '/documents', label: '文档' },
  { href: '/review', label: '复核队列' },
  { href: '/metrics', label: '指标' },
];

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN" className={inter.variable}>
      <body className="min-h-screen bg-background font-sans antialiased">
        {process.env.SAAS_ENABLED === 'true' ? <SaasShell>{children}</SaasShell> : <>
        <header className="sticky top-0 z-50 w-full border-b bg-background/95 backdrop-blur">
          <div className="container flex h-14 items-center justify-between">
            <Link href="/" className="flex items-center gap-2">
              <span className="text-lg font-bold tracking-tight">InvoiceFlow</span>
            </Link>
            <nav className="flex items-center gap-1">
              {NAV_LINKS.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  {link.label}
                </Link>
              ))}
            </nav>
          </div>
        </header>
        <main className="container py-6">{children}</main>
        </>}
      </body>
    </html>
  );
}
