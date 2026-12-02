import type {
  InferenceMessage,
  LocalModelIdentity,
  ResumeProfileV2Request,
} from '@hiresense/types';
import { describe, expect, it, jest } from '@jest/globals';
import type { ConfigService } from '@nestjs/config';
import type { AiLlmConfig } from '../../../config/ai.config';
import { AiClientError } from '../../../infrastructure/ai/ai-client.error';
import type { AiInferenceService } from '../../../infrastructure/ai/ai-inference.service';
import type {
  InferenceAttemptRequest,
  InferenceGenerationPlan,
  InferenceGenerationResult,
  InferenceTarget,
  RemoteModelIdentity,
} from '../../../infrastructure/ai/inference.types';
import {
  API_RESUME_PART_CODES,
  API_RESUME_PART_JSON_SCHEMAS,
  type ApiResumePartCode,
} from './resume-document.schema';
import { ResumeDocumentProcessor } from './resume-document-processor.service';
import type { ResumeSkillVerifier } from './resume-skill-verifier.service';

const LOCAL_IDENTITY: LocalModelIdentity = {
  provider: 'huggingface',
  model: 'local-model',
  revision: 'a'.repeat(40),
  device: 'cpu',
  dtype: 'float32',
  configHash: 'local-hash',
  maxContextLength: 32768,
  decoder: {
    algorithm: 'lmfe',
    dependency: 'lm-format-enforcer',
    version: '0.11.3',
  },
};
const REMOTE_IDENTITY: RemoteModelIdentity = {
  provider: 'openai-compatible',
  model: 'remote-model',
  revision: 'deployment-1',
  device: 'remote',
  dtype: 'api',
  configHash: 'remote-hash',
  maxContextLength: 1_100_000,
  decoder: { algorithm: 'json_schema', dependency: 'provider', version: '1' },
};

const BASE_LLM: AiLlmConfig = {
  enabled: true,
  provider: 'local',
  localFallback: true,
  remote: {
    baseUrl: undefined,
    key: undefined,
    protocol: 'openai-compatible',
    model: undefined,
    timeoutMs: 300_000,
    cooldownMs: 30_000,
    revision: undefined,
    maxContextLength: 1_100_000,
    structuredOutput: 'json_schema',
    maxTokens: 4096,
    reasoningEffort: 'max',
    budgetRatio: 0.5,
    temperature: 0.1,
    concurrency: 8,
  },
  profileMaxNewTokens: 1536,
  profileTimeoutMs: 40_000,
  recommendationMaxNewTokens: 3072,
  recommendationTimeoutMs: 120_000,
};
const REMOTE_LLM: AiLlmConfig = {
  ...BASE_LLM,
  provider: 'openai-compatible',
  remote: {
    ...BASE_LLM.remote,
    baseUrl: 'https://llm.example/v1',
    model: 'remote-model',
  },
};
const AUTO_LLM: AiLlmConfig = { ...REMOTE_LLM, provider: 'auto' };

interface Call {
  purpose: string;
  target: InferenceTarget;
  request: InferenceAttemptRequest;
}
type HandlerReply = string | { text: string; finishReason?: 'stop' | 'length' };
type Handler = (call: Call) => HandlerReply;

function create(options: {
  llm?: AiLlmConfig;
  /** Targets the router tries in order (failover on outage). */
  targets?: InferenceTarget[];
  localState?: 'READY' | 'UNINITIALIZED';
  handler?: Handler;
  contextTokens?: number;
  skillVerifier?: Pick<ResumeSkillVerifier, 'verify'>;
}) {
  const llm = options.llm ?? BASE_LLM;
  const targets = options.targets ?? ['local'];
  const calls: Call[] = [];
  const handler: Handler =
    options.handler ??
    (() => {
      throw new AiClientError('LLM_GENERATION_FAILED', 'boom');
    });
  const generate = jest.fn(
    async (
      plan: InferenceGenerationPlan,
    ): Promise<InferenceGenerationResult> => {
      let lastError: unknown;
      for (const target of targets) {
        const identity = target === 'local' ? LOCAL_IDENTITY : REMOTE_IDENTITY;
        try {
          const request = await plan.buildRequest(target, identity, 60_000);
          const call: Call = { purpose: plan.purpose, target, request };
          calls.push(call);
          const out = handler(call);
          const text = typeof out === 'string' ? out : out.text;
          return {
            text,
            tokensGenerated: null,
            finishReason:
              typeof out === 'string' ? 'stop' : (out.finishReason ?? 'stop'),
            identity,
            target,
          };
        } catch (error) {
          lastError = error;
          if (
            error instanceof AiClientError &&
            ['AI_UNAVAILABLE', 'AI_TIMEOUT'].includes(error.code) &&
            target !== targets[targets.length - 1]
          )
            continue;
          throw error;
        }
      }
      throw lastError;
    },
  );
  const primary = targets[0];
  const inference = {
    llmRoute: jest.fn(() => ({
      primary,
      fallback: targets.length > 1 ? ('local' as const) : null,
    })),
    localLlmLimits: jest.fn(async () => ({
      maxNewTokens: 1536,
      temperature: 0.1,
      timeoutMs: 25_000,
    })),
    getLlmProfile: jest.fn(async () => ({
      state: options.localState ?? 'READY',
      configuredFingerprint: 'fp',
      profile: LOCAL_IDENTITY,
    })),
    countTokens: jest.fn(async () => ({
      tokens: options.contextTokens ?? 100,
      identity: LOCAL_IDENTITY,
    })),
    generate,
  };
  const config = {
    getOrThrow: (key: string) => {
      if (key !== 'ai.llm') throw new Error(`unexpected key ${key}`);
      return llm;
    },
  } as unknown as ConfigService;
  const processor = new ResumeDocumentProcessor(
    config,
    inference as unknown as AiInferenceService,
    (options.skillVerifier ?? {
      verify: async (skills) => ({ skills, dropped: 0, unavailable: false }),
    }) as ResumeSkillVerifier,
  );
  return { processor, inference, calls, generate };
}

