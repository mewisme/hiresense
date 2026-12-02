import { Module } from '@nestjs/common';
import { AiClientService } from './ai-client.service';
import { AiInferenceService } from './ai-inference.service';
import { AiRunPolicyService } from './ai-run-policy.service';
import { PdfDocumentService } from './pdf-document.service';
import { AnthropicProvider } from './providers/anthropic.provider';
import { HttpOcrProvider } from './providers/http-ocr.provider';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.provider';
import { AiPipelineVersionsRepository } from './repositories/ai-pipeline-versions.repository';
import { SystemOneClient } from './system-one/system-one.client';

@Module({
  providers: [
    AiClientService,
    AiInferenceService,
    PdfDocumentService,
    OpenAiCompatibleProvider,
    AnthropicProvider,
    HttpOcrProvider,
    AiRunPolicyService,
    AiPipelineVersionsRepository,
    SystemOneClient,
  ],
  exports: [
    AiClientService,
    AiInferenceService,
    PdfDocumentService,
    AiRunPolicyService,
    AiPipelineVersionsRepository,
    SystemOneClient,
  ],
})
export class AiClientModule {}
