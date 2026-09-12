import { Module } from '@nestjs/common';
import { AiClientService } from './ai-client.service';
import { AiRunPolicyService } from './ai-run-policy.service';
import { AiPipelineVersionsRepository } from './repositories/ai-pipeline-versions.repository';

@Module({
  providers: [
    AiClientService,
    AiRunPolicyService,
    AiPipelineVersionsRepository,
  ],
  exports: [AiClientService, AiRunPolicyService, AiPipelineVersionsRepository],
})
export class AiClientModule {}