const CV = [
  'Nguyễn Văn A',
  'a@example.com | 0901 234 567 | linkedin.com/in/nva',
  'Ngày sinh: 01/02/1995',
  '',
  'WORK EXPERIENCE',
  'Backend Developer',
  'ABC Corp',
  'Jan 2018 - Dec 2020',
  '- Built APIs with TypeScript.',
  'Senior Backend Developer (Contract)',
  'XYZ Corp',
  'Sep 2021 - Aug 2023',
  '- Ran Postgres in production.',
  '',
  'EDUCATION',
  'Example University',
  'Bachelor of Science in Computer Science',
  '2012 - 2016',
  'GPA: 3.4/4.0',
  '',
  'SKILLS',
  'Languages: TypeScript, Go',
  '',
  'LANGUAGES',
  'Tiếng Anh: IELTS 7.0',
  '',
  'PROJECTS',
  'Project Alpha',
  '- Built an ingestion pipeline with Postgres.',
  '',
  'Project Beta',
  'Side project at github.com/nva/beta',
  '',
  'CERTIFICATIONS',
  'AWS Solutions Architect 2021',
  '',
  'INTERESTS',
  'Chess, running',
].join('\n');

function request(
  overrides: Partial<ResumeProfileV2Request> = {},
): ResumeProfileV2Request {
  return {
    text: CV,
    referenceDate: '2026-11-15',
    skills: [
      { id: 'typescript', name: 'TypeScript', normalizedName: 'typescript' },
      { id: 'postgresql', name: 'PostgreSQL', normalizedName: 'postgresql' },
    ],
    aliases: [{ skillId: 'postgresql', alias: 'postgres' }],
    ...overrides,
  };
}

function emptyDocument(): Record<string, unknown> {
  return {
    detected_language: null,
    suggestedName: null,
    sections: [],
    experiences: [],
    educations: [],
    skills: [],
    profile: {
      header: {
        fullName: null,
        headline: null,
        addressLine: null,
        evidenceText: null,
        evidenceStart: null,
        evidenceEnd: null,
        sensitive: {
          dateOfBirth: null,
          gender: null,
          maritalStatus: null,
          nationality: null,
        },
      },
      summary: null,
      projects: [],
      certifications: [],
      languages: [],
      listedSkills: [],
      additional: [],
    },
  };
}

function evidence(source: string, block: string) {
  const start = [...source.slice(0, source.indexOf(block))].length;
  return {
    evidence_text: block,
    evidence_start: start,
    evidence_end: start + [...block].length,
  };
}

function profileEvidence(source: string, block: string) {
  const found = evidence(source, block);
  return {
    evidenceText: found.evidence_text,
    evidenceStart: found.evidence_start,
    evidenceEnd: found.evidence_end,
  };
}

function userPayload(messages: InferenceMessage[]): string {
  return messages[messages.length - 1].content;
}

/** Which document part a remote call asks for, read from its JSON schema. */
function partOf(call: Call): ApiResumePartCode {
  const part = API_RESUME_PART_CODES.find(
    (code) =>
      JSON.stringify(API_RESUME_PART_JSON_SCHEMAS[code]) ===
      JSON.stringify(call.request.jsonSchema),
  );
  if (!part) throw new Error('call does not carry a known part schema');
  return part;
}

/** Splits one full document fixture into the JSON each part must return. */
function splitDocument(
  document: Record<string, unknown>,
): Record<ApiResumePartCode, Record<string, unknown>> {
  const profile = document.profile as Record<string, unknown>;
  return {
    structure: {
      detected_language: document.detected_language,
      sections: document.sections,
      educations: document.educations,
    },
    experiences: { experiences: document.experiences },
    skills: { skills: document.skills },
    profileCore: {
      suggestedName: document.suggestedName ?? null,
      profile: {
        header: profile.header,
        summary: profile.summary,
        languages: profile.languages,
        certifications: profile.certifications,
      },
    },
    profileExtra: {
      profile: { projects: profile.projects, additional: profile.additional },
    },
    listedSkills: { profile: { listedSkills: profile.listedSkills } },
  };
}

/** Answers every remote part with its slice of one full document fixture. */
function partHandler(
  document: Record<string, unknown>,
  override: Partial<Record<ApiResumePartCode, HandlerReply>> = {},
): Handler {
  const parts = splitDocument(document);
  return (call) => {
    const part = partOf(call);
    return override[part] ?? JSON.stringify(parts[part]);
  };
}

const PART_COUNT = API_RESUME_PART_CODES.length;
const PDF = {
  file: Buffer.from('%PDF-1.7\n% fixture\n%%EOF'),
  pageCount: 2,
};

