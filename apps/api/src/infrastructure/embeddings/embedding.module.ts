import { Module } from '@nestjs/common';
import { AiClientModule } from '../ai/ai-client.module';
import { EmbeddingPersistenceService } from './embedding-persistence.service';
import { EmbeddingRepository } from './embedding.repository';

@Module({
  imports: [AiClientModule],
  providers: [EmbeddingRepository, EmbeddingPersistenceService],
  exports: [EmbeddingRepository, EmbeddingPersistenceService],
})
export class EmbeddingModule {}
