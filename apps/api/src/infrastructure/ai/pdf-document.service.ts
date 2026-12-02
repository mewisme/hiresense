import type { AiRequestMetadata, PdfImageManifest } from '@hiresense/types';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { AiOcrConfig } from '../../config/ai.config';
import { AiClientError } from './ai-client.error';
import { AiClientService } from './ai-client.service';
import { AiInferenceService, isRemoteOutage } from './ai-inference.service';
import type {
  ExtractResumeTextInput,
  ExtractResumeTextResponse,
} from './dto/extract-resume-text.dto';
import { buildLocalOcrIdentity } from './inference-profile.util';
import type { OcrExecutionIdentity } from './inference.types';
import { HttpOcrProvider } from './providers/http-ocr.provider';
import {
  codePointLength,
  mergePageOcr,
  normalizePageText,
  type PdfNativeText,
} from './pdf-text-merge.util';

export type PdfDocumentExtraction = ExtractResumeTextResponse & {
  /** Internal metadata only; never part of a product view. */
  ocrIdentity: OcrExecutionIdentity | null;
};

type ManifestImage = PdfImageManifest['images'][number];

interface OcrOutcome {
  provider: string;
  warnings: string[];
  pages: Array<{ page: number; text: string }>;
  /** Plain text when the provider reported no page identity (legacy local). */
  text: string;
  identity: OcrExecutionIdentity;
}

const LOCAL_TRANSPORT_MARGIN_MS = 5_000;

function noExtractableText(): AiClientError {
  return new AiClientError(
    'NO_EXTRACTABLE_TEXT',
    'PDF does not contain extractable text',
    422,
  );
}

/**
 * PDF → text. The native pass always runs first; OCR is chosen here (remote
 * vision from Node, local tool, lightweight HTTP) and the result of exactly one
 * OCR provider per document is merged with the native text.
 */
@Injectable()
export class PdfDocumentService {
  private readonly ocr: AiOcrConfig;

  constructor(
    configService: ConfigService,
    private readonly aiClient: AiClientService,
    private readonly aiInference: AiInferenceService,
    private readonly httpOcr: HttpOcrProvider,
  ) {
    this.ocr = configService.getOrThrow<AiOcrConfig>('ai.ocr');
  }

  async extract(
    input: ExtractResumeTextInput,
    metadata?: AiRequestMetadata,
  ): Promise<PdfDocumentExtraction> {
    const native = await this.aiClient.extractPdfNativeText(input, metadata);
    if (!this.ocr.enabled) return this.nativeOnly(native);

    const route = this.aiInference.ocrRoute();
    const remote = route.primary !== 'local';
    // Local OCR reads only the pages without native text; a document whose every
    // page has native text never loads OCR.
    const emptyPages = this.pagesWithoutNativeText(native);
    if (!remote && native.text && emptyPages.length === 0)
      return this.nativeOnly(native);
    if (!native.hasImages) return this.nativeOnly(native);

    const budgetMs = remote
      ? this.ocr.remote.timeoutMs
      : (await this.aiClient.getLocalLimits(metadata)).ocr.timeoutMs;
    const deadline = performance.now() + budgetMs;
    const warnings: string[] = [];

    if (remote) {
      const manifest = await this.aiClient.getPdfImageManifest(input, metadata);
      if (manifest.images.length === 0) return this.nativeOnly(native);
      const protocol = route.primary as 'openai-compatible' | 'anthropic';
      const attemptMs = route.fallback
        ? budgetMs * this.ocr.remote.budgetRatio
        : budgetMs;
      try {
        const outcome = await this.remoteOcr(
          input,
          manifest.images,
          protocol,
          Math.min(attemptMs, deadline - performance.now()),
          metadata,
        );
        this.aiInference.reportRemoteSuccess('ocr');
        return this.finish(native, outcome);
      } catch (error) {
        if (!route.fallback || !isRemoteOutage(error)) throw error;
        this.aiInference.reportRemoteFailure('ocr');
        warnings.push(`API_OCR_FAILED_${(error as AiClientError).code}`);
      }
      // Whole-document local fallback: never a half/half mix of providers.
      return this.localChain(
        input,
        native,
        'all',
        undefined,
        manifest,
        deadline,
        warnings,
        metadata,
      );
    }
    return this.localChain(
      input,
      native,
      'largest',
      emptyPages,
      null,
      deadline,
      warnings,
      metadata,
    );
  }

  /** Absolute 1-based pages that have no native text after normalisation. */
  private pagesWithoutNativeText(native: PdfNativeText): number[] {
    const withText = new Set(native.pages.map((span) => span.page));
    const pages: number[] = [];
    for (let page = 1; page <= native.pageCount; page++)
      if (!withText.has(page)) pages.push(page);
    return pages;
  }

  private nativeOnly(native: PdfNativeText): PdfDocumentExtraction {
    if (!native.text) throw noExtractableText();
    return {
      text: native.text,
      pageCount: native.pageCount,
      textLength: native.textLength,
      warnings: native.warnings,
      pages: native.pages,
      links: native.links,
      ocrIdentity: null,
    };
  }