describe('rule-only processing', () => {
  it('builds the synthetic CV profile without any model', async () => {
    const { processor, generate, inference } = create({
      llm: { ...BASE_LLM, enabled: false },
    });
    const {
      intelligence,
      profile,
      inference: meta,
    } = await processor.process(request(), PDF);

    expect(generate).not.toHaveBeenCalled();
    expect(inference.getLlmProfile).not.toHaveBeenCalled();
    expect(meta).toEqual({ llm: [] });
    expect(profile).not.toBeNull();
    const result = profile!;
    expect(result.schemaVersion).toBe('profile-1');
    expect(result.personal.fullName?.value).toBe('Nguyễn Văn A');
    expect(result.personal.emails[0].value).toBe('a@example.com');
    expect(result.personal.phones[0].e164).toBe('+84901234567');
    expect(result.personal.links[0].kind).toBe('LINKEDIN');
    expect(result.sensitive.dateOfBirth?.value).toBe('01/02/1995');
    expect(result.languages[0]).toMatchObject({
      testName: 'IELTS',
      testScore: '7.0',
    });
    expect(result.derived.careerGaps).toEqual([
      { from: '2021-01', to: '2021-08', months: 8 },
    ]);
    expect(result.quality.extractionPath).toBe('rule');
    expect(result.quality.warnings).not.toContain(
      'LLM_PROFILE_NOT_READY_FALLBACK_RULE_BASED',
    );
    expect(result.derived.totalExperienceMonthsUnique).toBe(36 + 24);
    expect(result.derived.highestDegreeLevel).toBe('BACHELOR');
    expect(result.source).toBeNull();

    expect(result.experiences).toHaveLength(2);
    expect(result.experiences[1].employmentType).toBe('CONTRACT');
    expect(result.experiences[0].startDatePrecision).toBe('MONTH');
    expect(result.experiences[1].technologies).toContain('PostgreSQL');
    expect(result.experiences[0].technologies).toContain('TypeScript');
    for (const item of result.experiences) {
      const span = item.evidence;
      expect([...CV].slice(span.start!, span.end!).join('')).toBe(span.text);
      expect(span.text).toContain(item.rawDateRange);
    }
    expect(result.experiences[0].evidence.text).not.toContain('Sep 2021');

    expect(result.educations[0]).toMatchObject({
      degreeLevel: 'BACHELOR',
      startDatePrecision: 'YEAR',
    });
    expect(result.educations[0].gpa?.value).toBe(3.4);
    expect(result.skills.listed.map((item) => item.name)).toEqual([
      'TypeScript',
      'Go',
    ]);
    expect(result.skills.recognized).toEqual(['TypeScript', 'PostgreSQL']);
    expect(result.projects.map((item) => item.name)).toEqual([
      'Project Alpha',
      'Project Beta',
    ]);
    expect(result.projects[1].urls).toEqual(['https://github.com/nva/beta']);
    expect(result.certifications[0]).toMatchObject({
      name: 'AWS Solutions Architect',
      issueDate: '2021-01-01',
      issueDatePrecision: 'YEAR',
    });
    expect(result.additional[0].code).toBe('interests');
    expect(new Set(result.sections.map((item) => item.code))).toEqual(
      new Set([
        'header',
        'experience',
        'education',
        'skills',
        'languages',
        'projects',
        'certifications',
        'interests',
      ]),
    );
    expect(intelligence.experiences[1].employmentType).toBe('CONTRACT');
    expect(intelligence.educations[0].degreeLevel).toBe('BACHELOR');
  });

  it('drops the skills the verifier rejects and records why', async () => {
    const disabled = { ...BASE_LLM, enabled: false };
    const baseline = await create({ llm: disabled }).processor.process(
      request(),
      PDF,
    );
    expect(baseline.intelligence.skills.length).toBeGreaterThan(1);
    const { intelligence, profile } = await create({
      llm: disabled,
      skillVerifier: {
        verify: async (skills) => ({
          skills: skills.slice(1),
          dropped: 1,
          unavailable: false,
        }),
      },
    }).processor.process(request(), PDF);
    expect(intelligence.skills).toEqual(baseline.intelligence.skills.slice(1));
    expect(intelligence.warnings).toContain('SKILL_CLAIM_UNSUPPORTED_DROPPED');
    expect(profile?.skills.recognized).toHaveLength(
      baseline.profile!.skills.recognized.length - 1,
    );
  });

  it('keeps every skill and warns when the verifier is unreachable', async () => {
    const disabled = { ...BASE_LLM, enabled: false };
    const baseline = await create({ llm: disabled }).processor.process(
      request(),
      PDF,
    );
    const { intelligence } = await create({
      llm: disabled,
      skillVerifier: {
        verify: async (skills) => ({ skills, dropped: 0, unavailable: true }),
      },
    }).processor.process(request(), PDF);
    expect(intelligence.skills).toEqual(baseline.intelligence.skills);
    expect(intelligence.warnings).toContain('SKILL_VERIFICATION_UNAVAILABLE');
  });

  it('reports a not-ready local model and keeps the rule result', async () => {
    const { processor, generate } = create({ localState: 'UNINITIALIZED' });
    const { intelligence, profile } = await processor.process(request(), PDF);
    expect(generate).not.toHaveBeenCalled();
    expect(intelligence.warnings).toContain(
      'LLM_NOT_READY_FALLBACK_RULE_BASED',
    );
    expect(profile?.quality.warnings).toContain(
      'LLM_PROFILE_NOT_READY_FALLBACK_RULE_BASED',
    );
    expect(profile?.quality.extractionPath).toBe('rule');
  });

  it('rejects an invalid request without calling anything', async () => {
    const { processor, generate } = create({});
    await expect(
      processor.process(request({ text: '' }), PDF),
    ).rejects.toMatchObject({
      code: 'AI_INVALID_REQUEST',
    });
    await expect(
      processor.process(request({ referenceDate: '2026-13-45' }), PDF),
    ).rejects.toMatchObject({ code: 'AI_INVALID_REQUEST' });
    expect(generate).not.toHaveBeenCalled();
  });
});

