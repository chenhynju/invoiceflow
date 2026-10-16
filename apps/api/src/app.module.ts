import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { PrismaModule } from './prisma/prisma.module';
import { StorageModule } from './storage/storage.module';
import { DocumentsModule } from './documents/documents.module';
import { ExtractionModule } from './extraction/extraction.module';
import { ValidationModule } from './validation/validation.module';
import { ReviewModule } from './review/review.module';
import { ExportModule } from './export/export.module';
import { SaasModule } from './saas/saas.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env'],
    }),
    PrismaModule,
    SaasModule,
    StorageModule,
    ExportModule,
    DocumentsModule,
    ExtractionModule,
    ValidationModule,
    ReviewModule,
  ],
})
export class AppModule {}
