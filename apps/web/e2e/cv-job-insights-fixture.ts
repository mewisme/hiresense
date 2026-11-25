import type {
  ApplicationMatchRunResponse,
  CvJobInsightsView,
  RecruiterCvJobInsightsView,
} from '@hiresense/types';

export const SENTINEL_PIPELINE = 'internal-matching-qa-sentinel';
export const SENTINEL_MODEL = 'secret-model-v99';
export const SENTINEL_REVISION = 'secret-rev-xyz';

export const resumeEvidence =
  'Led a team of 5 building a model deployment pipeline for Kubernetes services.';
export const jobEvidence = 'Operate Kubernetes workloads and own the model deployment pipeline.';
export const longQuote = `${'Averyveryveryverylongunbrokentokenwithoutspaces'.repeat(6)} then normal words continue here.`;

const citations = [
  { source: 'RESUME' as const, quote: resumeEvidence },
  { source: 'JOB' as const, quote: jobEvidence },
];

/** A safe candidate/recruiter summary: no score, level, weights or pipeline identity. */
export function insightsView(overrides: Partial<CvJobInsightsView> = {}): CvJobInsightsView {
  return {
    id: 'fit-run-qa',
    jobVersionId: 'jv-1',
    resumeVersionId: 'rv-b',
    completedAt: '2026-11-09T08:00:05.000Z',
    status: 'SUCCEEDED',
    strengths: [
      {
        code: 'REQUIREMENT_SUPPORTED',
        target: { kind: 'REQUIREMENT', text: 'Kubernetes operations', priority: 'REQUIRED' },
        citations,
      },
    ],
    relatedStrengths: [
      {
        code: 'TRANSFERABLE_WORK',
        target: { kind: 'AXIS', axis: 'domain' },
        citations: [
          { source: 'RESUME', quote: longQuote },
          { source: 'JOB', quote: jobEvidence },
        ],
      },
    ],
    clarifications: [
      {
        code: 'NOT_SHOWN',
        target: { kind: 'REQUIREMENT', text: 'AWS certification', priority: 'PREFERRED' },
        citations: [{ source: 'JOB', quote: 'AWS certification is a plus.' }],
      },
    ],
    coverage: 'COMPLETE',
    notices: ['REFERENCE_ONLY'],
    canRetry: false,
    ...overrides,
  };
}

export function recruiterInsightsView(
  overrides: Partial<RecruiterCvJobInsightsView> = {},
): RecruiterCvJobInsightsView {
  return {
    ...insightsView(),
    requirements: [
      { text: 'Kubernetes operations', priority: 'REQUIRED', status: 'SUPPORTED', citations },
      {
        text: 'AWS certification',
        priority: 'PREFERRED',
        status: 'NOT_EVIDENCED',
        citations: [{ source: 'JOB', quote: 'AWS certification is a plus.' }],
      },
    ],
    canRequest: true,
    ...overrides,
  };
}

export function candidateApplicationDetail(id: string) {
  return {
    id,
    jobId: 'job-1',
    jobVersionId: 'jv-1',
    resumeVersionId: 'rv-1',
    coverLetter: 'Hello',
    appliedAt: '2026-11-09T08:00:00.000Z',
    withdrawnAt: null,
    currentStage: {
      id: 'stage-1',
      code: 'APPLIED',
      name: 'Đã ứng tuyển',
      ordinal: 1,
      isTerminal: false,
      terminalOutcome: null,
    },
    job: {
      id: 'job-1',
      slug: 'backend-dev',
      status: 'PUBLISHED',
      company: {
        id: 'comp-1',
        name: 'Tech Corp',
        slug: 'tech-corp',
        description: 'Tech company',
        websiteUrl: 'https://techcorp.example.com',
      },
    },
    jobVersion: {
      id: 'jv-1',
      versionNo: 1,
      title: 'Backend Engineer',
      summary: 'Job summary',
      employmentType: 'FULL_TIME',
      workplaceType: 'HYBRID',
    },
    resumeVersion: {
      id: 'rv-1',
      versionNo: 1,
      resume: { id: 'res-1', name: 'Software Engineer CV' },
    },
  };
}

