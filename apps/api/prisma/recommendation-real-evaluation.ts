import type { INestApplicationContext } from '@nestjs/common';
import type {
  EmbeddingProfileIdentity,
  RecommendationLlmProfile,
  RecommendationPairAssessmentRequest,
  RecommendationPairAssessmentResponse,
  RecommendationRelevance,
} from '@hiresense/types';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Prisma } from '../src/generated/prisma/client';
import { joinLines } from '../src/common/utils/lines';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { recommendationHash } from '../src/infrastructure/ai/recommendation-validation';
import { EmbeddingPersistenceService } from '../src/infrastructure/embeddings/embedding-persistence.service';
import { sha256 } from '../src/infrastructure/embeddings/embedding.types';
import {
  JobVersionsRepository,
  type RecommendationCorpusManifestEntry,
} from '../src/modules/jobs/repositories/job-versions.repository';
import {
  RecommendationCorpusService,
  type RecommendationCorpusRetrievedItem,
  RECOMMENDATION_RETRIEVAL_POLICY,
  type RecommendationPreparedCorpus,
} from '../src/modules/recommendations/recommendation-corpus.service';
import {
  RecommendationAssessmentService,
  recommendationAssessmentKey,
} from '../src/modules/recommendations/recommendation-assessment.service';
import {
  buildJobRecommendationEvidence,
  buildResumeRecommendationEvidence,
  buildRecommendationPairRequest,
  jobIntelligenceSourceHash,
  sanitizeRecommendationText,
  validateRecommendationSourceQuote,
  type RecommendationEvidenceDocument,
  type RecommendationJobSource,
} from '../src/modules/recommendations/recommendation-evidence';
import {
  compareAssessedRecommendations,
  rankAssessedRecommendation,
  RECOMMENDATION_POLICY_VERSION,
  RECOMMENDATION_PROMPT_VERSION,
  RECOMMENDATION_SCHEMA_VERSION,
  type RankedRecommendation,
} from '../src/modules/recommendations/recommendation-ranking';

export type EvaluationFile = {
  filename: string;
  pdfHash: string | null;
  resumeId: string | null;
  resumeVersionId: string | null;
  resumeParseRunId: string | null;
  parse: { status: 'SUCCEEDED' | 'FAILED'; errorCode: string | null };
};
export type EvaluationLiveOutcome = {
  pdfHash: string;
  status: 'SUCCEEDED' | 'FAILED' | 'BLOCKED';
  runId: string | null;
  observedModes: Array<'PROVISIONAL' | 'ASSESSED'>;
  cacheReused: boolean;
  pageIdentityPreserved: boolean;
  errorCode: string | null;
  elapsedMs: number;
};
export type EvaluationPreparedIndex = {
  indexHash: string | null;
  embeddingProfile: EmbeddingProfileIdentity | null;
  eligibleTotal: number;
  indexedTotal: number;
  warnings: readonly string[];
  errorCode: string | null;
};
type Label = 'DIRECT' | 'ADJACENT' | 'UNRELATED' | 'INSUFFICIENT';
type Purpose =
  | 'CONTRAST_DIRECT_CANDIDATE'
  | 'CONTRAST_ADJACENT_CANDIDATE'
  | 'CONTRAST_HARD_NEGATIVE_CANDIDATE'
  | 'SEMANTIC_TOP10'
  | 'ASSESSED_TOP10';
type SourceRef = { source: 'RESUME' | 'JOB'; unitId: string; quote: string };
type Reviewer = {
  name: string;
  kind: 'ENGINEER_SOURCE_REVIEW';
  independentHumanValidation: false;
  reviewedAt: string;
};
type ReviewLabel = {
  pairId: string;
  resumeSourceHash: string;
  jobSourceHash: string;
  label: Label | 'UNREVIEWED';
  sourceRefs: SourceRef[];
  rationale: string;
  reviewer: Reviewer | null;
};
type Availability = {
  pdfHash: string;
  resumeSourceHash: string;
  corpusHash: string;
  category: 'DIRECT' | 'ADJACENT' | 'HARD_NEGATIVES';
  status: 'UNREVIEWED' | 'AVAILABLE' | 'UNAVAILABLE';
  reason: string;
  sourceRefs: Array<{ pairId: string; unitId: string; quote: string }>;
  reviewer: Reviewer | null;
};
type LabelsFile = {
  version: 1;
  labels: ReviewLabel[];
  availability: Availability[];
  selections?: Array<{
    pdfHash: string;
    jobVersionId: string;
    purpose: Extract<Purpose, `CONTRAST_${string}`>;
  }>;
};
type ReviewPair = {
  pairId: string;
  pdfHash: string;
  filename: string;
  resumeParseRunId: string;
  resumeSourceHash: string;
  jobVersionId: string;
  jobSourceHash: string;
  purposes: Purpose[];
  inputHash: string;
  resumeEvidence: RecommendationEvidenceDocument['units'];
  jobEvidence: RecommendationEvidenceDocument['units'];
  requirements: RecommendationEvidenceDocument['requirements'];
};
type Pair = RecommendationCorpusRetrievedItem & {
  pairId: string;
  purposes: Purpose[];
};
type Parse = {
  id: bigint;
  publicId: string;
  rawText: string | null;
  rawOutput: unknown;
};
type Prepared = {
  file: EvaluationFile;
  parse: Parse;
  resume: RecommendationEvidenceDocument;
  pairs: Map<string, Pair>;
  semantic: string[];
  embeddingProfile: EmbeddingProfileIdentity | null;
  indexedTotal: number;
  elapsedMs: number;
  search: {
    examined: number;
    directCandidates: number;
    adjacentCandidates: number;
    hardNegativeCandidates: number;
  };
};
type PairRecord = {
  version: 1;
  candidateProfileId: string;
  pdfHash: string;
  resumeParseRunId: string;
  resumeSourceHash: string;
  corpusHash: string;
  embeddingProfile: EmbeddingProfileIdentity | null;
  pairId: string;
  jobVersionId: string;
  jobSourceHash: string;
  inputHash: string;
  assessmentKey: string | null;
  status: 'SUCCEEDED' | 'FAILED';
  assessment: RecommendationPairAssessmentResponse | null;
  relevance: string | null;
  errorCode: string | null;
  purposes: Purpose[];
  retrievalSimilarity: number;
  elapsedMs: number;
  reused: boolean;
};
type OfflineOutcome = {
  filename: string;
  pdfHash: string | null;
  status: 'SUCCEEDED' | 'FAILED' | 'BLOCKED';
  errorCode: string | null;
  parseStatus: 'SUCCEEDED' | 'FAILED';
  parseErrorCode: string | null;
  pairTotal: number;
  unattemptedTotal: number;
  eligibleTotal: number;
  indexedTotal: number;
  retrievedTotal: number;
  assessedTotal: number;
  assessmentFailedTotal: number;
  rankedTotal: number;
  elapsedMs: number;
  semanticOrder: string[];
  assessedOrder: string[];
};
type RetrievalCache = {
  key: string;
  indexHash: string;
  embeddingProfile: EmbeddingProfileIdentity | null;
  indexedTotal: number;
  items: Array<{
    jobVersionId: string;
    retrievalSimilarity: number;
    sourceHash: string;
  }>;
};
type AssessmentResult = {
  assessment: RecommendationPairAssessmentResponse;
  relevance: RecommendationRelevance;
  assessmentKey: string;
};
const REVIEW_REQUIRED = 'RECOMMENDATION_REVIEW_REQUIRED';
const RETRYABLE: Record<string, true> = {
  LLM_BUSY: true,
  LLM_RUNTIME_LOADING: true,
  LLM_TIMEOUT: true,
  AI_UNAVAILABLE: true,
  AI_TIMEOUT: true,
  LLM_GENERATION_FAILED: true,
};
const LABELS: Record<string, true> = {
  DIRECT: true,
  ADJACENT: true,
  UNRELATED: true,
  INSUFFICIENT: true,
};
const POSITIVE: Record<string, true> = {
  DIRECT_RELEVANCE: true,
  ADJACENT_RELEVANCE: true,
};
const hash = recommendationHash;
const same = (a: unknown, b: unknown) => hash(a) === hash(b);
function failure(code: string): Error & { code: string } {
  return Object.assign(new Error(code), { code });
}
export function requireRealProfile(
  value: unknown,
  provider: 'sentence-transformers' | 'huggingface',
): void {
  if (
    !value ||
    typeof value !== 'object' ||
    !('provider' in value) ||
    value.provider !== provider
  )
    throw failure('RECOMMENDATION_REAL_PROVIDER_REQUIRED');
}

