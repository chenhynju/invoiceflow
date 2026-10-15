import { Global, Module } from '@nestjs/common';
import { StorageService } from './storage.service';

// 全局存储模块：MinIO/S3 文件读写
@Global()
@Module({
  providers: [StorageService],
  exports: [StorageService],
})
export class StorageModule {}