export function recruiterApplicationDetail(id: string) {
  const base = candidateApplicationDetail(id);
  return {
    id,
    jobId: base.jobId,
    jobVersionId: base.jobVersionId,
    resumeVersionId: base.resumeVersionId,
    coverLetter: null,
    appliedAt: base.appliedAt,
    withdrawnAt: null,
    currentStage: base.currentStage,
    candidate: {
      id: 'cand-1',
      fullName: 'Nguyen Van A',
      phone: null,
      headline: 'Backend developer',
      summary: null,
      city: null,
      region: null,
      countryCode: null,
      experienceMonthsDeclared: null,
      portfolioUrl: null,
      githubUrl: null,
      linkedinUrl: null,
    },
    company: { id: 'comp-1', name: 'Tech Corp', slug: 'tech-corp' },
    job: { id: 'job-1', slug: 'backend-dev', status: 'PUBLISHED' },
    jobVersion: base.jobVersion,
    resumeVersion: base.resumeVersion,
  };
}

/** Recruiter-only score run; the candidate summary above never carries these fields. */
export const recruiterScoreRun: ApplicationMatchRunResponse = {
  id: 'match-run-qa',
  applicationId: 'app-qa-1',
  resumeParseRunId: 'resume-parse-qa',
  jobVersionId: 'job-version-qa',
  pipelineVersionId: 'pipeline-v2',
  status: 'SUCCEEDED',
  overallScore: 88.5,
  startedAt: '2026-11-09T08:00:00.000Z',
  completedAt: '2026-11-09T08:00:05.000Z',
  errorCode: null,
  errorMessage: null,
  createdAt: '2026-11-09T08:00:00.000Z',
  pipeline: {
    id: 'pipe-1',
    code: SENTINEL_PIPELINE,
    pipelineType: 'HYBRID',
    semanticVersion: '2.0.0-qa',
    codeRevision: SENTINEL_REVISION,
  },
  explainability: {
    kind: 'HYBRID',
    scoreMeaning: 'DECISION_SUPPORT_FIT',
    semanticModel: {
      provider: 'secret-provider',
      model: SENTINEL_MODEL,
      revision: SENTINEL_REVISION,
      outputDimension: 1024,
      configHash: 'hash123',
    },
    warnings: [],
  },
  resumeParseRun: {
    id: 'parse-1',
    status: 'SUCCEEDED',
    detectedLanguage: 'vi',
    startedAt: null,
    completedAt: null,
    createdAt: '2026-11-09T08:00:00.000Z',
  },
  components: [
    {
      code: 'SKILL_EXACT',
      rawScore: 92,
      weight: 0.45,
      weightedScore: 41.4,
      details: null,
      explanation: {
        status: null,
        formulaVersion: null,
        configuredWeight: 0.45,
        effectiveWeight: 0.45,
        semantic: null,
        experience: null,
        education: null,
      },
    },
    {
      code: 'SKILL_SEMANTIC',
      rawScore: 86,
      weight: 0.15,
      weightedScore: 12.9,
      details: null,
      explanation: {
        status: null,
        formulaVersion: null,
        configuredWeight: 0.15,
        effectiveWeight: 0.15,
        semantic: null,
        experience: null,
        education: null,
      },
    },
    {
      code: 'EXPERIENCE',
      rawScore: 88,
      weight: 0.25,
      weightedScore: 22,
      details: null,
      explanation: {
        status: null,
        formulaVersion: null,
        configuredWeight: 0.25,
        effectiveWeight: 0.25,
        semantic: null,
        experience: {
          knownExperienceMonths: 36,
          requiredMinMonths: 24,
          preferredMaxMonths: null,
          experienceMonthsSource: null,
        },
        education: null,
      },
    },
    {
      code: 'EDUCATION',
      rawScore: 81.33,
      weight: 0.15,
      weightedScore: 12.1995,
      details: null,
      explanation: {
        status: null,
        formulaVersion: null,
        configuredWeight: 0.15,
        effectiveWeight: 0.15,
        semantic: null,
        experience: null,
        education: {
          highestDegree: 'BACHELOR',
          requiredMinDegree: 'BACHELOR',
        },
      },
    },
  ],
  skills: [
    {
      status: 'MATCHED',
      signal: 'SEMANTIC',
      similarityScore: 0.94,
      evidenceText: 'Built a model deployment pipeline for high-scale microservices.',
      requirement: {
        jobVersionSkillId: '1',
        skillId: 'skill-1',
        name: 'Kubernetes',
        normalizedName: 'kubernetes',
        importance: 'REQUIRED',
        isRequired: true,
        weight: '1',
        minExperienceMonths: 24,
      },
      resumeSkill: {
        skillId: 'skill-1',
        name: 'Kubernetes',
        normalizedName: 'kubernetes',
        confidence: '0.95',
      },
    },
  ],
};
