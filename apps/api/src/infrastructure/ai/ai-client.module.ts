import { Module } from '@nestjs/common';
import { AiClientService } from './ai-client.service';
import { AiInferenceService } from './ai-inference.service';
import { AiRunPolicyService } from './ai-run-policy.service';
import { PdfDocumentService } from './pdf-document.service';
import { AnthropicProvider } from './providers/anthropic.provider';
import { HttpOcrProvider } from './providers/http-ocr.provider';
import { OpenAiCompatibleProvider } from './providers/openai-compatible.provider';
import { AiPipelineVersionsRepository } from './repositories/ai-pipeline-versions.repository';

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
  ],
  exports: [
    AiClientService,
    AiInferenceService,
    PdfDocumentService,
    AiRunPolicyService,
    AiPipelineVersionsRepository,
  ],
})
export class AiClientModule {}
