export interface ApplicationPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface ApplicationSummary {
  all: number;
  unseen: number | null;
  applied: number;
  inProgress: number;
  stale: number;
}

export interface ApplicationPage<T> {
  items: T[];
  pagination: ApplicationPagination;
  summary: ApplicationSummary;
}

export interface ApplicationNextInterview {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  candidateConfirmedAt: string | null;
}

export interface CandidateApplicationListItem {
  id: string;
  jobId: string;
  appliedAt: string;
  withdrawnAt: string | null;
  stageEnteredAt: string;
  nextInterview: ApplicationNextInterview | null;
  currentStage: { id: string; code: string; name: string };
  job: { id: string; slug: string; status: string; company: { id: string; name: string } };
  jobVersion: {
    id: string;
    title: string;
    summary: string | null;
    employmentType: string | null;
    workplaceType: string | null;
  };
}

export interface CandidateApplicationsResponse extends ApplicationPage<CandidateApplicationListItem> {
  summary: ApplicationSummary & { unseen: null };
}

export type RecruiterRankingWarning =
  | 'NO_MATCH_RESULT'
  | 'INCOMPATIBLE_PIPELINE'
  | 'MATCH_INCOMPLETE'
  | 'STALE_JOB_VERSION'
  | 'STALE_RESUME_PARSE'
  | 'COMPONENT_UNAVAILABLE'
  | 'COMPONENT_UNKNOWN';

/**
 * Shared parse status of the CV an application was submitted with. Candidates and
 * recruiters read the same backend state (latest parse run of the resume version).
 */
export type ResumeAnalysisStatus =
  'NOT_STARTED' | 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';

export type ResumeAnalysisStage = 'READING' | 'ANALYZING' | 'SAVING';

/** AI analysis parts of a CV; they finish concurrently, in any order. */
export type ResumeAnalysisPart = 'STRUCTURE' | 'EXPERIENCE' | 'SKILLS' | 'PROFILE' | 'EXTRA';

export interface ResumeAnalysisProgress {
  stage: ResumeAnalysisStage;
  /** 0-100 */
  percent: number;
  /**
   * Parts the AI has finished, in the order they finished; the others are still
   * running (ANALYZING).
   */
  completedParts: ResumeAnalysisPart[];
  /** Items each finished part found (e.g. EXPERIENCE: 2 work experiences). */
  partCounts: Partial<Record<ResumeAnalysisPart, number>>;
}

export interface ResumeAnalysisState {
  status: ResumeAnalysisStatus;
  /** The viewer may request a new analysis (none yet, failed, or no extracted profile). */
  canRetry: boolean;
  /** The latest analysis produced a stored CV profile. */
  profileAvailable: boolean;
  /**
   * A newer analysis of the same CV with a stored profile exists than the one the
   * application's profile and score are based on; a recruiter may adopt it.
   */
  newerAnalysisAvailable: boolean;
  /** Live progress; only set while status is PROCESSING and the run recorded progress. */
  progress: ResumeAnalysisProgress | null;
}

export interface RecruiterApplicationListItem {
  id: string;
  jobId: string;
  jobVersionId: string;
  appliedAt: string;
  withdrawnAt: string | null;
  company: { id: string; name: string };
  viewedAt: string | null;
  stageEnteredAt: string;
  nextInterview: ApplicationNextInterview | null;
  currentStage: { id: string; code: string; name: string };
  candidate: {
    id: string;
    fullName: string;
    headline: string | null;
    city: string | null;
    region: string | null;
    countryCode: string | null;
    experienceMonthsDeclared: number | null;
  };
  jobVersion: { id: string; versionNo: number; title: string };
  resumeVersion: {
    id: string;
    versionNo: number;
    resume: { id: string; name: string };
  };
  resumeAnalysis: ResumeAnalysisState;
  ranking: {
    rankable: boolean;
    score: number | null;
    matchRunId: string | null;
    pipelineCode: string | null;
    pipelineVersion: string | null;
    completedAt: string | null;
    warnings: RecruiterRankingWarning[];
    evidenceSummary: {
      requiredSkills: {
        matched: number;
        partial: number;
        missing: number;
        unknown: number;
        total: number;
      };
    } | null;
  };
}

export interface RecruiterApplicationsResponse extends ApplicationPage<RecruiterApplicationListItem> {
  /** Available for a single selected job, even before selecting its version. */
  jobVersions: Array<{
    id: string;
    versionNo: number;
    versionStatus: string;
    title: string;
    publishedAt: string | null;
  }>;
  ranking: {
    /** Only enabled for one selected job and an explicitly selected version belonging to it. */
    enabled: boolean;
    jobVersionId: string | null;
    pipelineCode: string;
    sortDirection: 'asc' | 'desc';
  };
}

export interface InterviewCalendarItem {
  id: string;
  startsAt: string;
  endsAt: string;
  timezone: string;
  status: string;
  scheduleRevision: number;
  candidateConfirmedRevision: number | null;
  candidateConfirmedAt: string | null;
  cancelledAt: string | null;
  application: { id: string; jobTitle: string; candidateName?: string };
}
