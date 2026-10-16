import { Injectable, BadRequestException, UnauthorizedException, ForbiddenException, NotFoundException, ConflictException } from '@nestjs/common';
import { randomBytes, createHash, scrypt, timingSafeEqual } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import { saasEnabled, tenantContext } from './context';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const derive = (password: string, salt: string): Promise<Buffer> => new Promise((resolve, reject) =>
  scrypt(password, salt, 64, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
const roles = ['ADMIN', 'REVIEWER', 'UPLOADER', 'VIEWER'];
const selectUser = { id: true, email: true, name: true } as const;

@Injectable()
export class SaasService {
  private attempts = new Map<string, { count: number; until: number }>();
  constructor(private readonly prisma: PrismaService) {}
  private text(value: unknown, name: string, max = 120): string {
    if (typeof value !== 'string' || !value.trim() || value.length > max) throw new BadRequestException(`无效 ${name}`);
    return value.trim();
  }
  private credentials(body: any) {
    const email = this.text(body?.email, 'email', 254).toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BadRequestException('无效邮箱');
    if (typeof body?.password !== 'string' || body.password.length < 12 || body.password.length > 128) throw new BadRequestException('密码长度为 12–128 字符');
    return { email, password: body.password };
  }
  private actor() {
    const context = tenantContext.getStore();
    if (!context?.userId) throw new UnauthorizedException();
    return context;
  }
  private admin() {
    const actor = this.actor();
    if (!actor.organizationId || !['OWNER', 'ADMIN'].includes(actor.role)) throw new ForbiddenException('需要组织管理员权限');
    return actor;
  }
  async middleware(req: any, res: any, next: () => void) {
    let path: string;
    try { path = decodeURIComponent(req.path).replace(/\/+$/, '').toLowerCase(); }
    catch { throw new BadRequestException('无效路径'); }
    if (!saasEnabled()) {
      if (path.startsWith('/api/v1/saas')) throw new NotFoundException('SaaS 模式未启用');
      return next();
    }
    if (!['GET', 'HEAD', 'OPTIONS'].includes(req.method) && req.headers.origin) {
      const origins = (process.env.WEB_URL ?? 'http://localhost:3001').split(',').map(value => value.trim());
      if (!origins.includes(req.headers.origin)) throw new ForbiddenException('不允许跨站提交');
    }
    const publicAuth = ['/api/v1/saas/auth/register', '/api/v1/saas/auth/login'].includes(path);
    if (publicAuth && req.method === 'POST') {
      const key = String(req.ip); const now = Date.now();
      if (this.attempts.size >= 10000) {
        for (const [key, value] of this.attempts) if (value.until <= now) this.attempts.delete(key);
        if (this.attempts.size >= 10000 && !this.attempts.has(key)) { res.status(429).json({ message: '登录请求过多，请稍后重试' }); return; }
      }
      let rate = this.attempts.get(key);
      if (!rate || rate.until <= now) { rate = { count: 0, until: now + 15 * 60 * 1000 }; this.attempts.set(key, rate); }
      if (++rate.count > 30) { res.status(429).json({ message: '登录请求过多，请稍后重试' }); return; }
      return next();
    }
    const raw = String(req.headers.cookie ?? '').split(';').map((v: string) => v.trim()).find((v: string) => v.startsWith('invoiceflow_session='))?.slice(20);
    if (!raw || !/^[a-f0-9]{64}$/.test(raw)) throw new UnauthorizedException('请登录');
    const session = await this.prisma.session.findUnique({ where: { tokenHash: hash(raw) }, include: { user: true } });
    if (!session || session.expiresAt <= new Date() || session.user.disabled) throw new UnauthorizedException('登录已失效');
    req.saasUserId = session.userId; req.sessionHash = session.tokenHash;
    const requested = req.headers['x-organization-id'];
    let organizationId = '', role = '';
    if (requested !== undefined) {
      if (typeof requested !== 'string' || requested.length > 100) throw new ForbiddenException('无效组织');
      const member = await this.prisma.membership.findUnique({ where: { organizationId_userId: { organizationId: requested, userId: session.userId } } });
      if (!member?.active) throw new ForbiddenException('不是该组织的有效成员');
      organizationId = requested; role = member.role;
    }
    const business = /^\/api\/v1\/(documents|review)(\/|$)/.test(path);
    if (business && !organizationId) throw new ForbiddenException('请选择组织');
    if (business && !['GET', 'HEAD'].includes(req.method)) {
      const allowed = req.method === 'DELETE' ? ['OWNER', 'ADMIN'] : path.startsWith('/api/v1/review') || path.endsWith('/validate') ? ['OWNER', 'ADMIN', 'REVIEWER'] : ['OWNER', 'ADMIN', 'REVIEWER', 'UPLOADER'];
      if (!allowed.includes(role)) throw new ForbiddenException('当前角色无操作权限');
    }
    tenantContext.run({ userId: session.userId, organizationId, role }, next);
  }
  private async session(userId: string, res: any) {
    const token = randomBytes(32).toString('hex');
    const age = 7 * 24 * 60 * 60 * 1000;
    await this.prisma.session.create({ data: { userId, tokenHash: hash(token), expiresAt: new Date(Date.now() + age) } });
    res.cookie('invoiceflow_session', token, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax', path: '/', maxAge: age });
  }
  async register(body: any, res: any) {
    if (process.env.ALLOW_REGISTRATION !== 'true') throw new ForbiddenException('当前未开放注册');
    const { email, password } = this.credentials(body);
    const name = this.text(body?.name, 'name');
    const salt = randomBytes(16).toString('hex'); const passwordHash = salt + ':' + (await derive(password, salt)).toString('hex');
    let user;
    try { user = await this.prisma.user.create({ data: { email, name, passwordHash }, select: selectUser }); }
    catch (error: any) { if (error.code === 'P2002') throw new ConflictException('无法注册该邮箱'); throw error; }
    await this.session(user.id, res); return user;
  }
  async login(body: any, res: any) {
    const { email, password } = this.credentials(body);
    const user = await this.prisma.user.findUnique({ where: { email } });
    const [salt, stored] = (user?.passwordHash ?? '00000000000000000000000000000000:' + '0'.repeat(128)).split(':');
    const key = await derive(password, salt); const expected = Buffer.from(stored, 'hex');
    if (!user || user.disabled || key.length !== expected.length || !timingSafeEqual(key, expected)) throw new UnauthorizedException('邮箱或密码错误');
    await this.session(user.id, res); return { id: user.id, email: user.email, name: user.name };
  }
  async logout(req: any, res: any) {
    await this.prisma.session.deleteMany({ where: { userId: req.saasUserId, tokenHash: req.sessionHash } });
    res.clearCookie('invoiceflow_session', { path: '/', httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'lax' }); return { success: true };
  }
  async me() {
    const { userId } = this.actor();
    const [user, memberships] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: userId }, select: selectUser }),
      this.prisma.membership.findMany({ where: { userId, active: true }, include: { organization: true } }),
    ]);
    return { user, memberships };
  }
  async createOrganization(body: any) {
    const { userId } = this.actor(); const name = this.text(body?.name, 'organization name');
    return this.prisma.$transaction(async tx => {
      if (await tx.membership.count({ where: { userId, role: 'OWNER' } }) >= 10) throw new ForbiddenException('最多创建 10 个组织');
      const org = await tx.organization.create({ data: { name, memberships: { create: { userId, role: 'OWNER' } } } });
      await tx.auditEvent.create({ data: { organizationId: org.id, actorId: userId, action: 'organization.create', resourceId: org.id, detail: JSON.stringify({ name }) } });
      return org;
    });
  }
  async members() {
    const actor = this.admin();
    return this.prisma.membership.findMany({ where: { organizationId: actor.organizationId }, include: { user: { select: selectUser } }, orderBy: { createdAt: 'asc' } });
  }
  async addMember(body: any) {
    const actor = this.admin(); const userId = this.text(body?.userId, 'user id', 100); const role = this.text(body?.role, 'role');
    if (!roles.includes(role)) throw new BadRequestException('无效角色');
    return this.prisma.$transaction(async tx => {
      const org = await tx.organization.update({ where: { id: actor.organizationId }, data: { updatedAt: new Date() } });
      const target = await tx.user.findUnique({ where: { id: userId } });
      if (!target || target.disabled) throw new NotFoundException('用户不存在');
      const existing = await tx.membership.findUnique({ where: { organizationId_userId: { organizationId: org.id, userId } } });
      if (existing?.active) throw new ConflictException('用户已是成员');
      if (await tx.membership.count({ where: { organizationId: org.id, active: true } }) >= org.memberLimit) throw new ForbiddenException('成员席位已用完');
      const member = await tx.membership.upsert({ where: { organizationId_userId: { organizationId: org.id, userId } }, create: { userId, organizationId: org.id, role }, update: { role, active: true } });
      await tx.auditEvent.create({ data: { organizationId: org.id, actorId: actor.userId, action: 'member.add', resourceId: member.id, detail: JSON.stringify({ userId, role }) } });
      return member;
    });
  }
  async updateMember(id: string, body: any) {
    const actor = this.admin();
    if (body?.role !== undefined && !roles.includes(body.role)) throw new BadRequestException('无效角色');
    if (body?.active !== undefined && typeof body.active !== 'boolean') throw new BadRequestException('无效成员状态');
    return this.prisma.$transaction(async tx => {
      const org = await tx.organization.update({ where: { id: actor.organizationId }, data: { updatedAt: new Date() } });
      const member = await tx.membership.findFirst({ where: { id, organizationId: actor.organizationId } });
      if (!member) throw new NotFoundException('成员不存在');
      if (member.role === 'OWNER' || member.userId === actor.userId) throw new ForbiddenException('不能修改所有者或自身权限');
      if (body.active === true && !member.active && await tx.membership.count({ where: { organizationId: org.id, active: true } }) >= org.memberLimit) throw new ForbiddenException('成员席位已用完');
      const updated = await tx.membership.update({ where: { id }, data: { role: body.role, active: body.active } });
      await tx.auditEvent.create({ data: { organizationId: actor.organizationId, actorId: actor.userId, action: 'member.update', resourceId: id, detail: JSON.stringify({ before: { role: member.role, active: member.active }, after: { role: updated.role, active: updated.active } }) } });
      return updated;
    });
  }
  async usage() {
    const actor = this.actor(); if (!actor.organizationId) throw new ForbiddenException('请选择组织');
    const [organization, documents, members] = await Promise.all([
      this.prisma.organization.findUnique({ where: { id: actor.organizationId } }),
      this.prisma.document.aggregate({ where: { organizationId: actor.organizationId }, _count: true, _sum: { fileSize: true } }),
      this.prisma.membership.count({ where: { organizationId: actor.organizationId, active: true } }),
    ]);
    return { organization, savedDocuments: documents._count, storageBytes: documents._sum.fileSize ?? 0, activeMembers: members, billing: 'not_connected' };
  }
  async audit() { const actor = this.admin(); return this.prisma.auditEvent.findMany({ where: { organizationId: actor.organizationId }, orderBy: { createdAt: 'desc' }, take: 100 }); }
}
