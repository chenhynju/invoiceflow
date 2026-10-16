import { AsyncLocalStorage } from 'node:async_hooks';
import { ForbiddenException } from '@nestjs/common';

export interface TenantContext { userId: string; organizationId: string; role: string }
export const tenantContext = new AsyncLocalStorage<TenantContext>();
export const saasEnabled = () => process.env.SAAS_ENABLED === 'true';
export function organizationId(): string {
  if (!saasEnabled()) return 'legacy';
  const id = tenantContext.getStore()?.organizationId;
  if (!id) throw new ForbiddenException('请选择有权限的组织');
  return id;
}
export const documentWhere = <T extends object>(where: T) => ({ ...where, organizationId: organizationId() });
export const reviewWhere = <T extends object>(where: T) => ({ ...where, document: { organizationId: organizationId() } });
