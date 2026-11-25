import 'reflect-metadata';
import { createHash, randomUUID } from 'node:crypto';
import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  writeFile,
} from 'node:fs/promises';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { Module, type INestApplicationContext } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import type {
  CandidateRecommendationItemsResponse,
  CandidateRecommendationRunView,
} from '@hiresense/types';
import { aiConfig } from '../src/config/ai.config';
import {
  createDatabaseConfig,
  resolveDatabaseUrl,
} from '../src/config/database.config';
import { PrismaService } from '../src/infrastructure/database/prisma.service';
import { recommendationHash } from '../src/infrastructure/ai/recommendation-validation';
import { JobVersionsRepository } from '../src/modules/jobs/repositories/job-versions.repository';
import type { PublicJobResponse } from '../src/modules/jobs/mappers/public-job-response.mapper';
import { RecommendationEngineModule } from '../src/modules/recommendations/recommendation-engine.module';
import {
  RecommendationRealEvaluation,
  requireRealProfile,
  type EvaluationFile,
  type EvaluationLiveOutcome,
  type EvaluationPreparedIndex,
} from './recommendation-real-evaluation';

// Root scoped launcher supplies configuration. Deliberately never load app-local .env or
// AppModule/WorkerModule: this process must not run queues, reconciliation or seeds.
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      ignoreEnvFile: true,
      load: [() => createDatabaseConfig('ops'), aiConfig],
    }),
    RecommendationEngineModule,
  ],
})
class RealEvaluationModule {}

const ROOT = resolve(__dirname, '../../..');
const API = 'http://localhost:4000/api';
const ORIGIN = 'http://localhost:3000';
const RUNS = '/candidates/me/job-recommendations/runs';
const POLL_MS = 2_000;
// Cold full-corpus indexing and serial local inference can take hours. This is
// an explicit wall-clock failure, never an assertion that unseen work succeeded.
const LIVE_DEADLINE_MS = 6 * 60 * 60 * 1_000;
const PARSE_DEADLINE_MS = 30 * 60 * 1_000;
type Mode = 'live' | 'offline';
type OutcomeStatus = 'SUCCEEDED' | 'FAILED' | 'BLOCKED' | 'NOT_REQUESTED';
type Outcome = {
  status: OutcomeStatus;
  errorCode: string | null;
  [key: string]: unknown;
};
type FileRecord = EvaluationFile & {
  read: Outcome;
  upload: {
    created: boolean;
    resumeId: string;
    resumeVersionId: string;
  } | null;
  parseAttempts: Array<{
    runId: string;
    forced: boolean;
    status: string;
    errorCode: string | null;
  }>;
  priorLiveObservations: Array<{
    runId: string;
    observedModes: EvaluationLiveOutcome['observedModes'];
  }>;
  live: Outcome;
  offline: Outcome;
};
type Preservation = {
  profileHash: string;
  recommendationsOptOut: boolean | null;
  defaultResumes: Array<{ id: string; currentVersionId: string | null }>;
  activeResumeCount: number;
};
type Manifest = {
  version: '1';
  startedAt: string;
  updatedAt: string;
  requestedModes: Mode[];
  cvDirectory: string;
  outputDirectory: string;
  candidateId: string | null;
  userId: string | null;
  status: 'RUNNING' | 'SUCCEEDED' | 'FAILED' | 'REVIEW_REQUIRED';
  errorCode: string | null;
  authorization: {
    unauthenticatedStatus: number | null;
    nonCandidateStatus: number | null;
  };
  preservation: {
    before: Preservation | null;
    after: Preservation | null;
    preserved: boolean | null;
  };
  files: FileRecord[];
  liveOutcomes: EvaluationLiveOutcome[];
  preparedIndex: EvaluationPreparedIndex | null;
  priorExecutions: Array<{
    startedAt: string;
    status: string;
    errorCode: string | null;
  }>;
};

class EvaluationError extends Error {
  constructor(readonly code: string) {
    super(code);
  }
}
function fail(code: string): never {
  throw new EvaluationError(code);
}
function assert(value: unknown, code: string): asserts value {
  if (!value) fail(code);
}
function safeCode(
  error: unknown,
  fallback = 'RECOMMENDATION_QA_FAILED',
): string {
  if (
    error &&
    typeof error === 'object' &&
    'code' in error &&
    typeof error.code === 'string' &&
    /^[A-Z][A-Z0-9_]{2,95}$/.test(error.code)
  )
    return error.code;
  return fallback;
}
function rootPath(value: string): string {
  assert(
    !isAbsolute(value),
    'RECOMMENDATION_QA_REPOSITORY_RELATIVE_PATH_REQUIRED',
  );
  const path = resolve(ROOT, value);
  const rel = relative(ROOT, path);
  assert(
    rel !== '..' && !rel.startsWith(`..${sep}`),
    'RECOMMENDATION_QA_PATH_OUTSIDE_REPOSITORY',
  );
  return path;
}
function options() {
  const values = {
    mode: 'both',
    'cv-dir': '.local/cv',
    output: '.local/qa/grounded-recommendations',
  };
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    const split = arg.indexOf('=');
    const key = (split < 0 ? arg : arg.slice(0, split)).replace(/^--/, '');
    assert(
      arg.startsWith('--') && Object.hasOwn(values, key),
      'RECOMMENDATION_QA_INVALID_ARGUMENT',
    );
    const value = split < 0 ? args[++i] : arg.slice(split + 1);
    assert(
      value && !value.startsWith('--'),
      'RECOMMENDATION_QA_MISSING_ARGUMENT',
    );
    values[key as keyof typeof values] = value;
  }
  assert(
    ['live', 'offline', 'both'].includes(values.mode),
    'RECOMMENDATION_QA_INVALID_MODE',
  );
  const requestedModes: Mode[] =
    values.mode === 'both' ? ['live', 'offline'] : [values.mode as Mode];
  const outputDir = rootPath(values.output);
  // Reports contain source excerpts. Do not accidentally place them in a public
  // or committed output directory when overriding --output.
  const privateRoot = resolve(ROOT, '.local');
  assert(
    outputDir.startsWith(`${privateRoot}${sep}`),
    'RECOMMENDATION_QA_PRIVATE_OUTPUT_REQUIRED',
  );
  return { requestedModes, cvDir: rootPath(values['cv-dir']), outputDir };
}
async function atomicJson(path: string, value: unknown): Promise<void> {
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, {
    mode: 0o600,
  });
  await rename(temporary, path);
}
async function optionalJson<T>(path: string): Promise<T | null> {
  try {
    return JSON.parse(await readFile(path, 'utf8')) as T;
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    )
      return null;
    fail('RECOMMENDATION_QA_CHECKPOINT_INVALID');
  }
}
async function currentJson<T>(
  path: string,
  startedAt: string,
): Promise<T | null> {
  try {
    if ((await stat(path)).mtimeMs < Date.parse(startedAt)) return null;
  } catch (error) {
    if (
      error &&
      typeof error === 'object' &&
      'code' in error &&
      error.code === 'ENOENT'
    )
      return null;
    fail('RECOMMENDATION_QA_CHECKPOINT_UNREADABLE');
  }
  return optionalJson<T>(path);
}