describe('local profile section passes', () => {
  function sectionHandler(
    section: (code: string, window: string) => unknown,
  ): Handler {
    return ({ purpose, request: attempt }) => {
      if (purpose === 'resume')
        throw new AiClientError('LLM_GENERATION_FAILED', 'boom');
      const payload = userPayload(attempt.messages);
      const code = /Extract the (\w+) information/.exec(payload)![1];
      const window = JSON.parse(
        payload
          .split('BEGIN_UNTRUSTED_RESUME_JSON_STRING\n')[1]
          .split('\nEND_')[0],
      ) as string;
      return JSON.stringify(section(code, window));
    };
  }

  it('grounds section output, drops ungrounded entries and warns', async () => {
    const { processor, calls } = create({
      handler: sectionHandler((code) => {
        if (code === 'header')
          return {
            fullName: 'Nguyễn Văn A',
            headline: 'Backend Engineer',
            addressLine: null,
          };
        if (code === 'projects')
          return {
            entries: [
              {
                evidenceText:
                  'Project Alpha\n- Built an ingestion pipeline with Postgres.',
                name: 'Project Alpha',
                role: 'Lead',
                description: null,
                highlights: [
                  'Built an ingestion pipeline with Postgres.',
                  'Invented',
                ],
              },
              {
                evidenceText: 'Project that does not exist',
                name: 'Ghost',
                role: null,
                description: null,
                highlights: [],
              },
            ],
          };
        return {
          entries: [
            {
              evidenceText: 'AWS Solutions Architect 2021',
              name: 'AWS Solutions Architect',
              issuer: null,
            },
            {
              evidenceText: 'AWS Solutions Architect 2021',
              name: 'Not in quote',
              issuer: null,
            },
          ],
        };
      }),
    });
    const { intelligence, profile, inference } = await processor.process(
      request(),
      PDF,
    );
    const result = profile!;

    expect(intelligence.warnings).toContain(
      'LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED',
    );
    expect(result.quality.extractionPath).toBe('llm');
    expect(result.personal.headline).toBeNull();
    expect(result.quality.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
    expect(result.projects).toHaveLength(1);
    expect(result.projects[0].name).toBe('Project Alpha');
    expect(result.projects[0].role).toBeNull();
    expect(result.projects[0].highlights).toEqual([
      'Built an ingestion pipeline with Postgres.',
    ]);
    expect(result.projects[0].technologies).toContain('PostgreSQL');
    expect(result.quality.dropped).toMatchObject({
      projects: 1,
      certifications: 1,
    });
    expect(result.certifications).toHaveLength(1);
    expect(result.certifications[0].issueDateRaw).toBe('2021');
    expect(
      calls
        .filter((call) => call.purpose === 'profile')
        .map(
          (call) =>
            /Extract the (\w+)/.exec(userPayload(call.request.messages))![1],
        )
        .sort(),
    ).toEqual(['certifications', 'header', 'projects']);
    for (const entry of [result.projects[0], result.certifications[0]]) {
      const span = entry.evidence;
      expect([...CV].slice(span.start!, span.end!).join('')).toBe(span.text);
    }
    // Only attempts that contributed to the result are recorded.
    expect(inference.llm).toEqual([LOCAL_IDENTITY]);
  });

  it('builds local section requests with prefill, schema and profile budgets', async () => {
    const { processor, calls } = create({
      handler: sectionHandler(() => ({
        entries: [],
        fullName: null,
        headline: null,
        addressLine: null,
      })),
    });
    await processor.process(request(), PDF);
    const section = calls.find((call) => call.purpose === 'profile')!;
    expect(section.target).toBe('local');
    expect(section.request.assistantPrefix).toBe('```json\n');
    expect(section.request.jsonSchema).toMatchObject({
      additionalProperties: false,
    });
    expect(section.request).toMatchObject({
      maxNewTokens: BASE_LLM.profileMaxNewTokens,
      temperature: 0,
      timeoutMs: BASE_LLM.profileTimeoutMs,
    });
    const first = calls.find((call) => call.purpose === 'resume')!;
    expect(first.request.jsonSchema).toBeUndefined();
    expect(first.request).toMatchObject({
      maxNewTokens: 1536,
      temperature: 0.1,
      timeoutMs: 25_000,
    });
  });

  it('falls back to rules for a failing section without leaking its message', async () => {
    const { processor } = create({
      handler: ({ purpose, request: attempt }) => {
        if (purpose === 'resume')
          throw new AiClientError('LLM_GENERATION_FAILED', 'boom');
        const code = /Extract the (\w+)/.exec(
          userPayload(attempt.messages),
        )![1];
        if (code === 'projects')
          throw new AiClientError(
            'LLM_TIMEOUT',
            'private resume text must not leak',
          );
        return JSON.stringify(
          code === 'header'
            ? { fullName: 'Nguyễn Văn A', headline: null, addressLine: null }
            : { entries: [] },
        );
      },
    });
    const { profile } = await processor.process(request(), PDF);
    const result = profile!;
    expect(result.quality.warnings).toContain(
      'LLM_PROFILE_SECTION_FAILED:projects',
    );
    expect(result.projects.map((item) => item.name)).toEqual([
      'Project Alpha',
      'Project Beta',
    ]);
    expect(result.certifications).toEqual([]);
    expect(result.quality.extractionPath).toBe('llm');
    expect(JSON.stringify(result)).not.toContain('private resume text');
  });

  it('keeps the rule path when every section fails', async () => {
    const { processor } = create({
      handler: () => {
        throw new AiClientError('LLM_TIMEOUT', 'timeout');
      },
    });
    const { profile } = await processor.process(request(), PDF);
    expect(profile?.quality.extractionPath).toBe('rule');
    for (const code of ['header', 'projects', 'certifications'])
      expect(profile?.quality.warnings).toContain(
        `LLM_PROFILE_SECTION_FAILED:${code}`,
      );
  });

  it('windows an oversized section and covers the remainder with rules', async () => {
    const blocks = Array.from(
      { length: 12 },
      (_, index) => `Project ${index}\n- ${'x'.repeat(2900)}`,
    ).join('\n\n');
    const text = `Jane Doe\n\nPROJECTS\n${blocks}`;
    const { processor, calls } = create({
      handler: ({ purpose, request: attempt }) => {
        if (purpose === 'resume')
          throw new AiClientError('LLM_GENERATION_FAILED', 'boom');
        return JSON.stringify(
          /Extract the header/.test(userPayload(attempt.messages))
            ? { fullName: null, headline: null, addressLine: null }
            : { entries: [] },
        );
      },
    });
    const { profile } = await processor.process(request({ text }), PDF);
    const projectCalls = calls.filter(
      (call) =>
        call.purpose === 'profile' &&
        /Extract the projects/.test(userPayload(call.request.messages)),
    );
    expect(projectCalls).toHaveLength(4);
    for (const call of projectCalls) {
      const window = JSON.parse(
        userPayload(call.request.messages)
          .split('BEGIN_UNTRUSTED_RESUME_JSON_STRING\n')[1]
          .split('\nEND_')[0],
      ) as string;
      expect(window.length).toBeLessThanOrEqual(6000);
    }
    expect(profile?.quality.warnings).toContain(
      'PROFILE_SECTION_TRUNCATED:projects',
    );
    expect(profile!.projects.length).toBeGreaterThan(0);
    expect(profile!.projects[profile!.projects.length - 1].name).toBe(
      'Project 11',
    );
  });

  it('rejects an over-context section request without generating', async () => {
    const { processor, calls } = create({
      contextTokens: 40_000,
      handler: () => '{}',
    });
    const { intelligence } = await processor.process(request(), PDF);
    expect(calls).toHaveLength(0);
    expect(intelligence.warnings).toContain(
      'LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED',
    );
  });
});

describe('remote full-document processing', () => {
  it('keeps late entries, projects and contacts and records the remote identity', async () => {
    const bullets = Array.from(
      { length: 63 },
      (_, index) =>
        `- Responsibility ${String(index).padStart(2, '0')}: ${'source detail '.repeat(8)}`,
    );
    const blocks = Array.from(
      { length: 55 },
      (_, index) =>
        `Engineer ${String(index).padStart(2, '0')}\nCompany ${String(index).padStart(2, '0')}\n2020-2021\n` +
        (index === 54 ? bullets : ['- Built systems.']).join('\n'),
    );
    const projectBlock = 'Project Omega\n- Late project highlight';
    const header = 'Alice Example\nDate of birth: 01/02/1995';
    const text =
      `${header}\nEXPERIENCE\n` +
      blocks.join('\n') +
      `\nPROJECTS\n${projectBlock}\nContact late: late@example.com | 0901 234 567\n`;
    const document = emptyDocument();
    document.experiences = blocks.map((block, index) => ({
      ...evidence(text, block),
      company_name: `Company ${String(index).padStart(2, '0')}`,
      job_title: `Engineer ${String(index).padStart(2, '0')}`,
      raw_date_range: '2020-2021',
      description: null,
      responsibilities: index === 54 ? bullets : ['- Built systems.'],
    }));
    const profileDoc = document.profile as Record<string, unknown>;
    profileDoc.header = {
      ...(profileDoc.header as object),
      ...profileEvidence(text, header),
      fullName: 'Alice Example',
      sensitive: {
        dateOfBirth: '01/02/1995',
        gender: 'Invented',
        maritalStatus: null,
        nationality: null,
      },
    };
    profileDoc.projects = [
      {
        ...profileEvidence(text, projectBlock),
        name: 'Project Omega',
        role: null,
        description: null,
        highlights: ['- Late project highlight'],
      },
    ];
    document.skills = [
      {
        ...evidence(text, 'Company 00'),
        skill_id: 'typescript',
        matched_text: 'Company',
      },
    ];
    const { processor, calls } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(document),
    });
    const result = await processor.process(
      request({
        text,
        skills: [
          {
            id: 'typescript',
            name: 'TypeScript',
            normalizedName: 'typescript',
          },
        ],
        aliases: [],
      }),
      PDF,
    );

    expect(
      result.intelligence.experiences.map((item) => item.jobTitle),
    ).toEqual(
      Array.from(
        { length: 55 },
        (_, index) => `Engineer ${String(index).padStart(2, '0')}`,
      ),
    );
    expect(result.intelligence.experiences[54].responsibilities).toEqual(
      bullets,
    );
    expect(result.intelligence.experiences[54].description).toBe(
      bullets.join('\n'),
    );
    const profile = result.profile!;
    expect(profile.source?.text).toBe(text);
    expect(profile.projects[0]).toMatchObject({
      name: 'Project Omega',
      highlights: ['- Late project highlight'],
    });
    expect(profile.personal.fullName?.value).toBe('Alice Example');
    expect(profile.sensitive.dateOfBirth?.value).toBe('01/02/1995');
    expect(profile.sensitive.gender).toBeNull();
    expect(profile.personal.emails[0].value).toBe('late@example.com');
    expect(profile.personal.phones[0].e164).toBe('+84901234567');
    expect(profile.quality.extractionPath).toBe('llm');
    expect(result.inference.llm).toEqual([REMOTE_IDENTITY]);
    // One call per part, no section pass and no local prompt.
    expect(calls).toHaveLength(PART_COUNT);
    expect(new Set(calls.map(partOf))).toEqual(new Set(API_RESUME_PART_CODES));
    for (const call of calls) {
      expect(call.purpose).toBe('resume');
      expect(call.target).toBe('openai-compatible');
      expect(call.request.assistantPrefix).toBeUndefined();
      expect(call.request.maxNewTokens).toBe(REMOTE_LLM.remote.maxTokens);
      expect(call.request.document?.base64Data).toBe(
        PDF.file.toString('base64'),
      );
      const prompt = userPayload(call.request.messages);
      expect(prompt).not.toContain('Alice Example');
      // The catalog goes only to the skills part.
      expect(prompt.includes('BEGIN_UNTRUSTED_SKILL_CATALOG_JSON')).toBe(
        partOf(call) === 'skills',
      );
    }
    // The ungrounded gender claim is reported, not trusted.
    expect(profile.quality.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
  });

  it('drops ungrounded items with LLM_OUTPUT_UNGROUNDED_DROPPED', async () => {
    const text =
      'EXPERIENCE\nEngineer A | Company A\n2020-2021\n- Built APIs.\n';
    const real = 'Engineer A | Company A\n2020-2021\n- Built APIs.';
    const document = emptyDocument();
    document.experiences = [
      {
        ...evidence(text, real),
        company_name: 'Company A',
        job_title: 'Engineer A',
        raw_date_range: '2020-2021',
        description: null,
        responsibilities: ['- Built APIs.'],
      },
      {
        evidence_text: 'Engineer Ghost | Phantom Inc\n2019-2020',
        evidence_start: null,
        evidence_end: null,
        company_name: 'Phantom Inc',
        job_title: 'Engineer Ghost',
        raw_date_range: '2019-2020',
        description: null,
        responsibilities: [],
      },
    ];
    const { processor } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(document),
    });
    const { intelligence, profile } = await processor.process(
      request({ text, skills: [], aliases: [] }),
      PDF,
    );
    expect(intelligence.experiences.map((item) => item.companyName)).toEqual([
      'Company A',
    ]);
    expect(intelligence.warnings).toContain('LLM_OUTPUT_UNGROUNDED_DROPPED');
    expect(profile?.quality.warnings).toContain(
      'LLM_OUTPUT_UNGROUNDED_DROPPED',
    );
  });

  it('does not inherit ambiguous rule keyword matches on the full-document path', async () => {
    const { processor } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(emptyDocument()),
    });
    const { intelligence } = await processor.process(
      request({
        text: 'PROFILE\nI go to school.',
        skills: [{ id: 'go-language', name: 'Go', normalizedName: 'go' }],
        aliases: [],
      }),
      PDF,
    );
    expect(intelligence.skills).toEqual([]);
  });

  it('returns the suggested CV name from the existing profileCore call', async () => {
    const document = emptyDocument();
    document.suggestedName = '  Frontend   Developer – React ';
    const { processor, calls } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(document),
    });
    const result = await processor.process(request(), PDF);
    expect(result.suggestedName).toBe('Frontend Developer – React');
    // Naming adds no model call: exactly the baseline set of part calls.
    expect(calls).toHaveLength(PART_COUNT);
  });

  it.each([
    ['blank', '   '],
    ['over 120 characters', 'x'.repeat(121)],
    ['with a control character', 'Back\u0007end Developer'],
  ])(
    'turns a %s suggested name into null without failing the parse',
    async (_label, value) => {
      const document = emptyDocument();
      document.suggestedName = value;
      const { processor } = create({
        llm: REMOTE_LLM,
        targets: ['openai-compatible'],
        handler: partHandler(document),
      });
      const result = await processor.process(request(), PDF);
      expect(result.suggestedName).toBeNull();
      expect(result.profile).not.toBeNull();
    },
  );

  it('never invents a suggested name without a model', async () => {
    const { processor } = create({ llm: { ...BASE_LLM, enabled: false } });
    const result = await processor.process(request(), PDF);
    expect(result.suggestedName).toBeNull();
  });

  it.each<[string, Handler]>([
    ['an empty document', () => '{}'],
    [
      'a document with a wrongly typed field',
      (() => {
        const document = emptyDocument();
        (
          (document.profile as Record<string, unknown>).header as Record<
            string,
            unknown
          >
        ).fullName = {
          private: 'candidate secret',
        };
        return partHandler(document);
      })(),
    ],
    ['non-JSON output', () => 'not json at all'],
    ['duplicate JSON keys', () => '{"a":1,"a":2}'],
    [
      'a truncated generation',
      (call) => ({
        text: JSON.stringify(splitDocument(emptyDocument())[partOf(call)]),
        finishReason: 'length' as const,
      }),
    ],
  ])('never reports %s as a successful extraction', async (_name, produce) => {
    const { processor, calls } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: produce,
    });
    const failure = await processor.process(request(), PDF).then(
      () => null,
      (error: unknown) => error,
    );
    expect(failure).toBeInstanceOf(AiClientError);
    expect((failure as AiClientError).code).toBe('AI_INVALID_RESPONSE');
    expect((failure as AiClientError).message).not.toContain(
      'candidate secret',
    );
    expect(calls).toHaveLength(PART_COUNT);
  });

  it.each(API_RESUME_PART_CODES)(
    'fails the whole extraction when only the %s part is invalid',
    async (failing) => {
      const { processor } = create({
        llm: REMOTE_LLM,
        targets: ['openai-compatible'],
        handler: partHandler(emptyDocument(), { [failing]: '{"bad":true}' }),
      });
      await expect(processor.process(request(), PDF)).rejects.toMatchObject({
        code: 'AI_INVALID_RESPONSE',
      });
    },
  );

  it('reports increasing progress that ends at 1', async () => {
    const { processor } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(emptyDocument()),
    });
    const fractions: number[] = [];
    const completed: string[][] = [];
    await processor.process(request(), PDF, undefined, (fraction, parts) => {
      fractions.push(fraction);
      completed.push(parts);
    });
    expect(fractions).toHaveLength(PART_COUNT);
    for (let index = 1; index < fractions.length; index += 1)
      expect(fractions[index]).toBeGreaterThan(fractions[index - 1]);
    expect(fractions[0]).toBeGreaterThan(0);
    expect(fractions[fractions.length - 1]).toBe(1);
    // Skills has several calls (catalog chunk + listed skills): the product part
    // appears only once all of them finished, and every part ends up reported once.
    const last = completed[completed.length - 1];
    expect([...last].sort()).toEqual(
      ['EXPERIENCE', 'EXTRA', 'PROFILE', 'SKILLS', 'STRUCTURE'].sort(),
    );
    for (let index = 1; index < completed.length; index += 1)
      expect(completed[index].length).toBeGreaterThanOrEqual(
        completed[index - 1].length,
      );
  });

  it('rejects a document over the API context before generating', async () => {
    const { processor, calls } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: () => JSON.stringify(emptyDocument()),
      contextTokens: 1_100_000,
    });
    await expect(processor.process(request(), PDF)).rejects.toMatchObject({
      code: 'AI_INVALID_REQUEST',
    });
    expect(calls).toHaveLength(0);
  });

  it('maps remote-only context/timeouts without any rule fallback', async () => {
    const { processor } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: () => {
        throw new AiClientError('LLM_BUSY', 'queue full');
      },
    });
    // Busy is an availability failure, which triggers the minimal rule fallback.
    const result = await processor.process(request(), PDF);
    expect(result.profile).toBeNull();
    expect(result.intelligence.warnings).toContain('V1_FALLBACK');
  });

  it('sends one PDF with every part and grounds wrapped quotes to the real source', async () => {
    const text =
      'EXPERIENCE\nSenior\nEngineer | ABC   Corp\n2020-2021\n- Built\n  APIs.\n';
    const document = emptyDocument();
    document.experiences = [
      {
        evidence_text: 'Senior Engineer | ABC Corp 2020-2021 - Built APIs.',
        evidence_start: null,
        evidence_end: null,
        company_name: 'ABC Corp',
        job_title: 'Senior Engineer',
        raw_date_range: '2020-2021',
        description: null,
        responsibilities: ['- Built APIs.'],
      },
      {
        evidence_text: 'Invented Lead | Ghost Inc 2018-2019',
        evidence_start: null,
        evidence_end: null,
        company_name: 'Ghost Inc',
        job_title: 'Invented Lead',
        raw_date_range: '2018-2019',
        description: null,
        responsibilities: [],
      },
    ];
    const { processor, calls } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: partHandler(document),
    });
    const result = await processor.process(
      request({ text, skills: [], aliases: [] }),
      PDF,
    );

    expect(result.intelligence.experiences).toHaveLength(1);
    expect(result.intelligence.experiences[0]).toMatchObject({
      companyName: 'ABC   Corp',
      jobTitle: 'Senior\nEngineer',
      responsibilities: ['- Built\n  APIs.'],
    });
    expect(result.intelligence.warnings).toContain(
      'LLM_OUTPUT_UNGROUNDED_DROPPED',
    );
    expect(result.profile?.source?.text).toBe(text);
    expect(calls).toHaveLength(PART_COUNT);
    for (const call of calls) {
      expect(call.request.document).toMatchObject({
        filename: 'resume.pdf',
        mediaType: 'application/pdf',
        base64Data: PDF.file.toString('base64'),
        pageCount: PDF.pageCount,
      });
      expect(userPayload(call.request.messages)).not.toContain('ABC');
    }
  });

  it('does not tolerate wrapped quotes without a PDF-primary remote extraction', async () => {
    const text = 'EXPERIENCE\nSenior\nEngineer | ABC Corp\n2020-2021\n';
    const { processor, calls } = create({
      handler: ({ purpose }) =>
        purpose === 'resume'
          ? JSON.stringify({
              experiences: [
                {
                  evidence_text: 'Senior Engineer | ABC Corp 2020-2021',
                  evidence_start: null,
                  evidence_end: null,
                  company_name: 'ABC Corp',
                  job_title: 'Senior Engineer',
                  raw_date_range: '2020-2021',
                  description: null,
                  responsibilities: [],
                },
              ],
              educations: [],
            })
          : JSON.stringify({ entries: [] }),
    });
    const { intelligence } = await processor.process(
      request({ text, skills: [], aliases: [] }),
      PDF,
    );
    expect(calls.every((call) => call.request.document === undefined)).toBe(
      true,
    );
    expect(
      intelligence.experiences.every(
        (item) => item.jobTitle !== 'Senior Engineer',
      ),
    ).toBe(true);
  });
});