function codeOf(error: unknown): string {
  const value =
    error && typeof error === 'object' && 'code' in error ? error.code : null;
  return typeof value === 'string' &&
    /^(?:LLM_|AI_|PAIR_ASSESSMENT_|RECOMMENDATION_)[A-Z_]+$/.test(value)
    ? value
    : 'RECOMMENDATION_EVALUATION_FAILED';
}
function sourceHash(source: RecommendationJobSource): string {
  return hash({
    description: source.description,
    requirements: source.requirements,
    responsibilities: source.responsibilities,
    summary: source.summary,
    title: source.title,
  });
}
const families = [
  {
    name: 'backend',
    expression:
      /back.?end|server.?side|node\.?js|nestjs|spring|java developer|\.net/iu,
  },
  {
    name: 'frontend',
    expression: /front.?end|design system|react|vue|angular|giao diện/iu,
  },
  { name: 'fullstack', expression: /full.?stack/iu },
  {
    name: 'operations',
    expression:
      /devops|\bsre\b|site reliability|platform engineer|kubernetes|infrastructure/iu,
  },
  {
    name: 'machinelearning',
    expression:
      /machine learning|\bml engineer|\bai engineer|data scientist|học máy|trí tuệ nhân tạo/iu,
  },
  {
    name: 'mobile',
    expression: /mobile|android|\bios\b|flutter|react native/iu,
  },
  {
    name: 'brandmarketing',
    expression: /brand|marketing|thương hiệu|tiếp thị/iu,
  },
  { name: 'nursing', expression: /nurs(?:e|ing)|điều dưỡng|chăm sóc bệnh/iu },
  {
    name: 'finance',
    expression:
      /financial analyst|fp&a|financial planning|phân tích tài chính|kế hoạch tài chính/iu,
  },
  {
    name: 'teaching',
    expression:
      /teacher|teaching|tutor|instructor|giáo viên|giảng viên|trợ giảng/iu,
  },
  {
    name: 'graphicdesign',
    expression:
      /graphic|visual design|art direct|đồ họa|thiết kế thương hiệu/iu,
  },
  {
    name: 'sales',
    expression: /sales|account executive|account manager|kinh doanh|bán hàng/iu,
  },
  {
    name: 'humanresources',
    expression:
      /talent acquisition|recruit|people partner|human resources|nhân sự|tuyển dụng/iu,
  },
  {
    name: 'supplychain',
    expression:
      /supply chain|demand planning|inventory|procurement|chuỗi cung ứng|kế hoạch sản xuất|mua hàng/iu,
  },
  {
    name: 'culinary',
    expression: /chef|sous chef|cook|đầu bếp|bếp trưởng|bếp phó/iu,
  },
  {
    name: 'journalism',
    expression: /journalist|editor|reporter|phóng viên|biên tập/iu,
  },
];
const TECHNICAL =
  /engineer|developer|software|devops|\bsre\b|lập trình|kỹ sư|công nghệ thông tin/iu;
const NONTECHNICAL =
  /sales|retail|cashier|telesales|bán hàng|kinh doanh|thu ngân|chăm sóc khách hàng|tư vấn khách hàng/iu;