/** Session cookies stay in memory; only opaque source/run IDs go to artifacts. */
class ApiSession {
  private readonly cookies = new Map<string, string>();
  private remember(response: Response): void {
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(';', 1)[0];
      const equals = pair.indexOf('=');
      if (equals < 1) continue;
      const name = pair.slice(0, equals);
      const value = pair.slice(equals + 1);
      if (!value || /(?:^|;)\s*max-age=0(?:;|$)/i.test(header))
        this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }
  async request(
    path: string,
    init: RequestInit = {},
    refresh = true,
    rateRetries = 0,
  ): Promise<Response> {
    const headers = new Headers(init.headers);
    headers.set('Origin', ORIGIN);
    headers.set('Accept', 'application/json');
    if (this.cookies.size)
      headers.set(
        'Cookie',
        [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '),
      );
    let response: Response;
    try {
      response = await fetch(`${API}${path}`, {
        ...init,
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(120_000),
      });
    } catch {
      fail('RECOMMENDATION_QA_API_UNAVAILABLE');
    }
    this.remember(response);
    if (response.status === 429 && rateRetries < 3) {
      const retryAfter = response.headers.get('retry-after');
      const seconds = retryAfter === null ? 60 : Number(retryAfter);
      const delayMs = Number.isFinite(seconds)
        ? Math.max(1_000, seconds * 1_000)
        : Math.max(1_000, Date.parse(retryAfter!) - Date.now());
      if (!Number.isFinite(delayMs) || delayMs > 300_000)
        fail('RECOMMENDATION_QA_THROTTLE_WAIT_INVALID');
      await response.arrayBuffer();
      await sleep(delayMs);
      return this.request(path, init, refresh, rateRetries + 1);
    }
    if (
      response.status === 401 &&
      refresh &&
      this.cookies.size &&
      path !== '/auth/refresh' &&
      path !== '/auth/login'
    ) {
      const renewed = await this.request(
        '/auth/refresh',
        { method: 'POST' },
        false,
      );
      assert(
        renewed.status === 201,
        'RECOMMENDATION_QA_SESSION_REFRESH_FAILED',
      );
      await renewed.arrayBuffer();
      return this.request(path, init, false);
    }
    return response;
  }
  async json<T>(
    path: string,
    init: RequestInit = {},
    expected = 200,
  ): Promise<T> {
    const response = await this.request(path, init);
    if (response.status !== expected) {
      let code = `RECOMMENDATION_QA_HTTP_${response.status}`;
      try {
        const body = (await response.json()) as {
          code?: unknown;
          error?: { code?: unknown };
        };
        const candidate = body.code ?? body.error?.code;
        if (
          typeof candidate === 'string' &&
          /^[A-Z][A-Z0-9_]{2,95}$/.test(candidate)
        )
          code = candidate;
      } catch {
        /* Do not forward raw error messages or document-bearing bodies. */
      }
      fail(code);
    }
    try {
      return (await response.json()) as T;
    } catch {
      fail('RECOMMENDATION_QA_RESPONSE_INVALID');
    }
  }
  post<T>(path: string, value: unknown): Promise<T> {
    return this.json<T>(
      path,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value),
      },
      201,
    );
  }
}
type Account = { email: string; password: string; role: string };
type AuthUser = { id: string; roles: string[] };
async function login(session: ApiSession, account: Account): Promise<AuthUser> {
  const response = await session.post<{ user: AuthUser }>('/auth/login', {
    email: account.email,
    password: account.password,
  });
  assert(
    response.user?.id && Array.isArray(response.user.roles),
    'RECOMMENDATION_QA_LOGIN_INVALID',
  );
  const me = await session.json<AuthUser>('/auth/me');
  assert(
    me.id === response.user.id && me.roles.includes(account.role),
    'RECOMMENDATION_QA_LOGIN_ROLE_MISMATCH',
  );
  return me;
}
async function authenticate(
  session: ApiSession,
  manifest: Manifest,
): Promise<AuthUser> {
  const email = process.env.OPS_RECOMMENDATION_QA_EMAIL;
  const password = process.env.OPS_RECOMMENDATION_QA_PASSWORD;
  assert(!!email === !!password, 'RECOMMENDATION_QA_CREDENTIAL_PAIR_REQUIRED');
  // Private credentials take precedence; dev entries are discovered rather than
  // hardcoded, including the existing non-candidate boundary-test account.
  let user =
    email && password
      ? await login(session, { email, password, role: 'CANDIDATE' })
      : null;
  const accounts = await new ApiSession().json<Account[]>('/auth/dev-accounts');
  assert(Array.isArray(accounts), 'RECOMMENDATION_QA_DEV_ACCOUNTS_INVALID');
  if (!user) {
    const account = accounts.find((entry) => entry.role === 'CANDIDATE');
    assert(account, 'RECOMMENDATION_QA_CANDIDATE_ACCOUNT_UNAVAILABLE');
    user = await login(session, account);
  }
  const unauthenticated = await new ApiSession().request(
    `${RUNS}/AuthProbe001`,
    {},
    false,
  );
  manifest.authorization.unauthenticatedStatus = unauthenticated.status;
  await unauthenticated.arrayBuffer();
  assert(
    unauthenticated.status === 401,
    'RECOMMENDATION_QA_UNAUTHENTICATED_BOUNDARY_FAILED',
  );
  const other = accounts.find((a) => a.role !== 'CANDIDATE');
  assert(other, 'RECOMMENDATION_QA_NONCANDIDATE_ACCOUNT_UNAVAILABLE');
  const nonCandidate = new ApiSession();
  const otherUser = await login(nonCandidate, other);
  assert(
    !otherUser.roles.includes('CANDIDATE'),
    'RECOMMENDATION_QA_NONCANDIDATE_ROLE_REQUIRED',
  );
  const forbidden = await nonCandidate.request(`${RUNS}/AuthProbe001`);
  manifest.authorization.nonCandidateStatus = forbidden.status;
  await forbidden.arrayBuffer();
  assert(forbidden.status === 403, 'RECOMMENDATION_QA_ROLE_BOUNDARY_FAILED');
  return user;
}

