import {
  Controller,
  Get,
  Post,
  Delete,
  Param,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { DocumentsService } from './documents.service';

/**
 * 文档管理控制器
 * 路由前缀：/api/v1/documents（全局前缀 /api/v1 在 main.ts 设置）
 */
@Controller('documents')
export class DocumentsController {
  constructor(private readonly documentsService: DocumentsService) {}

  /** 上传文档（multipart/form-data，字段名 file） */
  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: 10 * 1024 * 1024 },
      fileFilter: (_req, file, cb) => {
        // 允许的 MIME 类型（浏览器上报的可能因 OS 而异）
        const allowedMime = [
          'application/pdf',
          'image/png',
          'image/jpeg',
          'image/jpg',
          'image/webp', 'image/bmp', 'image/tiff',
          'application/xml',
          'text/xml',
          'application/ofd',
          'application/octet-stream', // 兜底：部分 OS 对 xml/ofd 上报此类型
        ];
        // 允许的扩展名（双重校验，避免 MIME 不准导致误拒）
        const allowedExt = /\.(pdf|png|jpe?g|webp|bmp|tiff?|xml|ofd)$/i;
        const mimeOk = allowedMime.includes(file.mimetype);
        const extOk = allowedExt.test(file.originalname);
        if (mimeOk && extOk) {
          cb(null, true);
        } else {
          cb(new BadRequestException(`不支持的文件类型: ${file.mimetype} (${file.originalname})`), false);
        }
      },
    }),
  )
  async upload(@UploadedFile() file: Express.Multer.File) {
    if (!file) throw new BadRequestException('未提供文件，请用 multipart/form-data 上传，字段名 file');
    return this.documentsService.upload(file);
  }

  /** 文档列表（分页 + 状态过滤） */
  @Get()
  async list(
    @Query('status') status?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.documentsService.list(
      status,
      page === undefined ? 1 : /^\d+$/.test(page) ? Number(page) : NaN,
      pageSize === undefined ? 20 : /^\d+$/.test(pageSize) ? Number(pageSize) : NaN,
    );
  }

  /** 文档详情（含字段、行项目、校验结果、处理日志） */
  @Get(':id')
  async getById(@Param('id') id: string) {
    return this.documentsService.getById(id);
  }

  /** 获取原始文件（流式返回） */
  @Post(':id/retry')
  async retry(@Param('id') id: string) {
    return this.documentsService.retry(id);
  }

  /** 获取原始文件（流式返回） */
  @Get(':id/file')
  async getFile(@Param('id') id: string, @Res() res: any) {
    try {
      const { buffer, mimeType, filename } = await this.documentsService.getFile(id);
      res.setHeader('Content-Type', mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Security-Policy', 'sandbox');
      res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(filename)}`);
      return res.send(buffer);
    } catch (err) {
      if (err instanceof NotFoundException) {
        return res.status(404).json({ message: err.message });
      }
      throw err;
    }
  }

  /** 删除文档 */
  @Delete(':id')
  async delete(@Param('id') id: string) {
    return this.documentsService.delete(id);
  }
}