function tokens(text: string): Set<string> {
  const excluded = [
    'with',
    'from',
    'this',
    'that',
    'have',
    'will',
    'your',
    'work',
    'team',
    'and',
    'the',
    'for',
    'công',
    'việc',
    'kinh',
    'nghiệm',
    'trong',
    'các',
    'với',
    'được',
    'những',
  ];
  return new Set(
    (text.toLowerCase().match(/[\p{L}\p{N}+#.]{3,}/gu) ?? []).filter(
      (word) => !excluded.includes(word),
    ),
  );
}
function reviewerValid(reviewer: Reviewer | null): boolean {
  return (
    !!reviewer &&
    reviewer.kind === 'ENGINEER_SOURCE_REVIEW' &&
    reviewer.independentHumanValidation === false &&
    typeof reviewer.name === 'string' &&
    !!reviewer.name.trim() &&
    typeof reviewer.reviewedAt === 'string' &&
    Number.isFinite(Date.parse(reviewer.reviewedAt))
  );
}

/** Real sources and the production engine only; no queue, reset, seed, or model substitution. */
export class RecommendationRealEvaluation {
  private readonly corpus: RecommendationCorpusService;
  private readonly assessment: RecommendationAssessmentService;
  private readonly embeddings: EmbeddingPersistenceService;
  private readonly jobs: JobVersionsRepository;
  private files: EvaluationFile[] = [];
  private prepared = new Map<string, Prepared>();
  private preparationErrors = new Map<string, string>();
  private offlineManifest: RecommendationCorpusManifestEntry[] = [];
  private liveManifest: RecommendationCorpusManifestEntry[] = [];
  private corpusHash = '';
  private pool = new Map<string, ReviewPair>();
  private labels: LabelsFile = { version: 1, labels: [], availability: [] };
  private records = new Map<string, PairRecord>();
  private liveProofs = new Map<
    string,
    {
      semantic: string[];
      final: string[];
      judgments: Map<string, RecommendationRelevance>;
      eligiblePublicIds: Set<string>;
    }
  >();
  private offline: OfflineOutcome[] = [];
  private contrastApproved = false;
  private snapshotAt = '';

  constructor(
    app: INestApplicationContext,
    private readonly prisma: PrismaService,
    private readonly outputDir: string,
    private readonly candidateProfileId: bigint,
  ) {
    this.corpus = app.get(RecommendationCorpusService);
    this.assessment = app.get(RecommendationAssessmentService);
    this.embeddings = app.get(EmbeddingPersistenceService);
    this.jobs = app.get(JobVersionsRepository);
  }

  private async readJson<T>(filename: string, fallback: T): Promise<T> {
    try {
      return JSON.parse(
        await readFile(join(this.outputDir, filename), 'utf8'),
      ) as T;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return fallback;
      throw failure('RECOMMENDATION_CHECKPOINT_INVALID');
    }
  }
  private async save(filename: string, value: unknown): Promise<void> {
    const path = join(this.outputDir, filename);
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', {
      mode: 0o600,
    });
    await rename(temporary, path);
  }
  private async assertCandidate(): Promise<void> {
    const candidate = await this.prisma.candidateProfile.findUnique({
      where: { id: this.candidateProfileId },
      select: { recommendationsOptOut: true },
    });
    if (!candidate || candidate.recommendationsOptOut)
      throw failure('RECOMMENDATION_CANDIDATE_UNAVAILABLE');
  }

  async prepare(files: EvaluationFile[]): Promise<EvaluationPreparedIndex> {
    await mkdir(this.outputDir, { recursive: true });
    await this.assertCandidate();
    this.files = files;
    this.labels = await this.readJson<LabelsFile>('labels.json', {
      version: 1,
      labels: [],
      availability: [],
    });
    if (
      this.labels.version !== 1 ||
      !Array.isArray(this.labels.labels) ||
      !Array.isArray(this.labels.availability)
    )
      throw failure('RECOMMENDATION_LABELS_INVALID');
    this.snapshotAt = new Date().toISOString();
    const live = await this.corpus.getManifest({
      candidateProfileId: this.candidateProfileId,
      now: new Date(this.snapshotAt),
    });
    this.liveManifest = live.entries;
    this.offlineManifest = await this.snapshotOffline();
    this.corpusHash = hash(this.offlineManifest);
    await this.save('corpus-manifests.json', {
      version: 1,
      snapshotAt: this.snapshotAt,
      candidateProfileId: this.candidateProfileId.toString(),
      production: { corpusHash: live.corpusHash, entries: this.liveManifest },
      offline: {
        corpusHash: this.corpusHash,
        deadlineException:
          'Expired application deadlines included only in this read-only evaluator snapshot',
        entries: this.offlineManifest,
      },
    });
    let preparedCorpus: RecommendationPreparedCorpus | null;
    let indexError: string | null = null;
    try {
      preparedCorpus = await this.corpus.prepareFrozenCorpus(
        this.offlineManifest,
        async (counts) => {
          await this.save('prepared-index-progress.json', {
            corpusHash: this.corpusHash,
            ...counts,
          });
        },
      );
      if (preparedCorpus.embeddingProfile)
        requireRealProfile(
          preparedCorpus.embeddingProfile,
          'sentence-transformers',
        );
    } catch (error) {
      preparedCorpus = null;
      indexError = codeOf(error);
    }
    const index: EvaluationPreparedIndex = {
      indexHash: preparedCorpus?.indexHash ?? null,
      embeddingProfile: preparedCorpus?.embeddingProfile ?? null,
      eligibleTotal: this.offlineManifest.length,
      indexedTotal: preparedCorpus?.indexedTotal ?? 0,
      warnings: preparedCorpus?.warnings ?? [],
      errorCode: indexError,
    };
    await this.save('prepared-index.json', index);
    for (const file of files) {
      const started = Date.now();
      try {
        if (
          file.parse.status !== 'SUCCEEDED' ||
          !file.pdfHash ||
          !file.resumeParseRunId ||
          !file.resumeVersionId ||
          !file.resumeId
        )
          throw failure('RECOMMENDATION_PARSE_REQUIRED');
        const parse = await this.prisma.resumeParseRun.findFirst({
          where: {
            publicId: file.resumeParseRunId,
            status: 'SUCCEEDED',
            resumeVersion: {
              publicId: file.resumeVersionId,
              resume: {
                publicId: file.resumeId,
                candidateProfileId: this.candidateProfileId,
                deletedAt: null,
              },
            },
          },
          select: {
            id: true,
            publicId: true,
            rawText: true,
            rawOutput: true,
            resumeVersion: {
              select: {
                fileObject: {
                  select: { sha256: true, deletedAt: true, mimeType: true },
                },
              },
            },
          },
        });
        if (
          !parse ||
          parse.resumeVersion.fileObject.deletedAt ||
          parse.resumeVersion.fileObject.sha256 !== file.pdfHash ||
          parse.resumeVersion.fileObject.mimeType !== 'application/pdf'
        )
          throw failure('RECOMMENDATION_SOURCE_UNAVAILABLE');
        const resume = buildResumeRecommendationEvidence(parse);
        if (!preparedCorpus)
          throw failure(indexError ?? 'RECOMMENDATION_INDEX_INCOMPLETE');
        const actualEmbedding = preparedCorpus.embeddingProfile;
        const key = hash({
          candidate: this.candidateProfileId.toString(),
          pdfHash: file.pdfHash,
          parseId: parse.publicId,
          sourceHash: resume.sourceHash,
          queryContextHash: sha256(resume.retrievalText),
          indexHash: preparedCorpus.indexHash,
          embeddingProfile: actualEmbedding,
          retrievalPolicy: RECOMMENDATION_RETRIEVAL_POLICY,
        });
        const cache = await this.readJson<RetrievalCache | null>(
          `retrieval-${key}.json`,
          null,
        );
        let items: RecommendationCorpusRetrievedItem[];
        let indexedTotal: number;
        let embeddingProfile: EmbeddingProfileIdentity | null;
        if (
          cache &&
          cache.key === key &&
          cache.indexHash === preparedCorpus.indexHash &&
          same(cache.embeddingProfile, actualEmbedding)
        ) {
          if (
            actualEmbedding &&
            !same(await this.embeddings.getProfile(), actualEmbedding)
          )
            throw failure('RECOMMENDATION_EMBEDDING_PROFILE_CHANGED');
          if (
            !Array.isArray(cache.items) ||
            cache.indexedTotal !== preparedCorpus.indexedTotal
          )
            throw failure('RECOMMENDATION_CHECKPOINT_INVALID');
          const contextHashes = new Map(
            preparedCorpus.candidates.map((candidate) => [
              candidate.jobVersionId.toString(),
              candidate.sourceHash,
            ]),
          );
          const documents = await this.loadDocuments(
            cache.items.map((item) => item.jobVersionId),
          );
          const byId = new Map(
            documents.map((document) => [
              document.entry.jobVersionId,
              document,
            ]),
          );
          items = cache.items.map((cached) => {
            const document = byId.get(cached.jobVersionId);
            if (
              !document ||
              cached.sourceHash !== contextHashes.get(cached.jobVersionId) ||
              sha256(document.evidence.retrievalText) !== cached.sourceHash ||
              !Number.isFinite(cached.retrievalSimilarity) ||
              cached.retrievalSimilarity < -1 ||
              cached.retrievalSimilarity > 1
            )
              throw failure('RECOMMENDATION_CHECKPOINT_INVALID');
            const request = buildRecommendationPairRequest(
              parse.publicId,
              document.entry.jobVersionPublicId,
              resume,
              document.evidence,
            );
            return {
              jobVersionId: BigInt(document.entry.jobVersionId),
              jobVersionPublicId: document.entry.jobVersionPublicId,
              publishedAt: Date.parse(document.entry.publishedAt),
              retrievalSimilarity: cached.retrievalSimilarity,
              jobSourceHash: document.entry.sourceHash,
              jobEvidence: document.evidence,
              request,
            };
          });
          indexedTotal = cache.indexedTotal;
          embeddingProfile = cache.embeddingProfile;
          if (
            items.length !== Math.min(50, indexedTotal) ||
            indexedTotal !== preparedCorpus.indexedTotal ||
            new Set(items.map((item) => item.jobVersionId)).size !==
              items.length
          )
            throw failure('RECOMMENDATION_CHECKPOINT_INVALID');
        } else {
          const retrieved = await this.corpus.retrieveFromPreparedCorpus({
            parseRun: parse,
            resumeEvidence: resume,
            preparedCorpus,
          });
          items = retrieved.items;
          indexedTotal = retrieved.indexedTotal;
          embeddingProfile = retrieved.embeddingProfile;
          if (!same(embeddingProfile, actualEmbedding))
            throw failure('RECOMMENDATION_EMBEDDING_PROFILE_CHANGED');
          await this.save(`retrieval-${key}.json`, {
            key,
            indexHash: preparedCorpus.indexHash,
            embeddingProfile,
            indexedTotal,
            items: items.map((item) => ({
              jobVersionId: item.jobVersionId.toString(),
              retrievalSimilarity: item.retrievalSimilarity,
              sourceHash: sha256(item.jobEvidence.retrievalText),
            })),
          } satisfies RetrievalCache);
        }
        const prepared: Prepared = {
          file,
          parse,
          resume,
          pairs: new Map(),
          semantic: [],
          embeddingProfile,
          indexedTotal,
          elapsedMs: Date.now() - started,
          search: {
            examined: 0,
            directCandidates: 0,
            adjacentCandidates: 0,
            hardNegativeCandidates: 0,
          },
        };
        for (const item of items) {
          const pair = this.addPair(prepared, item, []);
          prepared.semantic.push(pair.pairId);
        }
        prepared.semantic
          .slice(0, 10)
          .forEach((id) => this.markPurpose(prepared, id, 'SEMANTIC_TOP10'));
        this.prepared.set(file.filename, prepared);
      } catch (error) {
        this.preparationErrors.set(file.filename, codeOf(error));
      }
    }
    await this.selectContrasts();
    await this.addManualContrasts();
    await this.flushReview();
    await this.loadPairCheckpoints();
    this.offline = files.map((file) => this.initialOutcome(file));
    await this.save('offline-outcomes.json', this.offline);
    return index;
  }

  /** One short, read-only repeatable-read query; only the deadline predicate is omitted. */
  private async snapshotOffline(): Promise<
    RecommendationCorpusManifestEntry[]
  > {
    return this.prisma.$transaction(
      async (db) => {
        await db.$executeRaw`SET TRANSACTION READ ONLY`;
        const rows = await db.$queryRaw<
          Array<{
            jobVersionId: bigint;
            jobVersionPublicId: string;
            sourceHash: string;
            publishedAt: Date;
          }>
        >(Prisma.sql`
        SELECT v.id AS "jobVersionId", v.public_id AS "jobVersionPublicId", v.published_at AS "publishedAt",
          encode(sha256(convert_to(
            '{"description":' || COALESCE(to_json(v.description)::text, 'null') ||
            ',"requirements":' || COALESCE(to_json(NULLIF(array_to_string(v.requirements, E'\n'), ''))::text, 'null') ||
            ',"responsibilities":' || COALESCE(to_json(v.responsibilities)::text, 'null') ||
            ',"summary":' || COALESCE(to_json(v.summary)::text, 'null') ||
            ',"title":' || COALESCE(to_json(v.title)::text, 'null') || '}', 'UTF8'
          )), 'hex') AS "sourceHash"
        FROM job_versions v
        JOIN jobs j ON j.id = v.job_id AND j.current_published_version_id = v.id
        JOIN companies c ON c.id = j.company_id
        WHERE v.version_status = 'PUBLISHED' AND v.published_at IS NOT NULL
          AND j.status = 'PUBLISHED' AND j.deleted_at IS NULL
          AND c.status = 'ACTIVE' AND c.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM applications a WHERE a.job_id = j.id AND a.candidate_profile_id = ${this.candidateProfileId})
        ORDER BY v.id ASC
      `);
        return rows.map((row) => ({
          ...row,
          jobVersionId: row.jobVersionId.toString(),
          publishedAt: row.publishedAt.toISOString(),
        }));
      },
      {
        isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
        timeout: 30_000,
      },
    );
  }

  private async loadDocuments(ids: string[]) {
    const manifest = new Map(
      this.offlineManifest.map((entry) => [entry.jobVersionId, entry]),
    );
    const result: Array<{
      entry: RecommendationCorpusManifestEntry;
      evidence: RecommendationEvidenceDocument;
      source: RecommendationJobSource;
    }> = [];
    for (let offset = 0; offset < ids.length; offset += 32) {
      const selected = ids.slice(offset, offset + 32);
      const sources = await this.jobs.findFrozenRecommendationCorpusPage(
        selected.map(BigInt),
        null,
        32,
      );
      if (sources.length !== selected.length)
        throw failure('RECOMMENDATION_CORPUS_CHANGED');
      const intelligence =
        await this.jobs.findSuccessfulRecommendationIntelligence(
          sources.map((source) => ({
            jobVersionId: source.id,
            sourceHash: jobIntelligenceSourceHash(source),
          })),
        );
      const byId = new Map(intelligence.map((run) => [run.jobVersionId, run]));
      for (const source of sources) {
        const entry = manifest.get(source.id.toString());
        if (
          !entry ||
          sourceHash(source) !== entry.sourceHash ||
          source.publicId !== entry.jobVersionPublicId ||
          source.publishedAt?.toISOString() !== entry.publishedAt
        )
          throw failure('RECOMMENDATION_CORPUS_CHANGED');
        result.push({
          entry,
          source,
          evidence: buildJobRecommendationEvidence(source, byId.get(source.id)),
        });
      }
    }
    return result;
  }

  private addPair(
    prepared: Prepared,
    item: RecommendationCorpusRetrievedItem,
    purposes: Purpose[],
  ): Pair {
    const pairId = hash({
      pdfHash: prepared.file.pdfHash,
      parseId: prepared.parse.publicId,
      resumeSourceHash: prepared.resume.sourceHash,
      jobVersionId: item.jobVersionPublicId,
      jobSourceHash: item.jobSourceHash,
      inputHash: item.request.inputHash,
    });
    let pair = prepared.pairs.get(pairId);
    if (!pair) {
      pair = { ...item, pairId, purposes: [] };
      prepared.pairs.set(pairId, pair);
    }
    for (const purpose of purposes)
      if (!pair.purposes.includes(purpose)) pair.purposes.push(purpose);
    this.pool.set(pairId, {
      pairId,
      pdfHash: prepared.file.pdfHash!,
      filename: prepared.file.filename,
      resumeParseRunId: prepared.parse.publicId,
      resumeSourceHash: prepared.resume.sourceHash,
      jobVersionId: pair.jobVersionPublicId,
      jobSourceHash: pair.jobSourceHash,
      purposes: pair.purposes,
      inputHash: pair.request.inputHash,
      resumeEvidence: prepared.resume.units,
      jobEvidence: pair.jobEvidence.units,
      requirements: pair.jobEvidence.requirements,
    });
    return pair;
  }
  private markPurpose(prepared: Prepared, id: string, purpose: Purpose): void {
    const pair = prepared.pairs.get(id);
    if (pair) this.addPair(prepared, pair, [purpose]);
  }

  /** Search labels are candidate suggestions, never ground truth. All frozen texts are examined. */
  private async selectContrasts(): Promise<void> {
    if (this.prepared.size === 0) return;
    type Candidate = { item: RecommendationCorpusRetrievedItem; score: number };
    const selections = new Map<
      Prepared,
      {
        direct: Candidate[];
        adjacent: Candidate[];
        negative: Candidate[];
        words: Set<string>;
        family: string | undefined;
      }
    >();
    for (const prepared of this.prepared.values()) {
      const occupational =
        prepared.resume.units
          .filter((unit) =>
            ['ROLE', 'RESPONSIBILITY', 'PROJECT'].includes(unit.kind),
          )
          .map((unit) => unit.text)
          .join('\n') || prepared.resume.retrievalText;
      const family = families
        .map((family) => ({
          family,
          count: prepared.resume.units.reduce(
            (n, unit) =>
              n +
              (family.expression.test(unit.text)
                ? unit.kind === 'ROLE'
                  ? 5
                  : 1
                : 0),
            0,
          ),
        }))
        .sort((a, b) => b.count - a.count)[0];
      selections.set(prepared, {
        direct: [],
        adjacent: [],
        negative: [],
        words: tokens(occupational),
        family: family?.count ? family.family.name : undefined,
      });
    }
    const retain = (list: Candidate[], candidate: Candidate, limit: number) => {
      list.push(candidate);
      list.sort(
        (a, b) =>
          b.score - a.score ||
          (a.item.jobVersionId < b.item.jobVersionId ? -1 : 1),
      );
      if (list.length > limit) list.pop();
    };
    for (let offset = 0; offset < this.offlineManifest.length; offset += 128) {
      const entries = this.offlineManifest.slice(offset, offset + 128);
      const documents = await this.loadDocuments(
        entries.map((entry) => entry.jobVersionId),
      );
      const structures = await this.prisma.jobVersion.findMany({
        where: {
          id: { in: entries.map((entry) => BigInt(entry.jobVersionId)) },
        },
        select: {
          id: true,
          experienceMinMonths: true,
          educationMinDegree: true,
          _count: { select: { skills: true } },
        },
      });
      const sparse = new Set(
        structures
          .filter(
            (source) =>
              source._count.skills +
                Number((source.experienceMinMonths ?? 0) > 0) +
                Number(!!source.educationMinDegree) <=
              1,
          )
          .map((source) => source.id),
      );
      for (const { entry, evidence, source } of documents) {
        const text = evidence.units
          .filter((unit) => unit.sourceField !== 'title')
          .map((unit) => unit.text)
          .join('\n');
        if (!text.trim()) continue;
        const jobWords = tokens(text);
        for (const [prepared, selection] of selections) {
          prepared.search.examined += 1;
          const overlap = [...selection.words].reduce(
            (sum, token) => sum + (jobWords.has(token) ? 1 : 0),
            0,
          );
          const item: RecommendationCorpusRetrievedItem = {
            jobVersionId: BigInt(entry.jobVersionId),
            jobVersionPublicId: entry.jobVersionPublicId,
            publishedAt: Date.parse(entry.publishedAt),
            retrievalSimilarity: -1,
            jobSourceHash: entry.sourceHash,
            jobEvidence: evidence,
            request: buildRecommendationPairRequest(
              prepared.parse.publicId,
              entry.jobVersionPublicId,
              prepared.resume,
              evidence,
            ),
          };
          const family = families.find(
            (family) => family.name === selection.family,
          );
          if (
            family?.expression.test(source.title) ||
            (!family && TECHNICAL.test(source.title) && overlap >= 3)
          ) {
            prepared.search.directCandidates += 1;
            retain(selection.direct, { item, score: overlap }, 3);
          } else if (TECHNICAL.test(source.title) && overlap >= 2) {
            prepared.search.adjacentCandidates += 1;
            retain(selection.adjacent, { item, score: overlap }, 3);
          }
          if (
            NONTECHNICAL.test(source.title) &&
            sparse.has(BigInt(entry.jobVersionId))
          ) {
            prepared.search.hardNegativeCandidates += 1;
            // Sparse structured requirements, but preserve the full actual responsibility text for review.
            retain(
              selection.negative,
              { item, score: -evidence.requirements.length },
              5,
            );
          }
        }
      }
    }
    for (const [prepared, selection] of selections) {
      for (const [candidates, purpose] of [
        [selection.direct, 'CONTRAST_DIRECT_CANDIDATE'],
        [selection.adjacent, 'CONTRAST_ADJACENT_CANDIDATE'],
        [selection.negative, 'CONTRAST_HARD_NEGATIVE_CANDIDATE'],
      ] as const) {
        const category =
          purpose === 'CONTRAST_DIRECT_CANDIDATE'
            ? 'DIRECT'
            : purpose === 'CONTRAST_ADJACENT_CANDIDATE'
              ? 'ADJACENT'
              : 'HARD_NEGATIVES';
        // Explicit choices replace suggestions, never the evidence/category gates.
        const explicit = this.labels.selections?.some(
          (entry) =>
            entry.pdfHash === prepared.file.pdfHash &&
            entry.purpose === purpose,
        );
        const unavailable = this.labels.availability.some(
          (entry) =>
            entry.pdfHash === prepared.file.pdfHash &&
            entry.resumeSourceHash === prepared.resume.sourceHash &&
            entry.corpusHash === this.corpusHash &&
            entry.category === category &&
            entry.status === 'UNAVAILABLE' &&
            reviewerValid(entry.reviewer),
        );
        if (explicit || unavailable) continue;
        for (const { item } of candidates)
          this.addPair(prepared, item, [purpose]);
      }
    }
  }

  /** Explicit real-source selections supplement suggestions, never their labels. */
  private async addManualContrasts(): Promise<void> {
    const selections = this.labels.selections ?? [];
    if (!Array.isArray(selections))
      throw failure('RECOMMENDATION_LABELS_INVALID');
    if (!selections.length) return;
    const manifest = new Map(
      this.offlineManifest.map((entry) => [entry.jobVersionPublicId, entry]),
    );
    const selectedIds = new Set<string>();
    for (const selection of selections) {
      if (
        !selection ||
        !manifest.has(selection.jobVersionId) ||
        !this.files.some((file) => file.pdfHash === selection.pdfHash) ||
        !(
          selection.purpose === 'CONTRAST_DIRECT_CANDIDATE' ||
          selection.purpose === 'CONTRAST_ADJACENT_CANDIDATE' ||
          selection.purpose === 'CONTRAST_HARD_NEGATIVE_CANDIDATE'
        )
      )
        throw failure('RECOMMENDATION_CONTRAST_SELECTION_INVALID');
      selectedIds.add(manifest.get(selection.jobVersionId)!.jobVersionId);
    }
    const documents = await this.loadDocuments([...selectedIds]);
    const byPublicId = new Map(
      documents.map((document) => [
        document.entry.jobVersionPublicId,
        document,
      ]),
    );
    for (const selection of selections) {
      const document = byPublicId.get(selection.jobVersionId)!;
      for (const prepared of this.prepared.values()) {
        if (prepared.file.pdfHash !== selection.pdfHash) continue;
        let retrievalSimilarity = -1;
        for (const pair of prepared.pairs.values()) {
          if (pair.jobVersionPublicId === selection.jobVersionId) {
            retrievalSimilarity = pair.retrievalSimilarity;
            break;
          }
        }
        this.addPair(
          prepared,
          {
            jobVersionId: BigInt(document.entry.jobVersionId),
            jobVersionPublicId: document.entry.jobVersionPublicId,
            publishedAt: Date.parse(document.entry.publishedAt),
            retrievalSimilarity,
            jobSourceHash: document.entry.sourceHash,
            jobEvidence: document.evidence,
            request: buildRecommendationPairRequest(
              prepared.parse.publicId,
              document.entry.jobVersionPublicId,
              prepared.resume,
              document.evidence,
            ),
          },
          [selection.purpose],
        );
      }
    }
  }

  private async flushReview(): Promise<void> {
    const existing = new Map(
      this.labels.labels.map((label) => [label.pairId, label]),
    );
    for (const pair of this.pool.values()) {
      const old = existing.get(pair.pairId);
      if (
        !old ||
        old.resumeSourceHash !== pair.resumeSourceHash ||
        old.jobSourceHash !== pair.jobSourceHash
      ) {
        existing.set(pair.pairId, {
          pairId: pair.pairId,
          resumeSourceHash: pair.resumeSourceHash,
          jobSourceHash: pair.jobSourceHash,
          label: 'UNREVIEWED',
          sourceRefs: [],
          rationale: '',
          reviewer: null,
        });
      }
    }
    this.labels.labels = [...existing.values()];
    for (const prepared of this.prepared.values()) {
      for (const category of [
        'DIRECT',
        'ADJACENT',
        'HARD_NEGATIVES',
      ] as const) {
        if (
          !this.labels.availability.some(
            (entry) =>
              entry.pdfHash === prepared.file.pdfHash &&
              entry.category === category &&
              entry.resumeSourceHash === prepared.resume.sourceHash &&
              entry.corpusHash === this.corpusHash,
          )
        )
          this.labels.availability.push({
            pdfHash: prepared.file.pdfHash!,
            resumeSourceHash: prepared.resume.sourceHash,
            corpusHash: this.corpusHash,
            category,
            status: 'UNREVIEWED',
            reason: '',
            sourceRefs: [],
            reviewer: null,
          });
      }
    }
    await this.save('review-pool.json', {
      version: 1,
      reviewerPolicy:
        'Parent assistant engineer/source review; not independent human validation; do not use configured LLM as judge',
      instructions:
        'Review original sanitized units, not titles alone. Complete two-sided exact sourceRefs, rationale and reviewer. Candidate purposes are search suggestions, NOT truth. Availability UNAVAILABLE needs source-reviewed explanation and references, not inferred title mismatch.',
      sparseStructuredRequirementPolicy:
        'At most one structured skill/positive-experience/education requirement; an explicit zero-month minimum is not a positive fit signal.',
      snapshotAt: this.snapshotAt,
      corpusHash: this.corpusHash,
      searches: [...this.prepared.values()].map((prepared) => ({
        pdfHash: prepared.file.pdfHash,
        ...prepared.search,
      })),
      pairs: [...this.pool.values()],
    });
    await this.save('labels.json', this.labels);
  }

  private validLabel(
    label: ReviewLabel | undefined,
    pair: ReviewPair,
  ): label is ReviewLabel {
    if (
      !label ||
      LABELS[label.label] !== true ||
      label.resumeSourceHash !== pair.resumeSourceHash ||
      label.jobSourceHash !== pair.jobSourceHash ||
      !reviewerValid(label.reviewer) ||
      typeof label.rationale !== 'string' ||
      !label.rationale.trim() ||
      !Array.isArray(label.sourceRefs)
    )
      return false;
    const prepared = this.prepared.get(pair.filename);
    const sources = prepared?.pairs.get(pair.pairId);
    if (!prepared || !sources) return false;
    return (
      label.sourceRefs.every(
        (ref) =>
          !!ref &&
          (ref.source === 'RESUME' || ref.source === 'JOB') &&
          typeof ref.unitId === 'string' &&
          typeof ref.quote === 'string' &&
          validateRecommendationSourceQuote(
            ref.source === 'RESUME' ? prepared.resume : sources.jobEvidence,
            ref.unitId,
            ref.quote,
          ),
      ) &&
      ['RESUME', 'JOB'].every((side) =>
        label.sourceRefs.some((ref) => ref.source === side),
      )
    );
  }

  async requireContrastLabels(): Promise<void> {
    this.labels = await this.readJson('labels.json', this.labels);
    const byId = new Map(
      this.labels.labels.map((label) => [label.pairId, label]),
    );
    let missing = false;
    for (const pair of this.pool.values()) {
      if (
        pair.purposes.some((purpose) => purpose.startsWith('CONTRAST_')) &&
        !this.validLabel(byId.get(pair.pairId), pair)
      )
        missing = true;
    }
    for (const prepared of this.prepared.values()) {
      for (const category of [
        'DIRECT',
        'ADJACENT',
        'HARD_NEGATIVES',
      ] as const) {
        const relevant = [...prepared.pairs.values()]
          .filter((pair) =>
            pair.purposes.some((purpose) => purpose.startsWith('CONTRAST_')),
          )
          .filter((pair) => {
            const label = byId.get(pair.pairId);
            return (
              this.validLabel(label, this.pool.get(pair.pairId)!) &&
              (category === 'HARD_NEGATIVES'
                ? pair.purposes.includes('CONTRAST_HARD_NEGATIVE_CANDIDATE') &&
                  label.label === 'UNRELATED'
                : label.label === category)
            );
          });
        if (relevant.length >= (category === 'HARD_NEGATIVES' ? 3 : 1))
          continue;
        const availability = this.labels.availability.find(
          (entry) =>
            entry.pdfHash === prepared.file.pdfHash &&
            entry.category === category &&
            entry.resumeSourceHash === prepared.resume.sourceHash &&
            entry.corpusHash === this.corpusHash,
        );
        if (
          !availability ||
          availability.status !== 'UNAVAILABLE' ||
          !reviewerValid(availability.reviewer) ||
          typeof availability.reason !== 'string' ||
          !availability.reason.trim() ||
          !Array.isArray(availability.sourceRefs)
        ) {
          missing = true;
          continue;
        }
        if (category === 'HARD_NEGATIVES' && relevant.length > 0) {
          missing = true;
          continue;
        }
        // Empty corpus/search can be honestly unavailable. Otherwise actual reviewed source references are mandatory.
        if (
          prepared.pairs.size &&
          (!availability.sourceRefs.length ||
            !availability.sourceRefs.every((ref) => {
              const pair = prepared.pairs.get(ref.pairId);
              return (
                !!pair &&
                typeof ref.unitId === 'string' &&
                typeof ref.quote === 'string' &&
                validateRecommendationSourceQuote(
                  pair.jobEvidence,
                  ref.unitId,
                  ref.quote,
                )
              );
            }))
        )
          missing = true;
      }
    }
    await this.flushReview();
    if (missing) throw failure(REVIEW_REQUIRED);
    this.contrastApproved = true;
  }

  private async loadPairCheckpoints(): Promise<void> {
    let text: string;
    try {
      text = await readFile(join(this.outputDir, 'pairs.jsonl'), 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    for (const line of text.split('\n').filter(Boolean)) {
      let record: PairRecord;
      try {
        record = JSON.parse(line) as PairRecord;
      } catch {
        throw failure('RECOMMENDATION_CHECKPOINT_INVALID');
      }
      if (
        record.version === 1 &&
        record.candidateProfileId === this.candidateProfileId.toString() &&
        record.corpusHash === this.corpusHash
      )
        this.records.set(record.pairId, record);
    }
  }
  private async flushPairs(): Promise<void> {
    const path = join(this.outputDir, 'pairs.jsonl');
    const temporary = `${path}.${process.pid}.tmp`;
    await writeFile(
      temporary,
      [...this.records.values()]
        .map((record) => JSON.stringify(record))
        .join('\n') + (this.records.size ? '\n' : ''),
      { mode: 0o600 },
    );
    await rename(temporary, path);
  }
  private initialOutcome(file: EvaluationFile): OfflineOutcome {
    const prepared = this.prepared.get(file.filename);
    return {
      filename: file.filename,
      pdfHash: file.pdfHash,
      status: prepared ? 'BLOCKED' : 'FAILED',
      errorCode: prepared
        ? 'RECOMMENDATION_EVALUATION_PENDING'
        : (this.preparationErrors.get(file.filename) ??
          file.parse.errorCode ??
          'RECOMMENDATION_PARSE_REQUIRED'),
      parseStatus: file.parse.status,
      parseErrorCode: file.parse.errorCode,
      pairTotal: prepared?.pairs.size ?? 0,
      unattemptedTotal: prepared?.pairs.size ?? 0,
      eligibleTotal: this.offlineManifest.length,
      indexedTotal: prepared?.indexedTotal ?? 0,
      retrievedTotal: prepared?.semantic.length ?? 0,
      assessedTotal: 0,
      assessmentFailedTotal: 0,
      rankedTotal: 0,
      elapsedMs: prepared?.elapsedMs ?? 0,
      semanticOrder: prepared?.semantic ?? [],
      assessedOrder: [],
    };
  }

  async runOffline(): Promise<void> {
    if (!this.contrastApproved) throw failure(REVIEW_REQUIRED);
    await this.assertCandidate();
    this.offline = [];
    for (const file of this.files) {
      const outcome = this.initialOutcome(file);
      this.offline.push(outcome);
      const prepared = this.prepared.get(file.filename);
      if (!prepared) continue;
      const started = Date.now();
      try {
        if (prepared.pairs.size === 0)
          throw failure('RECOMMENDATION_NO_REAL_PAIR_EVALUATION');
        const metadata = await this.assessment.getProfile().catch(() => null);
        if (metadata?.state === 'DISABLED') throw failure('LLM_DISABLED');
        let profile: RecommendationLlmProfile | null =
          metadata?.state === 'READY' ? metadata.profile : null;
        if (profile) requireRealProfile(profile, 'huggingface');
        if (
          profile &&
          (profile.promptVersion !== RECOMMENDATION_PROMPT_VERSION ||
            profile.schemaVersion !== RECOMMENDATION_SCHEMA_VERSION)
        )
          throw failure('RECOMMENDATION_LLM_PROFILE_CHANGED');
        for (const pair of prepared.pairs.values()) {
          const pairStarted = Date.now();
          const previous = this.records.get(pair.pairId);
          let record: PairRecord = {
            version: 1,
            candidateProfileId: this.candidateProfileId.toString(),
            pdfHash: file.pdfHash!,
            resumeParseRunId: prepared.parse.publicId,
            resumeSourceHash: prepared.resume.sourceHash,
            corpusHash: this.corpusHash,
            embeddingProfile: prepared.embeddingProfile,
            pairId: pair.pairId,
            jobVersionId: pair.jobVersionPublicId,
            jobSourceHash: pair.jobSourceHash,
            inputHash: pair.request.inputHash,
            assessmentKey: null,
            status: 'FAILED',
            assessment: null,
            relevance: null,
            errorCode: null,
            purposes: pair.purposes,
            retrievalSimilarity: pair.retrievalSimilarity,
            elapsedMs: 0,
            reused: false,
          };
          try {
            let result: AssessmentResult | undefined;
            if (
              profile &&
              previous?.status === 'SUCCEEDED' &&
              previous.assessment &&
              previous.assessmentKey ===
                recommendationAssessmentKey(pair.request.inputHash, profile) &&
              previous.inputHash === pair.request.inputHash &&
              previous.candidateProfileId ===
                this.candidateProfileId.toString() &&
              previous.pdfHash === file.pdfHash &&
              previous.resumeParseRunId === prepared.parse.publicId &&
              previous.jobVersionId === pair.jobVersionPublicId &&
              same(previous.assessment.profile, profile) &&
              same(previous.embeddingProfile, prepared.embeddingProfile) &&
              previous.resumeSourceHash === prepared.resume.sourceHash &&
              previous.jobSourceHash === pair.jobSourceHash
            ) {
              result = this.assessment.validate(
                previous.assessment,
                pair.request,
                prepared.resume,
                pair.jobEvidence,
              );
              record.reused = true;
            }
            if (!result) {
              for (let attempt = 0; ; attempt++) {
                try {
                  result = await this.assessment.assess(
                    pair.request,
                    prepared.resume,
                    pair.jobEvidence,
                  );
                  break;
                } catch (error) {
                  if (!RETRYABLE[codeOf(error)] || attempt >= 4) throw error;
                  await sleep(Math.min(30_000, 2_000 * 2 ** attempt));
                }
              }
            }
            requireRealProfile(result.assessment.profile, 'huggingface');
            if (profile && !same(profile, result.assessment.profile))
              throw failure('RECOMMENDATION_LLM_PROFILE_CHANGED');
            profile ??= result.assessment.profile;
            record = {
              ...record,
              status: 'SUCCEEDED',
              assessment: result.assessment,
              relevance: result.relevance,
              assessmentKey: result.assessmentKey,
            };
          } catch (error) {
            record.errorCode = codeOf(error);
          }
          record.elapsedMs = Date.now() - pairStarted;
          this.records.set(pair.pairId, record);
          if (record.status === 'SUCCEEDED') outcome.assessedTotal += 1;
          else outcome.assessmentFailedTotal += 1;
          outcome.unattemptedTotal -= 1;
          await this.flushPairs();
          if (record.errorCode === 'RECOMMENDATION_LLM_PROFILE_CHANGED')
            throw failure(record.errorCode);
        }
        const records = [...prepared.pairs.keys()].map((id) =>
          this.records.get(id)!,
        );
        outcome.assessedTotal = records.filter(
          (record) => record.status === 'SUCCEEDED',
        ).length;
        outcome.assessmentFailedTotal = records.length - outcome.assessedTotal;
        const ranked = this.rank(prepared);
        outcome.assessedOrder = ranked.map((entry) => entry.pairId);
        outcome.rankedTotal = ranked.length;
        ranked
          .slice(0, 10)
          .forEach((entry) =>
            this.markPurpose(prepared, entry.pairId, 'ASSESSED_TOP10'),
          );
        outcome.status = outcome.assessmentFailedTotal ? 'FAILED' : 'SUCCEEDED';
        outcome.errorCode = outcome.assessmentFailedTotal
          ? 'RECOMMENDATION_PAIR_FAILURES'
          : null;
      } catch (error) {
        outcome.status = 'FAILED';
        outcome.errorCode = codeOf(error);
      }
      outcome.elapsedMs += Date.now() - started;
      await this.save('offline-outcomes.json', this.offline);
    }
    await this.flushReview();
  }

  private rank(prepared: Prepared) {
    return [...prepared.pairs.values()]
      .flatMap((pair) => {
        const record = this.records.get(pair.pairId);
        if (record?.status !== 'SUCCEEDED' || !record.assessment) return [];
        const validated = this.assessment.validate(
          record.assessment,
          pair.request,
          prepared.resume,
          pair.jobEvidence,
        );
        requireRealProfile(validated.assessment.profile, 'huggingface');
        const rank = rankAssessedRecommendation({
          jobVersionId: pair.jobVersionId,
          publishedAt: pair.publishedAt,
          retrievalSimilarity: pair.retrievalSimilarity,
          assessment: validated.assessment,
          requiredRequirementIds: new Set(
            pair.request.requirements
              .filter((requirement) => requirement.priority === 'REQUIRED')
              .map((requirement) => requirement.id),
          ),
        });
        // Contrast-only examples do not enter the production-like final retrieval list.
        return prepared.semantic.includes(pair.pairId) && rank.relevanceBand > 0
          ? [{ ...rank, pairId: pair.pairId }]
          : [];
      })
      .sort(compareAssessedRecommendations);
  }

  private async collectLive(outcomes: EvaluationLiveOutcome[]) {
    const reports: Array<Record<string, unknown>> = [];
    for (const file of this.files) {
      const outcome = outcomes.find((entry) => entry.pdfHash === file.pdfHash);
      const errors: string[] = [];
      const prepared = this.prepared.get(file.filename);
      if (!outcome || outcome.status !== 'SUCCEEDED' || !outcome.runId)
        errors.push(
          outcome?.errorCode ?? 'RECOMMENDATION_LIVE_OUTCOME_MISSING',
        );
      if (!prepared || !outcome?.runId) {
        reports.push({
          filename: file.filename,
          pdfHash: file.pdfHash,
          status: 'FAILED',
          passed: false,
          errors,
        });
        continue;
      }
      try {
        const run = await this.prisma.candidateJobRecommendationRun.findFirst({
          where: {
            publicId: outcome.runId,
            candidateProfileId: this.candidateProfileId,
          },
          include: {
            resume: true,
            resumeVersion: {
              include: {
                fileObject: {
                  select: { sha256: true, deletedAt: true, mimeType: true },
                },
              },
            },
            resumeParseRun: true,
            items: {
              include: {
                jobVersion: {
                  select: {
                    id: true,
                    publicId: true,
                    title: true,
                    summary: true,
                    description: true,
                    responsibilities: true,
                    requirements: true,
                    publishedAt: true,
                  },
                },
              },
            },
          },
        });
        if (!run) {
          reports.push({
            filename: file.filename,
            pdfHash: file.pdfHash,
            status: 'FAILED',
            passed: false,
            errors: [...errors, 'RECOMMENDATION_RUN_UNAVAILABLE'],
          });
          continue;
        }
        if (run.embeddingProfile !== null || run.indexedTotal > 0)
          requireRealProfile(run.embeddingProfile, 'sentence-transformers');
        if (run.llmProfile !== null || run.assessedTotal > 0)
          requireRealProfile(run.llmProfile, 'huggingface');
        if (
          run.resume.deletedAt ||
          run.resume.publicId !== file.resumeId ||
          run.resumeVersion.publicId !== file.resumeVersionId ||
          run.resumeVersion.fileObject.sha256 !== file.pdfHash ||
          run.resumeVersion.fileObject.deletedAt ||
          run.resumeVersion.fileObject.mimeType !== 'application/pdf' ||
          run.resumeParseRun.publicId !== file.resumeParseRunId ||
          run.sourceHash !== prepared.resume.sourceHash ||
          buildResumeRecommendationEvidence(run.resumeParseRun).sourceHash !==
            prepared.resume.sourceHash
        )
          errors.push('RECOMMENDATION_SOURCE_MISMATCH');
        if (
          run.status !== 'SUCCEEDED' ||
          run.assessmentFailedTotal !== 0 ||
          run.completion !== 'COMPLETE'
        )
          errors.push('RECOMMENDATION_LIVE_INCOMPLETE');
        if (!outcome.cacheReused)
          errors.push('RECOMMENDATION_CACHE_NOT_REUSED');
        if (!outcome.pageIdentityPreserved)
          errors.push('RECOMMENDATION_PAGE_IDENTITY_CHANGED');
        const filters = run.filters as {
          employmentType: string | null;
          workplaceType: string | null;
          location: string | null;
          industryId: string[];
        };
        const eligible = await this.jobs.findCandidateRecommendationVersions({
          candidateProfileId: this.candidateProfileId,
          now: new Date(),
          employmentType: filters.employmentType ?? undefined,
          workplaceType: filters.workplaceType ?? undefined,
          location: filters.location ?? undefined,
          industryId: filters.industryId,
          versionIds: run.items.map((item) => item.jobVersionId),
          take: 50,
        });
        const eligibleIds = new Set(eligible.map((version) => version.id));
        const currentManifest = await this.corpus.getManifest({
          candidateProfileId: this.candidateProfileId,
          now: new Date(),
          employmentType: filters.employmentType ?? undefined,
          workplaceType: filters.workplaceType ?? undefined,
          location: filters.location ?? undefined,
          industryId: filters.industryId,
        });
        if (hash(run.corpusManifest) !== run.corpusHash)
          errors.push('RECOMMENDATION_CORPUS_INVALID');
        let citations = 0;
        const deterministic: RankedRecommendation[] = [];
        const pairIds = new Map<bigint, string>();
        const judgments = new Map<string, RecommendationRelevance>();
        const semantic = [...run.items]
          .filter((item) => eligibleIds.has(item.jobVersionId))
          .sort(
            (a, b) =>
              b.retrievalSimilarity - a.retrievalSimilarity ||
              (b.jobVersion.publishedAt?.getTime() ?? 0) -
                (a.jobVersion.publishedAt?.getTime() ?? 0) ||
              (a.jobVersionId < b.jobVersionId ? -1 : 1),
          );
        const final = [...run.items]
          .filter(
            (item) => item.rank !== null && eligibleIds.has(item.jobVersionId),
          )
          .sort((a, b) => a.rank! - b.rank!);
        for (const item of run.items) {
          try {
            const stored = item.sourceEvidence as unknown as {
              request: RecommendationPairAssessmentRequest;
              jobEvidence: RecommendationEvidenceDocument;
            };
            const jobSource = {
              ...item.jobVersion,
              requirements: joinLines(item.jobVersion.requirements),
            };
            if (
              !stored?.jobEvidence ||
              sourceHash(jobSource) !== item.jobSourceHash ||
              stored.jobEvidence.sourceHash !== item.jobSourceHash
            )
              throw failure('RECOMMENDATION_CORPUS_CHANGED');
            this.validateOriginalJob(stored.jobEvidence, jobSource);
            const request = buildRecommendationPairRequest(
              prepared.parse.publicId,
              item.jobVersion.publicId,
              prepared.resume,
              stored.jobEvidence,
            );
            if (
              !same(request, stored.request) ||
              item.inputHash !== request.inputHash
            )
              throw failure('PAIR_ASSESSMENT_INVALID_EVIDENCE');
            if (item.assessmentStatus === 'SUCCEEDED') {
              const validated = this.assessment.validate(
                item.assessment,
                request,
                prepared.resume,
                stored.jobEvidence,
              );
              if (
                validated.assessmentKey !== item.assessmentKey ||
                !same(validated.assessment.profile, run.llmProfile) ||
                validated.relevance !== item.relevance
              )
                throw failure('PAIR_ASSESSMENT_INVALID_EVIDENCE');
              const ranked = rankAssessedRecommendation({
                jobVersionId: item.jobVersionId,
                publishedAt: item.jobVersion.publishedAt?.getTime() ?? 0,
                retrievalSimilarity: item.retrievalSimilarity,
                assessment: validated.assessment,
                requiredRequirementIds: new Set(
                  request.requirements
                    .filter((unit) => unit.priority === 'REQUIRED')
                    .map((unit) => unit.id),
                ),
              });
              if (
                eligibleIds.has(item.jobVersionId) &&
                ranked.relevanceBand > 0
              )
                deterministic.push(ranked);
              citations += [
                validated.assessment.role,
                validated.assessment.responsibilities,
                validated.assessment.domain,
                ...validated.assessment.requirements,
              ].reduce(
                (count, judgment) => count + judgment.citations.length,
                0,
              );
              if (item.rank !== null && !POSITIVE[validated.relevance])
                throw failure('RECOMMENDATION_INVALID_FINAL_RELEVANCE');
            } else if (item.rank !== null)
              throw failure('RECOMMENDATION_UNASSESSED_FINAL_ITEM');
            const purposes: Purpose[] = [];
            if (semantic.slice(0, 10).includes(item))
              purposes.push('SEMANTIC_TOP10');
            if (final.slice(0, 10).includes(item))
              purposes.push('ASSESSED_TOP10');
            const pair = this.addPair(
              prepared,
              {
                jobVersionId: item.jobVersionId,
                jobVersionPublicId: item.jobVersion.publicId,
                publishedAt: item.jobVersion.publishedAt?.getTime() ?? 0,
                retrievalSimilarity: item.retrievalSimilarity,
                jobSourceHash: item.jobSourceHash,
                jobEvidence: stored.jobEvidence,
                request,
              },
              purposes,
            );
            pairIds.set(item.jobVersionId, pair.pairId);
            if (item.assessmentStatus === 'SUCCEEDED')
              judgments.set(
                pair.pairId,
                item.relevance as RecommendationRelevance,
              );
          } catch (error) {
            errors.push(codeOf(error));
          }
        }
        // A stale rank may remain stored after a job closes; only currently eligible publication is checked.
        const expectedRanks = final.map((item) => item.rank);
        if (new Set(expectedRanks).size !== expectedRanks.length)
          errors.push('RECOMMENDATION_DUPLICATE_FINAL_RANK');
        deterministic.sort(compareAssessedRecommendations);
        if (
          !same(
            deterministic.map((item) => item.jobVersionId.toString()),
            final.map((item) => item.jobVersionId.toString()),
          )
        )
          errors.push('RECOMMENDATION_FINAL_ORDER_INVALID');
        this.liveProofs.set(file.filename, {
          semantic: semantic
            .filter((item) => eligibleIds.has(item.jobVersionId))
            .flatMap((item) =>
              pairIds.has(item.jobVersionId)
                ? [pairIds.get(item.jobVersionId)!]
                : [],
            ),
          final: final.flatMap((item) =>
            pairIds.has(item.jobVersionId)
              ? [pairIds.get(item.jobVersionId)!]
              : [],
          ),
          judgments,
          eligiblePublicIds: new Set(
            currentManifest.entries.map((entry) => entry.jobVersionPublicId),
          ),
        });
        reports.push({
          filename: file.filename,
          pdfHash: file.pdfHash,
          runId: run.publicId,
          status: run.status,
          passed: errors.length === 0,
          errors: [...new Set(errors)],
          validatedCitationCount: citations,
          publishedCount: final.length,
          liveEligibleCount: currentManifest.entries.length,
          visibleShortlistTotal: eligibleIds.size,
          embeddingProfile: run.embeddingProfile,
          llmProfile: run.llmProfile,
          coverage: {
            eligibleTotal: run.eligibleTotal,
            indexedTotal: run.indexedTotal,
            retrievedTotal: run.retrievedTotal,
            assessedTotal: run.assessedTotal,
            assessmentFailedTotal: run.assessmentFailedTotal,
            rankedTotal: run.rankedTotal,
          },
          observedModes: outcome.observedModes,
          transitionObserved:
            outcome.observedModes.includes('PROVISIONAL') &&
            outcome.observedModes.includes('ASSESSED'),
          transitionGate:
            'Parent supplied-PDF browser scenario; cached terminal-only CLI observations are legitimate',
          cacheReused: outcome.cacheReused,
          pageIdentityPreserved: outcome.pageIdentityPreserved,
          elapsedMs: outcome.elapsedMs,
        });
      } catch (error) {
        reports.push({
          filename: file.filename,
          pdfHash: file.pdfHash,
          runId: outcome.runId,
          status: 'FAILED',
          passed: false,
          errors: [...new Set([...errors, codeOf(error)])],
        });
      }
    }
    return reports;
  }

  private validateOriginalJob(
    document: RecommendationEvidenceDocument,
    source: RecommendationJobSource,
  ): void {
    for (const requirement of document.requirements) {
      const backing = document.units.find(
        (unit) => unit.id === requirement.jobUnitId,
      );
      if (!backing || backing.text !== requirement.text)
        throw failure('PAIR_ASSESSMENT_INVALID_EVIDENCE');
    }
    for (const unit of document.units) {
      const span = document.spans[unit.id];
      if (!span || span.sourceField === 'rawText')
        throw failure('PAIR_ASSESSMENT_INVALID_EVIDENCE');
      const original = (source[span.sourceField] ?? '').replace(/\r\n?/g, '\n');
      if (
        original.slice(span.start, span.end) !== span.original ||
        sanitizeRecommendationText(original).slice(span.start, span.end) !==
          span.sanitized ||
        span.sanitized !== unit.text
      )
        throw failure('PAIR_ASSESSMENT_INVALID_EVIDENCE');
    }
  }

  private metrics(order: string[], reviewedPool: ReviewLabel[]) {
    const labels = new Map(
      reviewedPool.map((label) => [label.pairId, label.label]),
    );
    const gain = (label: string | undefined) =>
      label === 'DIRECT' ? 3 : label === 'ADJACENT' ? 1 : 0;
    const top = order.slice(0, 10);
    if (top.some((id) => !labels.has(id)))
      return {
        reviewed: false,
        precisionAt10: null,
        ndcgAt10: null,
        returnedCount: top.length,
      };
    const dcg = top.reduce(
      (sum, id, index) => sum + gain(labels.get(id)) / Math.log2(index + 2),
      0,
    );
    const ideal = [...labels.values()]
      .map(gain)
      .sort((a, b) => b - a)
      .slice(0, 10)
      .reduce<number>(
        (sum, value, index) => sum + value / Math.log2(index + 2),
        0,
      );
    return {
      reviewed: true,
      precisionAt10: top.filter((id) => gain(labels.get(id)) > 0).length / 10,
      ndcgAt10: ideal ? dcg / ideal : null,
      returnedCount: top.length,
      denominator: 10,
      relevantInReviewedPool: [...labels.values()].filter(
        (label) => gain(label) > 0,
      ).length,
    };
  }

  async verifyAndSummarize(
    liveOutcomes: EvaluationLiveOutcome[],
    requestedModes: Array<'live' | 'offline'>,
  ): Promise<{ passed: boolean; summaryPath: string }> {
    await this.assertCandidate();
    const live = requestedModes.includes('live')
      ? await this.collectLive(liveOutcomes)
      : [];
    this.labels = await this.readJson('labels.json', this.labels);
    await this.flushReview();
    const byId = new Map(
      this.labels.labels.map((label) => [label.pairId, label]),
    );
    const missingTop = [...this.pool.values()].filter(
      (pair) =>
        pair.purposes.some(
          (purpose) =>
            purpose === 'SEMANTIC_TOP10' || purpose === 'ASSESSED_TOP10',
        ) && !this.validLabel(byId.get(pair.pairId), pair),
    );
    if (missingTop.length) {
      await this.save('summary.json', {
        version: 1,
        passed: false,
        errorCode: REVIEW_REQUIRED,
        reviewRequiredPairs: missingTop.map((pair) => pair.pairId),
        discoveredPdfTotal: this.files.length,
        requestedModes,
        offline: this.offline,
        live,
      });
      await writeFile(
        join(this.outputDir, 'summary.md'),
        `# Real recommendation evaluation\n\nAcceptance: INCOMPLETE\n\nSource review required for ${missingTop.length} semantic/final top-10 pairs. See review-pool.json and labels.json. No quality pass is claimed.\n`,
        { mode: 0o600 },
      );
      throw failure(REVIEW_REQUIRED);
    }
    for (const report of live) {
      const proof = this.liveProofs.get(report.filename as string);
      if (!proof) continue;
      const reviewed = this.labels.labels.filter((label) => {
        const pair = this.pool.get(label.pairId);
        return (
          !!pair &&
          pair.filename === report.filename &&
          proof.eligiblePublicIds.has(pair.jobVersionId) &&
          this.validLabel(label, pair)
        );
      });
      const errors = report.errors as string[];
      const confusion: Record<string, Record<string, number>> = {};
      for (const label of reviewed) {
        const prediction = proof.judgments.get(label.pairId);
        if (!prediction) continue;
        confusion[label.label] ??= {};
        confusion[label.label][prediction] =
          (confusion[label.label][prediction] ?? 0) + 1;
        if (
          (label.label === 'UNRELATED' || label.label === 'INSUFFICIENT') &&
          POSITIVE[prediction]
        )
          errors.push('RECOMMENDATION_LIVE_FALSE_POSITIVE');
        if (label.label === 'DIRECT' && prediction !== 'DIRECT_RELEVANCE')
          errors.push('RECOMMENDATION_LIVE_DIRECT_MISCLASSIFIED');
        if (label.label === 'ADJACENT' && prediction !== 'ADJACENT_RELEVANCE')
          errors.push('RECOMMENDATION_LIVE_ADJACENT_MISCLASSIFIED');
      }
      const relevant = reviewed.filter(
        (label) => label.label === 'DIRECT' || label.label === 'ADJACENT',
      );
      if (
        relevant.length &&
        !relevant.some((label) => proof.semantic.includes(label.pairId))
      )
        errors.push('RECOMMENDATION_LIVE_RELEVANT_MISSING_SEMANTIC50');
      if (
        relevant.length &&
        !relevant.some((label) =>
          proof.final.slice(0, 10).includes(label.pairId),
        )
      )
        errors.push('RECOMMENDATION_LIVE_RELEVANT_MISSING_FINAL10');
      report.semanticOnly = this.metrics(proof.semantic, reviewed);
      report.assessed = this.metrics(proof.final, reviewed);
      report.confusion = confusion;
      report.semanticOrder = proof.semantic;
      report.assessedOrder = proof.final;
      report.errors = [...new Set(errors)];
      report.passed = report.passed === true && errors.length === 0;
    }
    const quality = this.files.map((file) => {
      const prepared = this.prepared.get(file.filename);
      const outcome =
        this.offline.find((entry) => entry.filename === file.filename) ??
        this.initialOutcome(file);
      const errors: string[] = [];
      if (!prepared)
        return { ...outcome, passed: false, errors: [outcome.errorCode] };
      const offlineIds = new Set(
        this.offlineManifest.map((entry) => entry.jobVersionPublicId),
      );
      const reviewed = [...prepared.pairs.keys()].flatMap((id) => {
        const label = byId.get(id);
        const pair = this.pool.get(id)!;
        return offlineIds.has(pair.jobVersionId) && this.validLabel(label, pair)
          ? [label]
          : [];
      });
      const confusion: Record<string, Record<string, number>> = {};
      for (const label of reviewed) {
        const prediction = this.records.get(label.pairId)?.relevance;
        if (prediction) {
          confusion[label.label] ??= {};
          confusion[label.label][prediction] =
            (confusion[label.label][prediction] ?? 0) + 1;
        }
      }
      const direct = reviewed.filter(
        (label) =>
          label.label === 'DIRECT' &&
          prepared.pairs
            .get(label.pairId)!
            .purposes.some((purpose) => purpose.startsWith('CONTRAST_')),
      );
      const relevant = reviewed.filter(
        (label) => label.label === 'DIRECT' || label.label === 'ADJACENT',
      );
      const unrelated = reviewed.filter(
        (label) =>
          label.label === 'UNRELATED' &&
          prepared.pairs
            .get(label.pairId)!
            .purposes.some((purpose) => purpose.startsWith('CONTRAST_')),
      );
      let contrasts = 0;
      if (requestedModes.includes('offline')) {
        if (
          outcome.status !== 'SUCCEEDED' ||
          outcome.assessmentFailedTotal !== 0
        )
          errors.push(outcome.errorCode ?? 'RECOMMENDATION_OFFLINE_INCOMPLETE');
        for (const label of reviewed) {
          const prediction = this.records.get(label.pairId)?.relevance;
          if (
            (label.label === 'UNRELATED' || label.label === 'INSUFFICIENT') &&
            prediction &&
            POSITIVE[prediction]
          )
            errors.push('RECOMMENDATION_FALSE_POSITIVE_CONTRAST');
          const wasOfflineEvaluated =
            prepared.semantic.includes(label.pairId) ||
            prepared.pairs
              .get(label.pairId)!
              .purposes.some((purpose) => purpose.startsWith('CONTRAST_'));
          if (
            wasOfflineEvaluated &&
            label.label === 'DIRECT' &&
            prediction !== 'DIRECT_RELEVANCE'
          )
            errors.push('RECOMMENDATION_DIRECT_CONTRAST_MISCLASSIFIED');
          if (
            wasOfflineEvaluated &&
            label.label === 'ADJACENT' &&
            prediction !== 'ADJACENT_RELEVANCE'
          )
            errors.push('RECOMMENDATION_ADJACENT_CONTRAST_MISCLASSIFIED');
        }
        for (const positive of direct)
          for (const negative of unrelated) {
            const left = prepared.pairs.get(positive.pairId)!;
            const right = prepared.pairs.get(negative.pairId)!;
            const leftAssessment = this.records.get(
              positive.pairId,
            )?.assessment;
            const rightAssessment = this.records.get(
              negative.pairId,
            )?.assessment;
            contrasts += 1;
            if (!leftAssessment || !rightAssessment) {
              errors.push('RECOMMENDATION_CONTRAST_ASSESSMENT_MISSING');
              continue;
            }
            const rank = (
              pair: Pair,
              assessment: RecommendationPairAssessmentResponse,
            ) =>
              rankAssessedRecommendation({
                jobVersionId: pair.jobVersionId,
                publishedAt: pair.publishedAt,
                retrievalSimilarity: pair.retrievalSimilarity,
                assessment,
                requiredRequirementIds: new Set(
                  pair.request.requirements
                    .filter((unit) => unit.priority === 'REQUIRED')
                    .map((unit) => unit.id),
                ),
              });
            if (
              compareAssessedRecommendations(
                rank(left, leftAssessment),
                rank(right, rightAssessment),
              ) >= 0
            )
              errors.push('RECOMMENDATION_CONTRAST_ORDER_FAILED');
          }
        if (
          relevant.length &&
          !relevant.some((label) => prepared.semantic.includes(label.pairId))
        )
          errors.push('RECOMMENDATION_RELEVANT_MISSING_SEMANTIC50');
        if (
          relevant.length &&
          !relevant.some((label) =>
            outcome.assessedOrder.slice(0, 10).includes(label.pairId),
          )
        )
          errors.push('RECOMMENDATION_RELEVANT_MISSING_FINAL10');
        if (!relevant.length && outcome.assessedOrder.length)
          errors.push('RECOMMENDATION_RELEVANCE_NOT_SOURCE_VERIFIED');
        for (const id of outcome.assessedOrder) {
          const label = byId.get(id);
          if (
            label &&
            (label.label === 'UNRELATED' || label.label === 'INSUFFICIENT')
          )
            errors.push('RECOMMENDATION_INVALID_FINAL_RELEVANCE');
        }
      }
      return {
        ...outcome,
        passed: errors.length === 0,
        errors: [...new Set(errors)],
        manuallyReviewedPairs: reviewed.length,
        contrastComparisons: contrasts,
        confusion,
        relevantPostingVerified: relevant.length > 0,
        search: prepared.search,
        missingCategoryEvidence: this.labels.availability.filter(
          (entry) =>
            entry.pdfHash === file.pdfHash && entry.status === 'UNAVAILABLE',
        ),
        semanticOnly: this.metrics(prepared.semantic, reviewed),
        assessed: this.metrics(outcome.assessedOrder, reviewed),
      };
    });
    const passed =
      this.files.length > 0 &&
      this.files.every((file) => file.parse.status === 'SUCCEEDED') &&
      (!requestedModes.includes('offline') ||
        quality.every((entry) => entry.passed)) &&
      (!requestedModes.includes('live') ||
        (live.length === this.files.length &&
          live.every((entry) => entry.passed === true)));
    const summary = {
      version: 1,
      passed,
      generatedAt: new Date().toISOString(),
      requestedModes,
      discoveredPdfTotal: this.files.length,
      parsedPdfTotal: this.files.filter(
        (file) => file.parse.status === 'SUCCEEDED',
      ).length,
      corpus: {
        liveEligibleTotal: this.liveManifest.length,
        offlinePublishedTotal: this.offlineManifest.length,
        offlineCorpusHash: this.corpusHash,
        snapshotAt: this.snapshotAt,
      },
      reviewerProvenance:
        'Parent assistant engineer/source review; not independent human validation',
      metricScope:
        'Explicitly reviewed candidate pool only; precision@10 denominator is 10 including unfilled positions; graded gains DIRECT=3, ADJACENT=1, others=0. No full-corpus recall or calibrated probabilities. Live eligibility and historical offline quality are separate.',
      promptInjectionCompliance:
        'Not established by these PDFs unless an actual source attack was separately documented and exercised',
      offline: requestedModes.includes('offline')
        ? quality
        : this.files.map((file) => ({
            filename: file.filename,
            pdfHash: file.pdfHash,
            status: 'BLOCKED',
            errorCode: 'RECOMMENDATION_MODE_NOT_REQUESTED',
          })),
      live: requestedModes.includes('live')
        ? live
        : this.files.map((file) => ({
            filename: file.filename,
            pdfHash: file.pdfHash,
            status: 'BLOCKED',
            errorCode: 'RECOMMENDATION_MODE_NOT_REQUESTED',
          })),
    };
    await this.save('summary.json', summary);
    const markdown = [
      `# Real recommendation evaluation`,
      ``,
      `Acceptance: ${passed ? 'PASSED' : 'FAILED'}`,
      `PDFs: ${this.files.length}; successful parses: ${summary.parsedPdfTotal}.`,
      `Live eligible corpus: ${this.liveManifest.length}; historical offline corpus: ${this.offlineManifest.length}.`,
      ``,
      summary.reviewerProvenance + '.',
      summary.metricScope,
      ``,
      ...quality.map(
        (entry) =>
          `- ${entry.filename}: ${entry.status}; ${entry.passed ? 'quality gates passed' : 'quality gates failed'}; ${entry.assessedTotal} assessed, ${entry.assessmentFailedTotal} failed; errors: ${entry.errors.filter(Boolean).join(', ') || 'none'}.`,
      ),
      ``,
      `See summary.json, pairs.jsonl, labels.json, review-pool.json and corpus-manifests.json for private source-grounded evidence.`,
      ``,
    ].join('\n');
    await writeFile(join(this.outputDir, 'summary.md'), markdown, {
      mode: 0o600,
    });
    await this.flushPairs();
    return { passed, summaryPath: join(this.outputDir, 'summary.json') };
  }
}