async function enumerate(cvDir: string, modes: Mode[]): Promise<FileRecord[]> {
  let names: string[];
  try {
    names = (await readdir(cvDir))
      .filter((name) => /\.pdf$/i.test(name))
      .sort();
  } catch {
    fail('RECOMMENDATION_QA_CV_DIRECTORY_UNREADABLE');
  }
  const records: FileRecord[] = [];
  for (const filename of names) {
    const record: FileRecord = {
      filename,
      pdfHash: null,
      resumeId: null,
      resumeVersionId: null,
      resumeParseRunId: null,
      parse: {
        status: 'FAILED',
        errorCode: 'RECOMMENDATION_QA_PARSE_NOT_ATTEMPTED',
      },
      read: { status: 'FAILED', errorCode: 'RECOMMENDATION_QA_PDF_UNREADABLE' },
      upload: null,
      parseAttempts: [],
      priorLiveObservations: [],
      live: {
        status: modes.includes('live') ? 'BLOCKED' : 'NOT_REQUESTED',
        errorCode: modes.includes('live')
          ? 'RECOMMENDATION_QA_NOT_EVALUATED'
          : null,
      },
      offline: {
        status: modes.includes('offline') ? 'BLOCKED' : 'NOT_REQUESTED',
        errorCode: modes.includes('offline')
          ? 'RECOMMENDATION_QA_NOT_EVALUATED'
          : null,
      },
    };
    try {
      const path = resolve(cvDir, filename);
      if (!(await stat(path)).isFile()) continue;
      const bytes = await readFile(path);
      record.pdfHash = createHash('sha256').update(bytes).digest('hex');
      record.read = {
        status: 'SUCCEEDED',
        errorCode: null,
        sizeBytes: bytes.length,
      };
    } catch {
      record.parse.errorCode = 'RECOMMENDATION_QA_PDF_UNREADABLE';
    }
    records.push(record);
  }
  assert(records.length > 0, 'RECOMMENDATION_QA_NO_PDFS');
  return records;
}
async function preservation(
  prisma: PrismaService,
  candidateId: bigint,
): Promise<Preservation> {
  const profile = await prisma.candidateProfile.findUniqueOrThrow({
    where: { id: candidateId },
  });
  const active = await prisma.resume.findMany({
    where: { candidateProfileId: candidateId, deletedAt: null },
    orderBy: { id: 'asc' },
    select: { publicId: true, isDefault: true, currentVersionId: true },
  });
  return {
    // Hash, rather than persist, the profile's contact and preference fields.
    profileHash: createHash('sha256')
      .update(
        JSON.stringify(profile, (_, v) =>
          typeof v === 'bigint' ? v.toString() : v,
        ),
      )
      .digest('hex'),
    recommendationsOptOut: profile.recommendationsOptOut,
    defaultResumes: active
      .filter((r) => r.isDefault)
      .map((r) => ({
        id: r.publicId,
        currentVersionId: r.currentVersionId?.toString() ?? null,
      })),
    activeResumeCount: active.length,
  };
}
async function prepareFile(
  file: FileRecord,
  cvDir: string,
  candidateId: bigint,
  session: ApiSession,
  prisma: PrismaService,
  persist: () => Promise<void>,
  mayUpload: boolean,
): Promise<void> {
  if (!file.pdfHash || file.read.status !== 'SUCCEEDED') return;
  try {
    let version = await prisma.resumeVersion.findFirst({
      where: {
        resume: { candidateProfileId: candidateId, deletedAt: null },
        fileObject: { sha256: file.pdfHash, status: 'ACTIVE', deletedAt: null },
      },
      include: { resume: true },
      orderBy: { id: 'asc' },
    });
    if (!version) {
      // The API makes the first active resume default. Refuse that implicit
      // preference mutation instead of changing it and attempting a rollback.
      assert(mayUpload, 'RECOMMENDATION_QA_EXISTING_ACTIVE_RESUME_REQUIRED');
      const bytes = await readFile(resolve(cvDir, file.filename));
      assert(
        createHash('sha256').update(bytes).digest('hex') === file.pdfHash,
        'RECOMMENDATION_QA_PDF_CHANGED',
      );
      const form = new FormData();
      form.set('name', `QA real recommendations ${file.pdfHash.slice(0, 12)}`);
      form.set(
        'file',
        new Blob([bytes as Uint8Array<ArrayBuffer>], {
          type: 'application/pdf',
        }),
        file.filename,
      );
      const uploaded = await session.json<{
        id: string;
        version: { id: string };
        file: { sha256: string };
      }>('/resumes', { method: 'POST', body: form }, 201);
      assert(
        uploaded.file?.sha256 === file.pdfHash &&
          uploaded.id &&
          uploaded.version?.id,
        'RECOMMENDATION_QA_UPLOAD_HASH_MISMATCH',
      );
      file.resumeId = uploaded.id;
      file.resumeVersionId = uploaded.version.id;
      file.upload = {
        created: true,
        resumeId: uploaded.id,
        resumeVersionId: uploaded.version.id,
      };
      await persist();
      version = await prisma.resumeVersion.findFirst({
        where: {
          publicId: uploaded.version.id,
          resume: {
            publicId: uploaded.id,
            candidateProfileId: candidateId,
            deletedAt: null,
          },
          fileObject: {
            sha256: file.pdfHash,
            status: 'ACTIVE',
            deletedAt: null,
          },
        },
        include: { resume: true },
      });
      assert(version, 'RECOMMENDATION_QA_UPLOADED_SOURCE_UNAVAILABLE');
    }
    file.resumeId = version.resume.publicId;
    file.resumeVersionId = version.publicId;
    file.upload ??= {
      created: false,
      resumeId: file.resumeId,
      resumeVersionId: file.resumeVersionId,
    };
    await persist();
    const base = `/resumes/${file.resumeId}/versions/${file.resumeVersionId}/parse-runs`;
    for (let attempt = 0; attempt < 2; attempt++) {
      const forced = attempt > 0;
      const started = await session.post<{ id: string; status: string }>(
        `${base}${forced ? '/reparse' : ''}`,
        {},
      );
      assert(started.id, 'RECOMMENDATION_QA_PARSE_RESPONSE_INVALID');
      file.resumeParseRunId = started.id;
      const attemptRecord = {
        runId: started.id,
        forced,
        status: started.status,
        errorCode: null as string | null,
      };
      file.parseAttempts.push(attemptRecord);
      await persist();
      const deadline = Date.now() + PARSE_DEADLINE_MS;
      for (;;) {
        // Read-only ownership-constrained canonical parse lookup prevents a
        // response for another source from being mistaken for a successful parse.
        const row = await prisma.resumeParseRun.findFirst({
          where: {
            publicId: started.id,
            resumeVersionId: version.id,
            resumeVersion: {
              resume: { candidateProfileId: candidateId, deletedAt: null },
            },
          },
          select: { status: true, rawText: true, errorCode: true },
        });
        assert(row, 'RECOMMENDATION_QA_PARSE_SOURCE_MISMATCH');
        attemptRecord.status = row.status;
        attemptRecord.errorCode =
          row.errorCode && /^[A-Z][A-Z0-9_]{2,95}$/.test(row.errorCode)
            ? row.errorCode
            : null;
        if (row.status === 'SUCCEEDED') {
          if (row.rawText?.trim()) {
            file.parse = { status: 'SUCCEEDED', errorCode: null };
            await persist();
            return;
          }
          attemptRecord.errorCode = 'RECOMMENDATION_SOURCE_TEXT_MISSING';
          break;
        }
        if (row.status === 'FAILED') break;
        if (Date.now() >= deadline) {
          attemptRecord.errorCode = 'RECOMMENDATION_QA_PARSE_DEADLINE';
          break;
        }
        await sleep(POLL_MS);
        const latest = await session.json<{
          id: string;
          resumeVersionId: string;
          status: string;
        } | null>(`${base}/latest`);
        assert(
          latest?.resumeVersionId === file.resumeVersionId,
          'RECOMMENDATION_QA_PARSE_SOURCE_MISMATCH',
        );
      }
      file.parse = {
        status: 'FAILED',
        errorCode: attemptRecord.errorCode ?? 'RECOMMENDATION_QA_PARSE_FAILED',
      };
      await persist();
      // Do not enqueue a second parse while a timed-out owned parse is running.
      if (attemptRecord.errorCode === 'RECOMMENDATION_QA_PARSE_DEADLINE') break;
    }
  } catch (error) {
    file.parse = {
      status: 'FAILED',
      errorCode: safeCode(error, 'RECOMMENDATION_QA_PARSE_FAILED'),
    };
  }
  await persist();
}