  private finish(
    native: PdfNativeText,
    outcome: OcrOutcome,
  ): PdfDocumentExtraction {
    if (outcome.pages.length === 0 && outcome.text) {
      // No page identity from the provider: only safe when native is empty.
      if (native.text)
        throw new AiClientError(
          'AI_INVALID_RESPONSE',
          'OCR did not preserve PDF page identity',
        );
      const text = normalizePageText(outcome.text);
      if (!text) throw noExtractableText();
      return {
        text,
        pageCount: native.pageCount,
        textLength: codePointLength(text),
        warnings: [
          ...native.warnings,
          ...outcome.warnings,
          `PDF_TEXT_EXTRACTED_VIA_${outcome.provider.toUpperCase()}`,
        ],
        pages: [],
        links: native.links,
        ocrIdentity: outcome.identity,
      };
    }
    const merged = mergePageOcr(native, outcome);
    if (!merged.text) throw noExtractableText();
    return { ...merged, ocrIdentity: outcome.identity };
  }

  // ------------------------------------------------------------- remote OCR

  private async remoteOcr(
    input: ExtractResumeTextInput,
    images: ManifestImage[],
    provider: 'openai-compatible' | 'anthropic',
    budgetMs: number,
    metadata?: AiRequestMetadata,
  ): Promise<OcrOutcome> {
    const deadline = performance.now() + budgetMs;
    const perPage = new Map<number, string[]>();
    const warnings: string[] = [];
    let identity: OcrExecutionIdentity | null = null;
    for (const [index, image] of images.entries()) {
      const left = this.timeLeft(deadline);
      // The PNG is scoped to one iteration so each buffer is freed before the next.
      const png = await this.aiClient.getPdfImage(
        { ...input, page: image.page, imageIndex: image.imageIndex },
        metadata,
        left,
      );
      const result = await this.aiInference.transcribeImage(
        { png, provider, timeoutMs: this.timeLeft(deadline) },
        metadata,
      );
      identity = result.identity;
      // Explicit blank text is a valid transcription; a missing one already threw.
      const texts = perPage.get(image.page) ?? [];
      if (result.text) texts.push(result.text);
      perPage.set(image.page, texts);
      if (result.uncertain)
        warnings.push(`OCR_IMAGE_${index + 1}_TRANSCRIPTION_UNCERTAIN`);
    }
    return {
      provider,
      warnings,
      pages: [...perPage.entries()].map(([page, texts]) => ({
        page,
        text: texts.join('\n\n').trim(),
      })),
      text: '',
      identity: identity as OcrExecutionIdentity,
    };
  }

  private timeLeft(deadline: number): number {
    const left = deadline - performance.now();
    if (left <= 0)
      throw new AiClientError('AI_TIMEOUT', 'OCR time budget exhausted');
    return left;
  }

  // ------------------------------------------------------------- local chain

  private async localChain(
    input: ExtractResumeTextInput,
    native: PdfNativeText,
    selection: 'all' | 'largest',
    pageNumbers: number[] | undefined,
    manifest: PdfImageManifest | null,
    deadline: number,
    warnings: string[],
    metadata?: AiRequestMetadata,
  ): Promise<PdfDocumentExtraction> {
    let localError: AiClientError;
    try {
      const left = this.timeLeft(deadline);
      const response = await this.aiClient.ocrPdfLocal(
        { ...input, imageSelection: selection, pageNumbers },
        metadata,
        Math.min(
          (await this.aiClient.getLocalLimits(metadata)).ocr.timeoutMs,
          left,
        ) + LOCAL_TRANSPORT_MARGIN_MS,
      );
      return this.finish(native, {
        provider: response.provider,
        warnings: [...warnings, ...response.warnings],
        pages: response.pages,
        text: response.text,
        identity: buildLocalOcrIdentity(response.provider),
      });
    } catch (error) {
      if (!(error instanceof AiClientError)) throw error;
      // The tool found nothing to OCR: native text (if any) is the answer.
      if (error.code === 'OCR_NO_IMAGES') return this.nativeOnly(native);
      localError = error;
    }

    const url = this.ocr.httpOcrUrl;
    if (!url) throw localError;
    warnings.push(`LOCAL_OCR_FAILED_${localError.code}`);
    const images =
      manifest ?? (await this.aiClient.getPdfImageManifest(input, metadata));
    const selectedPages = pageNumbers ? new Set(pageNumbers) : null;
    const chosen = images.images.filter(
      (image) =>
        (selection === 'all' || image.largest) &&
        (!selectedPages || selectedPages.has(image.page)),
    );
    if (chosen.length === 0) throw localError;
    const perPage = new Map<number, string[]>();
    for (const image of chosen) {
      const left = this.timeLeft(deadline);
      const png = await this.aiClient.getPdfImage(
        { ...input, page: image.page, imageIndex: image.imageIndex },
        metadata,
        left,
      );
      const text = await this.httpOcr.transcribe({
        url,
        png,
        timeoutMs: this.timeLeft(deadline),
        requestId: metadata?.requestId,
      });
      const texts = perPage.get(image.page) ?? [];
      if (text) texts.push(text);
      perPage.set(image.page, texts);
    }
    return this.finish(native, {
      provider: 'http_ocr',
      warnings,
      pages: [...perPage.entries()].map(([page, texts]) => ({
        page,
        text: texts.join('\n\n').trim(),
      })),
      text: '',
      identity: buildLocalOcrIdentity('http_ocr'),
    });
  }
}
