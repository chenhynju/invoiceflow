import { Controller, Get, Param, Query, Res } from '@nestjs/common';
import { ExportService } from './export.service';

@Controller('documents')
export class ExportController {
  constructor(private readonly exportService: ExportService) {}

  // 单文档导出
  @Get(':id/export')
  async export(
    @Param('id') id: string,
    @Query('format') format: string,
    @Res() res: any,
  ) {
    const data = await this.exportService.exportDocument(id, format || 'json');
    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.csv"`);
    } else if (format === 'xlsx') {
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="${id}.xlsx"`);
    } else {
      res.setHeader('Content-Type', 'application/json');
    }
    return res.send(data);
  }

  // 批量导出
  @Get('export')
  async exportBatch(
    @Query('format') format: string,
    @Query('status') status: string,
    @Res() res: any,
  ) {
    const data = await this.exportService.exportBatch(format || 'csv', status);
    res.setHeader('Content-Type', format === 'json' ? 'application/json' : 'text/csv');
    return res.send(data);
  }
}