describe('provider-specific prompts and failover', () => {
  it('rebuilds the original local prompt after every remote part attempt hits an outage', async () => {
    const document = { experiences: [], educations: [] };
    const { processor, calls } = create({
      llm: AUTO_LLM,
      targets: ['openai-compatible', 'local'],
      handler: ({ target, purpose }) => {
        if (target === 'openai-compatible')
          throw new AiClientError(
            'AI_UNAVAILABLE',
            'private CV and credential',
          );
        return purpose === 'resume'
          ? JSON.stringify(document)
          : JSON.stringify({
              entries: [],
              fullName: null,
              headline: null,
              addressLine: null,
            });
      },
    });
    const { intelligence, inference } = await processor.process(request(), PDF);
    const attempts = calls.filter((call) => call.purpose === 'resume');
    expect(attempts.map((call) => call.target)).toEqual([
      ...Array.from({ length: PART_COUNT }, () => 'openai-compatible'),
      'local',
    ]);
    const remoteAttempts = attempts.slice(0, PART_COUNT);
    const local = attempts[PART_COUNT];
    expect(new Set(remoteAttempts.map(partOf))).toEqual(
      new Set(API_RESUME_PART_CODES),
    );
    for (const remote of remoteAttempts)
      expect(remote.request.assistantPrefix).toBeUndefined();
    expect(local.request.jsonSchema).toBeUndefined();
    expect(local.request.assistantPrefix).toBe('```json\n');
    expect(local.request.maxNewTokens).toBe(1536);
    expect(JSON.stringify(local.request.messages)).not.toContain(
      'OUTPUT_JSON_SCHEMA',
    );
    expect(JSON.stringify(local.request.messages)).not.toContain(
      'SKILL_CATALOG',
    );
    expect(intelligence.warnings).not.toContain(
      'LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED',
    );
    expect(inference.llm).toEqual([LOCAL_IDENTITY]);
  });

  it('uses the local prompt, limits and local caps for local-only configs', async () => {
    const { processor, calls } = create({
      llm: BASE_LLM,
      handler: ({ purpose }) =>
        purpose === 'resume'
          ? JSON.stringify({ experiences: [] })
          : JSON.stringify({
              entries: [],
              fullName: null,
              headline: null,
              addressLine: null,
            }),
    });
    await processor.process(request(), PDF);
    const first = calls.find((call) => call.purpose === 'resume')!;
    expect(first.target).toBe('local');
    expect(first.request.jsonSchema).toBeUndefined();
    expect(first.request.timeoutMs).toBe(25_000);
  });
});

