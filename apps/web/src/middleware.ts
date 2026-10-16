import { NextRequest, NextResponse } from 'next/server';

export function middleware(request: NextRequest) {
  const user = process.env.ACCESS_USERNAME;
  const password = process.env.ACCESS_PASSWORD;
  const saas = process.env.SAAS_ENABLED === 'true';
  if (process.env.NODE_ENV === 'production' && (!process.env.API_ACCESS_KEY || (!saas && (!user || !password)))) {
    return new NextResponse('Service access is not configured', { status: 503 });
  }
  if (!saas && user && password) {
    const auth = request.headers.get('authorization');
    let valid = false;
    try { valid = auth?.startsWith('Basic ') === true && atob(auth.slice(6)) === user + ':' + password; } catch {}
    if (!valid) return new NextResponse('Authentication required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="InvoiceFlow", charset="UTF-8"', 'Cache-Control': 'no-store' } });
  }
  if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) {
    const origin = request.headers.get('origin');
    let validOrigin = true;
    try { if (origin) validOrigin = new URL(origin).host === request.headers.get('host'); }
    catch { validOrigin = false; }
    if (!validOrigin) {
      return new NextResponse('Cross-origin writes are forbidden', { status: 403 });
    }
  }
  const headers = new Headers(request.headers);
  headers.delete('x-api-key');
  if (process.env.API_ACCESS_KEY) headers.set('x-api-key', process.env.API_ACCESS_KEY);
  const response = NextResponse.next({ request: { headers } });
  response.headers.set('Cache-Control', 'private, no-store');
  return response;
}
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