type Items = CandidateRecommendationItemsResponse<PublicJobResponse>;
function assertPinned(
  run: CandidateRecommendationRunView,
  file: FileRecord,
  runId: string,
): void {
  assert(
    run.id === runId &&
      run.source.resume.id === file.resumeId &&
      run.source.resumeVersion.id === file.resumeVersionId,
    'RECOMMENDATION_QA_RUN_SOURCE_MISMATCH',
  );
}
async function readTerminalPages(
  session: ApiSession,
  prisma: PrismaService,
  candidateId: bigint,
  jobs: JobVersionsRepository,
  path: string,
  runId: string,
  status: 'SUCCEEDED' | 'FAILED',
  mode: Items['mode'],
): Promise<{ first: Items; jobVersionIds: string[] }> {
  const first = await session.json<Items>(`${path}/items?page=1&limit=20`);
  assert(
    first.pagination.page === 1 &&
      first.pagination.limit === 20 &&
      Number.isInteger(first.pagination.total) &&
      first.pagination.total >= 0 &&
      first.pagination.totalPages === Math.ceil(first.pagination.total / 20),
    'RECOMMENDATION_QA_PAGINATION_INVALID',
  );
  const pages = [first];
  for (let pageNo = 2; pageNo <= first.pagination.totalPages; pageNo++) {
    pages.push(
      await session.json<Items>(`${path}/items?page=${pageNo}&limit=20`),
    );
  }
  const seen = new Set<string>();
  for (let index = 0; index < pages.length; index++) {
    const page = pages[index];
    assert(
      page.runId === runId &&
        page.status === status &&
        page.mode === mode &&
        page.pagination.page === index + 1 &&
        page.pagination.limit === 20 &&
        page.pagination.total === first.pagination.total &&
        page.pagination.totalPages === first.pagination.totalPages,
      'RECOMMENDATION_QA_PAGE_IDENTITY_CHANGED',
    );
    assert(
      page.items.length ===
        Math.min(20, Math.max(0, first.pagination.total - index * 20)),
      'RECOMMENDATION_QA_PAGE_LENGTH_INVALID',
    );
    const ids = page.items.map((item) => item.version.id);
    const sourceIds = await prisma.jobVersion.findMany({
      where: { publicId: { in: ids } },
      select: { id: true, publicId: true, job: { select: { publicId: true } } },
    });
    const eligible = ids.length
      ? await jobs.findCandidateRecommendationVersions({
          candidateProfileId: candidateId,
          now: new Date(),
          take: ids.length,
          versionIds: sourceIds.map((row) => row.id),
        })
      : [];
    const allowedIds = new Set(eligible.map((row) => row.publicId));
    for (const item of page.items) {
      assert(!seen.has(item.version.id), 'RECOMMENDATION_QA_DUPLICATE_JOB');
      seen.add(item.version.id);
      assert(
        allowedIds.has(item.version.id) &&
          sourceIds.some(
            (row) =>
              row.publicId === item.version.id && row.job.publicId === item.id,
          ),
        'RECOMMENDATION_QA_LIVE_INELIGIBLE_JOB',
      );
      if (mode === 'ASSESSED') {
        assert(
          item.recommendation.state === 'ASSESSED' &&
            ['DIRECT_RELEVANCE', 'ADJACENT_RELEVANCE'].includes(
              item.recommendation.relevance,
            ),
          'RECOMMENDATION_QA_UNRELATED_PUBLISHED',
        );
      } else {
        assert(
          item.recommendation.state === 'PROVISIONAL' &&
            item.recommendation.relevance === null &&
            item.recommendation.explanation === null &&
            !Object.hasOwn(item.recommendation, 'score') &&
            !Object.hasOwn(item, 'score'),
          'RECOMMENDATION_QA_PROVISIONAL_CLAIM_INVALID',
        );
      }
    }
  }
  assert(
    seen.size === first.pagination.total,
    'RECOMMENDATION_QA_PAGINATION_TOTAL_INVALID',
  );
  const outside = await session.json<Items>(
    `${path}/items?page=${first.pagination.totalPages + 2}&limit=20`,
  );
  assert(
    outside.runId === runId &&
      outside.status === status &&
      outside.mode === mode &&
      outside.items.length === 0 &&
      outside.pagination.total === first.pagination.total &&
      outside.pagination.page === first.pagination.totalPages + 2,
    'RECOMMENDATION_QA_OUT_OF_RANGE_INVALID',
  );
  return { first, jobVersionIds: [...seen] };
}
async function liveFile(
  file: FileRecord,
  session: ApiSession,
  prisma: PrismaService,
  candidateId: bigint,
  jobs: JobVersionsRepository,
  persist: () => Promise<void>,
): Promise<EvaluationLiveOutcome> {
  const start = Date.now();
  const outcome: EvaluationLiveOutcome = {
    pdfHash: file.pdfHash!,
    status: 'FAILED',
    runId: null,
    observedModes: [],
    cacheReused: false,
    pageIdentityPreserved: false,
    errorCode: null,
    elapsedMs: 0,
  };
  const observe = (mode: Items['mode']) => {
    assert(
      mode === 'PROVISIONAL' || mode === 'ASSESSED',
      'RECOMMENDATION_QA_MODE_INVALID',
    );
    if (!outcome.observedModes.includes(mode)) outcome.observedModes.push(mode);
  };
  try {
    const created = await session.post<{
      run: CandidateRecommendationRunView;
      reused: boolean;
    }>(RUNS, { resumeVersionId: file.resumeVersionId });
    outcome.runId = created.run.id;
    assertPinned(created.run, file, outcome.runId);
    for (const prior of file.priorLiveObservations) {
      // Reuse observations, not outcomes, and only for the very same durable
      // run. A cached terminal response does not imply an unseen transition.
      if (prior.runId === outcome.runId) {
        for (const mode of prior.observedModes) observe(mode);
      }
    }
    file.live = { ...outcome };
    await persist();
    const path = `${RUNS}/${outcome.runId}`;
    const deadline = Date.now() + LIVE_DEADLINE_MS;
    let run = created.run;
    for (;;) {
      assertPinned(run, file, outcome.runId);
      const page = await session.json<Items>(`${path}/items?page=1&limit=20`);
      assert(
        page.runId === outcome.runId &&
          (page.status === run.status ||
            run.status === 'PENDING' ||
            run.status === 'PROCESSING'),
        'RECOMMENDATION_QA_PAGE_STATE_INVALID',
      );
      assert(
        ['PENDING', 'PROCESSING', 'SUCCEEDED', 'FAILED'].includes(run.status),
        'RECOMMENDATION_QA_RUN_STATE_INVALID',
      );
      observe(page.mode);
      await persist();
      if (page.mode === 'PROVISIONAL') {
        assert(
          page.items.every(
            (item) =>
              item.recommendation.state === 'PROVISIONAL' &&
              item.recommendation.relevance === null &&
              item.recommendation.explanation === null &&
              !Object.hasOwn(item.recommendation, 'score') &&
              !Object.hasOwn(item, 'score'),
          ),
          'RECOMMENDATION_QA_PROVISIONAL_CLAIM_INVALID',
        );
      }
      if (run.status === 'SUCCEEDED' || run.status === 'FAILED') break;
      assert(Date.now() < deadline, 'RECOMMENDATION_QA_LIVE_DEADLINE');
      await sleep(POLL_MS);
      run = await session.json<CandidateRecommendationRunView>(path);
    }
    const stored = await prisma.candidateJobRecommendationRun.findFirst({
      where: { publicId: outcome.runId, candidateProfileId: candidateId },
      include: { resume: true, resumeVersion: true, resumeParseRun: true },
    });
    assert(
      stored &&
        stored.resume.publicId === file.resumeId &&
        stored.resumeVersion.publicId === file.resumeVersionId &&
        stored.resumeParseRun.publicId === file.resumeParseRunId &&
        stored.status === run.status,
      'RECOMMENDATION_QA_PINNED_PARSE_MISMATCH',
    );
    if (stored.embeddingProfile !== null || stored.indexedTotal > 0)
      requireRealProfile(stored.embeddingProfile, 'sentence-transformers');
    if (stored.llmProfile !== null || stored.assessedTotal > 0)
      requireRealProfile(stored.llmProfile, 'huggingface');
    if (run.status === 'FAILED') {
      const beforeCount = await prisma.candidateJobRecommendationRun.count({
        where: { candidateProfileId: candidateId },
      });
      const pages = await readTerminalPages(
        session,
        prisma,
        candidateId,
        jobs,
        path,
        outcome.runId,
        'FAILED',
        'PROVISIONAL',
      );
      observe(pages.first.mode);
      const after = await session.json<CandidateRecommendationRunView>(path);
      assertPinned(after, file, outcome.runId);
      assert(
        after.status === 'FAILED' &&
          (await prisma.candidateJobRecommendationRun.count({
            where: { candidateProfileId: candidateId },
          })) === beforeCount,
        'RECOMMENDATION_QA_PAGINATION_GENERATED_RUN',
      );
      outcome.pageIdentityPreserved = true;
      file.live = {
        ...outcome,
        semanticJobVersionIds: pages.jobVersionIds,
        coverage: pages.first.coverage,
      };
      fail(run.error?.code ?? 'RECOMMENDATION_QA_LIVE_RUN_FAILED');
    }
    assert(run.status === 'SUCCEEDED', 'RECOMMENDATION_QA_LIVE_NOT_TERMINAL');
    // Immediate repeat must reuse the successful run; do this before pagination
    // or another CV can consume the fifteen-minute successful-cache window.
    const beforeRepeat = await prisma.candidateJobRecommendationRun.count({
      where: { candidateProfileId: candidateId },
    });
    const repeated = await session.post<{
      run: CandidateRecommendationRunView;
      reused: boolean;
    }>(RUNS, { resumeVersionId: file.resumeVersionId });
    assertPinned(repeated.run, file, outcome.runId);
    assert(
      repeated.reused && repeated.run.status === 'SUCCEEDED',
      'RECOMMENDATION_QA_CACHE_REUSE_FAILED',
    );
    outcome.cacheReused = true;
    const beforeCount = await prisma.candidateJobRecommendationRun.count({
      where: { candidateProfileId: candidateId },
    });
    assert(
      beforeCount === beforeRepeat,
      'RECOMMENDATION_QA_CACHE_CREATED_GENERATION',
    );
    const { first, jobVersionIds } = await readTerminalPages(
      session,
      prisma,
      candidateId,
      jobs,
      path,
      outcome.runId,
      'SUCCEEDED',
      'ASSESSED',
    );
    observe(first.mode);
    const after = await session.json<CandidateRecommendationRunView>(path);
    assertPinned(after, file, outcome.runId);
    assert(
      after.status === 'SUCCEEDED' &&
        (await prisma.candidateJobRecommendationRun.count({
          where: { candidateProfileId: candidateId },
        })) === beforeCount,
      'RECOMMENDATION_QA_PAGINATION_GENERATED_RUN',
    );
    assert(
      stored.assessmentFailedTotal === 0 && stored.completion === 'COMPLETE',
      'RECOMMENDATION_QA_PRIMARY_PAIR_FAILURE',
    );
    outcome.pageIdentityPreserved = true;
    outcome.status = 'SUCCEEDED';
    // Ordering evidence contains IDs only, not CV/JD bodies or generated text.
    file.live = {
      ...outcome,
      semanticToAssessedObserved: outcome.observedModes.length === 2,
      finalJobVersionIds: jobVersionIds,
      coverage: first.coverage,
      completion: stored.completion,
    };
  } catch (error) {
    outcome.errorCode = safeCode(error, 'RECOMMENDATION_QA_LIVE_FAILED');
    file.live = { ...file.live, ...outcome };
  }
  outcome.elapsedMs = Date.now() - start;
  file.live.elapsedMs = outcome.elapsedMs;
  await persist();
  return outcome;
}

