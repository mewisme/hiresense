import { Module } from '@nestjs/common';
import { AiClientModule } from '../ai/ai-client.module';
import { MetricsModule } from '../metrics/metrics.module';
import { EmbeddingPersistenceService } from './embedding-persistence.service';
import { EmbeddingRepository } from './embedding.repository';

@Module({
  imports: [AiClientModule, MetricsModule],
  providers: [EmbeddingRepository, EmbeddingPersistenceService],
  exports: [EmbeddingRepository, EmbeddingPersistenceService],
})
export class EmbeddingModule {}
