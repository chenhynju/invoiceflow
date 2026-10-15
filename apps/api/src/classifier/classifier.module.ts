import { Module } from '@nestjs/common';
import { ClassifierService } from './classifier.service';

// 文档规格分类模块：识别发票属于哪种标准规格，路由到对应 parser
@Module({
  providers: [ClassifierService],
  exports: [ClassifierService],
})
export class ClassifierModule {}