async function main(): Promise<void> {
  const opts = options();
  await mkdir(opts.outputDir, { recursive: true, mode: 0o700 });
  const manifestPath = resolve(opts.outputDir, 'manifest.json');
  const previous = await optionalJson<Manifest>(manifestPath);
  const manifest: Manifest = {
    version: '1',
    startedAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    requestedModes: opts.requestedModes,
    cvDirectory: relative(ROOT, opts.cvDir),
    outputDirectory: relative(ROOT, opts.outputDir),
    candidateId: null,
    userId: null,
    status: 'RUNNING',
    errorCode: null,
    authorization: { unauthenticatedStatus: null, nonCandidateStatus: null },
    preservation: { before: null, after: null, preserved: null },
    files: [],
    liveOutcomes: [],
    preparedIndex: null,
    priorExecutions: [
      ...(previous?.priorExecutions ?? []),
      ...(previous
        ? [
            {
              startedAt: previous.startedAt,
              status: previous.status,
              errorCode: previous.errorCode,
            },
          ]
        : []),
    ],
  };
  const persist = async () => {
    manifest.updatedAt = new Date().toISOString();
    await atomicJson(manifestPath, manifest);
  };
  let app: INestApplicationContext | null = null;
  let prisma: PrismaService | null = null;
  let candidateId: bigint | null = null;
  let thrown: unknown = null;
  let offlineError: unknown = null;
  try {
    manifest.files = await enumerate(opts.cvDir, opts.requestedModes);
    // Retain provenance of already-created uploads while revalidating current
    // ownership/hash/parse state; never trust a stale manifest as source proof.
    for (const file of manifest.files) {
      const old = previous?.files?.find(
        (entry) =>
          entry.pdfHash === file.pdfHash && entry.filename === file.filename,
      );
      if (old?.upload?.created) file.upload = old.upload;
      if (old?.parseAttempts) file.parseAttempts = old.parseAttempts;
      if (old) {
        file.priorLiveObservations = [...(old.priorLiveObservations ?? [])];
        if (
          typeof old.live.runId === 'string' &&
          Array.isArray(old.live.observedModes)
        ) {
          file.priorLiveObservations.push({
            runId: old.live.runId,
            observedModes: old.live.observedModes.filter(
              (mode): mode is 'PROVISIONAL' | 'ASSESSED' =>
                mode === 'PROVISIONAL' || mode === 'ASSESSED',
            ),
          });
        }
      }
    }
    await persist();
    assert(resolveDatabaseUrl(), 'RECOMMENDATION_QA_DATABASE_UNCONFIGURED');
    app = await NestFactory.createApplicationContext(RealEvaluationModule, {
      logger: false,
      abortOnError: false,
    });
    prisma = app.get<PrismaService>(PrismaService);
    const session = new ApiSession();
    const user = await authenticate(session, manifest);
    const candidate = await prisma.candidateProfile.findFirst({
      where: { user: { publicId: user.id, deletedAt: null, status: 'ACTIVE' } },
      select: { id: true, publicId: true },
    });
    assert(candidate, 'RECOMMENDATION_QA_AUTHENTICATED_CANDIDATE_NOT_FOUND');
    candidateId = candidate.id;
    manifest.userId = user.id;
    manifest.candidateId = candidate.publicId;
    manifest.preservation.before = await preservation(prisma, candidateId);
    await persist();
    assert(
      !manifest.preservation.before.recommendationsOptOut,
      'RECOMMENDATIONS_OPTED_OUT',
    );
    for (const file of manifest.files) {
      await prepareFile(
        file,
        opts.cvDir,
        candidateId,
        session,
        prisma,
        persist,
        manifest.preservation.before.activeResumeCount > 0,
      );
    }
    const helper = new RecommendationRealEvaluation(
      app,
      prisma,
      opts.outputDir,
      candidateId,
    );
    manifest.preparedIndex = await helper.prepare(manifest.files);
    await persist();
    // This is intentionally before ANY recommendation POST, including a POST
    // that could reuse existing work. The reviewer must label contrasts before
    // seeing new pair judgments from this evaluator.
    await helper.requireContrastLabels();
    if (opts.requestedModes.includes('offline')) {
      try {
        await helper.runOffline();
      } catch (error) {
        // Live evaluation has its own denominator. A failed offline model run
        // must not prevent the real endpoints from being exercised for every CV.
        if (safeCode(error) === 'RECOMMENDATION_REVIEW_REQUIRED') throw error;
        offlineError = error;
      }
    }
    if (opts.requestedModes.includes('live')) {
      const jobs = app.get(JobVersionsRepository);
      for (const file of manifest.files) {
        if (file.parse.status !== 'SUCCEEDED' || !file.pdfHash) {
          file.live = {
            status: 'BLOCKED',
            errorCode:
              file.parse.errorCode ?? 'RECOMMENDATION_QA_PARSE_REQUIRED',
          };
          if (file.pdfHash)
            manifest.liveOutcomes.push({
              pdfHash: file.pdfHash,
              status: 'BLOCKED',
              runId: null,
              observedModes: [],
              cacheReused: false,
              pageIdentityPreserved: false,
              errorCode: file.parse.errorCode,
              elapsedMs: 0,
            });
          await persist();
          continue;
        }
        manifest.liveOutcomes.push(
          await liveFile(file, session, prisma, candidateId, jobs, persist),
        );
        await persist();
      }
    }
    const verification = await helper.verifyAndSummarize(
      manifest.liveOutcomes,
      opts.requestedModes,
    );
    assert(verification.passed, 'RECOMMENDATION_QA_ACCEPTANCE_FAILED');
    if (offlineError) throw offlineError;
    assert(
      manifest.files.every((file) => file.parse.status === 'SUCCEEDED'),
      'RECOMMENDATION_QA_PDF_DENOMINATOR_FAILED',
    );
    manifest.status = 'SUCCEEDED';
  } catch (error) {
    thrown = error;
    manifest.errorCode = safeCode(error);
    manifest.status =
      manifest.errorCode === 'RECOMMENDATION_REVIEW_REQUIRED'
        ? 'REVIEW_REQUIRED'
        : 'FAILED';
  } finally {
    try {
      // The helper owns quality summary.json; merge only explicit per-file
      // outcomes, never infer success from files or checkpoints merely existing.
      const summary = await currentJson<{
        offline?: Array<{
          pdfHash: string;
          filename: string;
          status: OutcomeStatus;
          errorCode: string | null;
          [key: string]: unknown;
        }>;
      }>(resolve(opts.outputDir, 'summary.json'), manifest.startedAt);
      for (const file of manifest.files) {
        if (opts.requestedModes.includes('offline')) {
          const outcome = summary?.offline?.find(
            (row) =>
              row.pdfHash === file.pdfHash && row.filename === file.filename,
          );
          if (outcome) file.offline = outcome;
          else
            file.offline = {
              status: 'BLOCKED',
              errorCode:
                file.parse.errorCode ??
                manifest.errorCode ??
                'RECOMMENDATION_QA_OFFLINE_OUTCOME_MISSING',
            };
        }
        if (
          opts.requestedModes.includes('live') &&
          file.live.status === 'BLOCKED'
        ) {
          file.live.errorCode =
            file.parse.errorCode ??
            manifest.errorCode ??
            'RECOMMENDATION_QA_LIVE_NOT_EVALUATED';
        }
      }
      if (prisma && candidateId && manifest.preservation.before) {
        const after = await preservation(prisma, candidateId);
        manifest.preservation.after = after;
        const before = manifest.preservation.before;
        const preserved =
          after.profileHash === before.profileHash &&
          after.recommendationsOptOut === before.recommendationsOptOut &&
          recommendationHash(after.defaultResumes) ===
            recommendationHash(before.defaultResumes);
        manifest.preservation.preserved = preserved;
        if (!preserved) {
          manifest.status = 'FAILED';
          manifest.errorCode = 'RECOMMENDATION_QA_PREFERENCES_CHANGED';
          thrown = new EvaluationError(manifest.errorCode);
        }
      }
      // A stale prior quality summary must not make this execution's incomplete
      // modes look complete. Only this run's helper result can pass the CLI.
      if (manifest.status === 'SUCCEEDED') {
        assert(
          manifest.files.every((file) =>
            opts.requestedModes.every(
              (mode) => file[mode].status === 'SUCCEEDED',
            ),
          ),
          'RECOMMENDATION_QA_MODE_DENOMINATOR_FAILED',
        );
      }
    } catch (error) {
      manifest.status = 'FAILED';
      manifest.errorCode = safeCode(error);
      thrown = error;
    }
    await persist();
    await atomicJson(resolve(opts.outputDir, 'execution-summary.json'), {
      version: '1',
      startedAt: manifest.startedAt,
      completedAt: new Date().toISOString(),
      status: manifest.status,
      errorCode: manifest.errorCode,
      requestedModes: manifest.requestedModes,
      discoveredPdfs: manifest.files.length,
      files: manifest.files.map(
        ({ filename, pdfHash, parse, live, offline }) => ({
          filename,
          pdfHash,
          parse,
          live,
          offline,
        }),
      ),
      authorization: manifest.authorization,
      preferencesPreserved: manifest.preservation.preserved,
      qualitySummary: 'summary.json',
      review:
        manifest.status === 'REVIEW_REQUIRED'
          ? {
              pool: 'review-pool.json',
              labels: 'labels.json',
              instructions:
                'Read both sanitized source excerpts. Replace UNREVIEWED with source-grounded labels and two-sided references; record engineer/source-review provenance, not independent human validation. Rerun the identical CLI command. Never derive labels from model judgments.',
            }
          : null,
    });
    if (app) await app.close();
  }
  if (thrown) {
    // Codes only: never dump errors that could contain DB URLs, credentials,
    // parse output, prompts, generated text or source documents.
    console.error(manifest.errorCode ?? 'RECOMMENDATION_QA_FAILED');
    console.error(`Private evidence: ${relative(ROOT, opts.outputDir)}`);
    process.exitCode = manifest.status === 'REVIEW_REQUIRED' ? 2 : 1;
    return;
  }
  console.log(
    `Real recommendation evaluation passed. Private evidence: ${relative(ROOT, opts.outputDir)}`,
  );
}

void main().catch((error: unknown) => {
  console.error(safeCode(error));
  process.exitCode = 1;
});