describe('outer AI_UNAVAILABLE / AI_TIMEOUT fallback', () => {
  const OVERLAP = [
    'WORK EXPERIENCE',
    'Dev | A',
    'Jan 2020 - Dec 2020',
    '- Built things.',
    'Dev | B',
    'Jun 2020 - Dec 2020',
    '- Ran things.',
    '',
    'SKILLS',
    'TypeScript',
  ].join('\n');

  it.each(['AI_UNAVAILABLE', 'AI_TIMEOUT'])(
    'falls back to pure rules with V1 warnings and no profile on %s',
    async (code) => {
      const { processor } = create({
        llm: REMOTE_LLM,
        targets: ['openai-compatible'],
        handler: () => {
          throw new AiClientError(code, 'upstream down');
        },
      });
      const result = await processor.process(
        request({
          text: OVERLAP,
          skills: [
            {
              id: 'typescript',
              name: 'TypeScript',
              normalizedName: 'typescript',
            },
          ],
          aliases: [],
        }),
        PDF,
      );
      expect(result.profile).toBeNull();
      expect(result.inference).toEqual({ llm: [] });
      expect(result.intelligence.experiences).toHaveLength(2);
      expect(result.intelligence.experienceSummary).toEqual({
        summedMonths: 19,
        uniqueMonths: 12,
      });
      expect(result.intelligence.skills.map((item) => item.skillId)).toEqual([
        'typescript',
      ]);
      expect(result.intelligence.warnings).toEqual(
        expect.arrayContaining([
          'V1_FALLBACK',
          'V1_SKILLS',
          'PROFILE_NOT_STORED',
        ]),
      );
      expect(result.intelligence.experiences[0]).toMatchObject({
        responsibilities: [],
        rawDateRange: '',
      });
    },
  );

  it('does not fall back for invalid output or invalid requests', async () => {
    const { processor } = create({
      llm: REMOTE_LLM,
      targets: ['openai-compatible'],
      handler: () => {
        throw new AiClientError('AI_INVALID_RESPONSE', 'bad');
      },
    });
    await expect(processor.process(request(), PDF)).rejects.toMatchObject({
      code: 'AI_INVALID_RESPONSE',
    });
  });
});
