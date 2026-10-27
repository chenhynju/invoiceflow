import type { Document } from '../../generated/client';
import { documentWhere, organizationId, saasEnabled, tenantContext } from '../saas/context';
import { Injectable, Logger, BadRequestException, NotFoundException, ForbiddenException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { ExtractionService } from '../extraction/extraction.service';
import * as Crypto from 'crypto';

/**
 * 文档管理服务：上传、列表、详情、删除
 *
 * 上传流程：
 * 1. 接收文件（multer）
 * 2. 计算 SHA-256（组织内重复检测）
 * 3. 存私有持久存储
 * 4. 写 documents 表（status=uploaded）
 * 5. 写 processing_log（upload stage）
 * 6. 入队提取（extractionService.enqueue）
 */
@Injectable()
export class DocumentsService {
  private readonly logger = new Logger(DocumentsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly extraction: ExtractionService,
  ) {}

  /** 上传单个文件 */
  async upload(file: Express.Multer.File) {
    if (!file) throw new BadRequestException('未提供文件');
    await this.extraction.validateFile(file.buffer, file.mimetype, file.originalname);
    this.logger.log(`upload: ${file.originalname} (${file.size} bytes, ${file.mimetype})`);

    // 1. 计算 SHA-256
    const fileHash = Crypto.createHash('sha256').update(file.buffer).digest('hex');

    // 2. 重复检测
    const existing = await this.prisma.document.findFirst({
      where: documentWhere({ fileHash }),
    });
    if (existing) {
      this.logger.warn(`重复文件: ${file.originalname} hash=${fileHash.slice(0, 16)}... → existing doc ${existing.id}`);
      return {
        documentId: existing.id,
        status: existing.status,
        duplicate: true,
        message: '文件已存在（SHA-256 重复）',
      };
    }

    // 3. 判断来源类型
    const sourceType = this.detectSourceType(file);

    // 4. 存储文件到 MinIO
    const stored = await this.storage.put(file.buffer, file.mimetype, file.originalname);

    // 5. 未实现真实感知哈希，不生成伪数据
    const phash = null; // SHA-256 is not a perceptual hash.

    // 6. 写 documents 表
    let doc: Document;
    try { doc = await this.prisma.$transaction(async tx => {
      if (saasEnabled()) {
        const org = await tx.organization.update({ where: { id: organizationId() }, data: { updatedAt: new Date() } });
        if (await tx.document.count({ where: { organizationId: org.id } }) >= org.documentLimit) throw new ForbiddenException('已保存文档数量达到套餐上限');
      }
      const created = await tx.document.create({
      data: {
        organizationId: organizationId(),
        filename: file.originalname,
        fileHash,
        phash,
        mimeType: file.mimetype,
        sourceType,
        status: 'uploaded',
        fileSize: file.size,
        storageKey: stored.storageKey,
      },
      });
      if (saasEnabled()) await tx.auditEvent.create({ data: { organizationId: organizationId(), actorId: tenantContext.getStore()!.userId, action: 'document.upload', resourceId: created.id, detail: JSON.stringify({ fileSize: file.size }) } });
      return created;
    }); } catch (error: any) {
      await this.storage.delete(stored.storageKey);
      if (error.code === 'P2002') {
        const existing = await this.prisma.document.findFirst({ where: documentWhere({ fileHash }) });
        if (existing) return { documentId: existing.id, status: existing.status, duplicate: true, message: '文件已存在' };
      }
      throw error;
    }

    // 7. 写 processing_log
    await this.prisma.processingLog.create({
      data: {
        documentId: doc.id,
        stage: 'upload',
        status: 'success',
        metadata: JSON.stringify({ filename: file.originalname, size: file.size, mimeType: file.mimetype, storageKey: stored.storageKey }),
      },
    });

    // 8. 入队提取（异步触发，不阻塞响应）
    await this.extraction.enqueue(doc.id);

    this.logger.log(`document created: ${doc.id} → extraction enqueued`);
    return {
      documentId: doc.id,
      status: doc.status,
      duplicate: false,
      message: '上传成功，提取已启动',
    };
  }

  /** 文档列表（分页 + 状态过滤） */
  async list(status?: string, page = 1, pageSize = 20) {
    if (!Number.isSafeInteger(page) || page < 1 || !Number.isSafeInteger(pageSize) || pageSize < 1 || pageSize > 100) {
      throw new BadRequestException('page must be positive; pageSize must be 1-100');
    }
    const where = documentWhere(status ? { status: status as any } : {});
    const [data, total] = await Promise.all([
      this.prisma.document.findMany({
        where,
        skip: (page - 1) * pageSize,
        take: pageSize,
        orderBy: { createdAt: 'desc' },
        include: {
          fields: {
            where: {
              fieldName: { in: ['vendor_name', 'total', 'invoice_number', 'currency', 'doc_type'] },
            },
          },
        },
      }),
      this.prisma.document.count({ where }),
    ]);

    // 转换：将 fields 数组拍平为 vendor / total 字段
    const rows = data.map((doc) => {
      const fieldMap: Record<string, string> = {};
      for (const f of doc.fields) {
        fieldMap[f.fieldName] = f.fieldValue;
      }
      const { fields, rawText, extractionMetadata, ...rest } = doc;
      return {
        ...rest,
        vendor: fieldMap.vendor_name || '—',
        total: fieldMap.total ? parseFloat(fieldMap.total) : null,
        currency: fieldMap.currency ?? null,
        documentType: fieldMap.doc_type ?? null,
        invoiceNumber: fieldMap.invoice_number || '—',
      };
    });

    return { data: rows, total, page, pageSize };
  }

  /** 文档详情（含字段、行项目、校验结果、处理日志） */
  async getById(id: string) {
    const doc = await this.prisma.document.findUnique({
      where: documentWhere({ id }),
      include: {
        fields: { orderBy: { createdAt: 'asc' } },
        lineItems: { orderBy: { seq: 'asc' } },
        validationResults: { orderBy: { createdAt: 'desc' } },
        processingLogs: { orderBy: { createdAt: 'asc' } },
        reviewTasks: { orderBy: { createdAt: 'desc' } },
      },
    });
    if (!doc) throw new NotFoundException(`文档 ${id} 不存在`);
    return { ...doc, textExtraction: doc.extractionMetadata ? JSON.parse(doc.extractionMetadata) : null,
      authenticity: { status: 'not_verified', reason: '未执行税务机关查验或可信签名验证' } };
  }

  async retry(id: string) {
    const doc = await this.prisma.document.findUnique({ where: documentWhere({ id }) });
    if (!doc) throw new NotFoundException('文档不存在');
    if (doc.status !== 'error') throw new BadRequestException('仅失败的文档可以重新识别');
    return this.extraction.enqueue(id);
  }

  /** 获取原始文件 Buffer */
  async getFile(id: string): Promise<{ buffer: Buffer; mimeType: string; filename: string }> {
    const doc = await this.prisma.document.findUnique({ where: documentWhere({ id }) });
    if (!doc) throw new NotFoundException(`文档 ${id} 不存在`);
    const buffer = await this.storage.get(doc.storageKey);
    return { buffer, mimeType: doc.mimeType, filename: doc.filename };
  }

  /** 删除文档及关联数据 */
  async delete(id: string) {
    const doc = await this.prisma.document.findUnique({ where: documentWhere({ id }) });
    if (!doc) throw new NotFoundException(`文档 ${id} 不存在`);

    // 删除存储文件
    await this.storage.delete(doc.storageKey);

    // 删除数据库记录（级联删除关联表）
    await this.prisma.$transaction(async tx => {
      await tx.document.delete({ where: documentWhere({ id }) });
      if (saasEnabled()) await tx.auditEvent.create({ data: { organizationId: organizationId(), actorId: tenantContext.getStore()!.userId, action: 'document.delete', resourceId: id, detail: '{}' } });
    });

    return { id, deleted: true };
  }

  /** 判断来源类型 */
  private detectSourceType(file: Express.Multer.File): 'digital_pdf' | 'scanned' | 'xml_ubl' {
    const name = file.originalname.toLowerCase();
    if (name.endsWith('.xml') || name.includes('ubl')) return 'xml_ubl';
    if (/\.(jpg|jpeg|png|tiff|bmp)$/.test(name) || name.includes('scan')) return 'scanned';
    return 'digital_pdf';
  }
}
