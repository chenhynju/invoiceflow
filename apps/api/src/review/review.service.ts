import { documentWhere, reviewWhere, organizationId, saasEnabled, tenantContext } from '../saas/context';
import { Injectable, BadRequestException, NotFoundException, ConflictException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class ReviewService {
  constructor(private readonly prisma: PrismaService) {}
  async getQueue() {
    const order: Record<string, number> = { high: 0, medium: 1, low: 2 };
    const tasks = await this.prisma.reviewTask.findMany({ where: reviewWhere({ status: 'pending' }), include: { document: { include: { fields: { where: { fieldName: { in: ['vendor_name', 'total', 'currency'] } } } } } }, orderBy: { createdAt: 'asc' } });
    return tasks.sort((a, b) => (order[a.priority] ?? 9) - (order[b.priority] ?? 9));
  }
  async getById(id: string) {
    const task = await this.prisma.reviewTask.findUnique({ where: reviewWhere({ id }), include: { document: { include: { fields: true, lineItems: true, validationResults: true } }, corrections: true } });
    if (!task) throw new NotFoundException('复核任务不存在');
    return task;
  }
  async resolve(id: string, resolution: string, assignedTo?: string) {
    if (saasEnabled()) assignedTo = tenantContext.getStore()!.userId;
    if (!['approved', 'corrected', 'rejected'].includes(resolution)) throw new BadRequestException('无效复核结果');
    return this.prisma.$transaction(async tx => {
      const task = await tx.reviewTask.findUnique({ where: reviewWhere({ id }), include: { corrections: true } });
      if (!task) throw new NotFoundException('复核任务不存在');
      if (task.status !== 'pending') throw new ConflictException('任务已结束');
      if (resolution === 'corrected' && !task.corrections.length) throw new BadRequestException('请先保存字段修正');
      const document = await tx.document.updateMany({ where: documentWhere({ id: task.documentId, status: 'needs_review' }), data: { status: resolution === 'rejected' ? 'rejected' : 'approved' } });
      if (!document.count) throw new ConflictException('文档状态已改变，请刷新后重试');
      const claimed = await tx.reviewTask.updateMany({ where: reviewWhere({ id, status: 'pending' }), data: { status: 'resolved', resolution, assignedTo, resolvedAt: new Date() } });
      if (!claimed.count) throw new ConflictException('任务已结束');
      await tx.processingLog.create({ data: { documentId: task.documentId, stage: 'review', status: 'success', metadata: JSON.stringify({ resolution, assignedTo }) } });
      if (saasEnabled()) await tx.auditEvent.create({ data: { organizationId: organizationId(), actorId: tenantContext.getStore()!.userId, action: 'review.resolve', resourceId: id, detail: JSON.stringify({ resolution }) } });
      return tx.reviewTask.findUnique({ where: reviewWhere({ id }) });
    });
  }
  async saveCorrections(id: string, corrections: Array<{fieldName: string; originalValue?: string; correctedValue: string; originalConfidence?: number}>) {
    if (!Array.isArray(corrections) || !corrections.length || corrections.length > 100 || corrections.some(c => !c || typeof c.fieldName !== 'string' || typeof c.correctedValue !== 'string' || c.correctedValue.length > 10000)) throw new BadRequestException('无效修正数据');
    return this.prisma.$transaction(async tx => {
      const task = await tx.reviewTask.findUnique({ where: reviewWhere({ id }), include: { document: { select: { updatedAt: true } } } });
      if (!task) throw new NotFoundException('复核任务不存在');
      if (task.status !== 'pending') throw new ConflictException('任务已结束');
      // Touch the parent version in the same transaction as corrections. A validation
      // that read older fields must fail its optimistic version check.
      const document = await tx.document.updateMany({ where: documentWhere({ id: task.documentId, status: 'needs_review', updatedAt: task.document.updatedAt }), data: { status: 'needs_review', updatedAt: new Date(Math.max(Date.now(), task.document.updatedAt.getTime() + 1)) } });
      if (!document.count) throw new ConflictException('文档状态已改变，请刷新后重试');
      const records = [];
      for (const c of corrections) {
        const where = { documentId_fieldName: { documentId: task.documentId, fieldName: c.fieldName } };
        const original = await tx.extractedField.findUnique({ where });
        if (!original) throw new BadRequestException('字段不存在');
        records.push(await tx.reviewCorrection.create({ data: { reviewTaskId: id, fieldName: c.fieldName, originalValue: original.fieldValue, correctedValue: c.correctedValue, originalConfidence: original.confidence } }));
        await tx.extractedField.update({ where, data: { fieldValue: c.correctedValue, source: 'manual' } });
      }
      if (saasEnabled()) await tx.auditEvent.create({ data: { organizationId: organizationId(), actorId: tenantContext.getStore()!.userId, action: 'review.correct', resourceId: id, detail: JSON.stringify({ fields: corrections.map(c => c.fieldName) }) } });
      return records;
    });
  }
}
