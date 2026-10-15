import { Controller, Get, Patch, Post, Param, Body } from '@nestjs/common';
import { ReviewService } from './review.service';

@Controller('review')
export class ReviewController {
  constructor(private readonly reviewService: ReviewService) {}

  // 复核队列
  @Get('queue')
  async getQueue() {
    return this.reviewService.getQueue();
  }

  // 复核任务详情
  @Get(':taskId')
  async getById(@Param('taskId') taskId: string) {
    return this.reviewService.getById(taskId);
  }

  // 提交复核结果（approved / corrected / rejected）
  @Patch(':taskId')
  async submitResolution(
    @Param('taskId') taskId: string,
    @Body() body: { resolution: string; assignedTo?: string },
  ) {
    return this.reviewService.resolve(taskId, body.resolution, body.assignedTo);
  }

  // 提交字段修正
  @Post(':taskId/corrections')
  async submitCorrections(
    @Param('taskId') taskId: string,
    @Body() body: { corrections: Array<{ fieldName: string; originalValue: string; correctedValue: string; originalConfidence?: number }> },
  ) {
    return this.reviewService.saveCorrections(taskId, body.corrections);
  }
}
