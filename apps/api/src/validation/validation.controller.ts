import { Controller, Post, Get, Param } from '@nestjs/common';
import { ValidationService } from './validation.service';

@Controller('documents')
export class ValidationController {
  constructor(private readonly validationService: ValidationService) {}

  // 手动触发校验
  @Post(':id/validate')
  async validate(@Param('id') id: string) {
    return this.validationService.runChecks(id);
  }

  // 查看校验结果
  @Get(':id/validation')
  async getResults(@Param('id') id: string) {
    return this.validationService.getResults(id);
  }
}
