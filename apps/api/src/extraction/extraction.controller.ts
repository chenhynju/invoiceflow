import { Controller, Post, Param } from '@nestjs/common';
import { ExtractionService } from './extraction.service';

@Controller('documents')
export class ExtractionController {
  constructor(private readonly extractionService: ExtractionService) {}

  // 手动触发提取（通常上传后自动入队）
  @Post(':id/extract')
  async extract(@Param('id') id: string) {
    return this.extractionService.enqueue(id);
  }
}
