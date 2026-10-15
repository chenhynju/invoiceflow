import { Module } from '@nestjs/common';
import { ExtractionController } from './extraction.controller';
import { ExtractionService } from './extraction.service';
import { ValidationModule } from '../validation/validation.module';
import { ClassifierModule } from '../classifier/classifier.module';
import { ForensicsModule } from '../forensics/forensics.module';

@Module({
  imports: [ValidationModule, ClassifierModule, ForensicsModule],
  controllers: [ExtractionController],
  providers: [ExtractionService],
  exports: [ExtractionService],
})
export class ExtractionModule {}
