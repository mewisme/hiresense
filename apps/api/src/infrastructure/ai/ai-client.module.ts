import { Module } from '@nestjs/common';
import { AiClientService } from './ai-client.service';
import { AiPipelineVersionsRepository } from './repositories/ai-pipeline-versions.repository';

@Module({
  providers: [AiClientService, AiPipelineVersionsRepository],
  exports: [AiClientService, AiPipelineVersionsRepository],
})
export class AiClientModule {}
