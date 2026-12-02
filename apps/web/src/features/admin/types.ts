export interface AdminPagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface AdminOverview {
  users: Record<string, number>;
  companies: Record<string, number>;
  jobs: Record<string, number>;
  applications: number;
  activePipelines: number;
  failedAiRuns: {
    resumeParse: number;
    jobIntelligence: number;
    applicationMatch: number;
    recommendation?: number;
    total: number;
  };
}

export interface AdminUserStatusWarning {
  code: 'COMPANY_WITHOUT_OWNER';
  companyIds: string[];
}

export interface AdminUserStatusResult {
  id: string;
  email: string;
  status: string;
  roles: string[];
  sessionsRevoked: number;
  warnings: AdminUserStatusWarning[];
}

export interface AdminUserItem {
  id: string;
  email: string;
  status: string;
  roles: string[];
  emailVerifiedAt: string | null;
  lastLoginAt: string | null;
  createdAt: string;
  deletedAt: string | null;
}

export interface AdminRecruiterRequestItem {
  id: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  revision: number;
  company: {
    name: string;
    description: string;
    websiteUrl: string;
    headquartersAddress: string;
    companySizeMin: number;
    companySizeMax: number;
    industries: string[];
  } | null;
  requester: {
    id: string;
    email: string;
    status: string;
    emailVerifiedAt: string | null;
  };
  approvedCompany: { id: string; name: string; slug: string } | null;
  reviewedBy: { id: string; email: string } | null;
  reviewedAt: string | null;
  decisionReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCompanyItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  membershipCount: number;
  jobCount: number;
  hasOwner: boolean;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
}

export interface AdminCompanyDetail {
  id: string;
  name: string;
  slug: string;
  status: string;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  memberships: Array<{
    id: string;
    role: string;
    status: string;
    joinedAt: string | null;
    createdAt: string;
    user: {
      id: string;
      email: string;
      status: string;
      lastLoginAt: string | null;
    };
  }>;
}

export interface AdminJobItem {
  id: string;
  slug: string;
  status: string;
  company: { id: string; name: string; slug: string };
  currentPublishedVersion: {
    id: string;
    versionNo: number;
    title: string;
    publishedAt: string | null;
  } | null;
  applicationCount: number;
  firstPublishedAt: string | null;
  closedAt: string | null;
  createdAt: string;
}

export interface AdminApplicationItem {
  id: string;
  source: string;
  appliedAt: string;
  stageEnteredAt: string;
  idleDays: number;
  withdrawnAt: string | null;
  createdAt: string;
  candidateProfile: {
    id: string;
    fullName: string;
    user: { email: string };
  };
  currentStage: { id: string; code: string; name: string; isTerminal: boolean };
  job: { id: string; slug: string; company: { id: string; name: string } };
  jobVersion: { id: string; versionNo: number; title: string };
  currentMatchRun: {
    id: string;
    status: string;
    errorCode: string | null;
    pipelineVersion: { code: string; semanticVersion: string };
  } | null;
}

export interface AdminApplicationsResponse {
  items: AdminApplicationItem[];
  pagination: AdminPagination;
  summary: { all: number; applied: number; inProgress: number; stale: number };
  groups: {
    companies: Array<{ id: string; name: string; count: number }>;
    jobs: Array<{ id: string; title: string; companyId: string; count: number }>;
    stages: Array<{ code: string; count: number }>;
  };
}

export interface AdminAiRunItem {
  id: string;
  type: 'RESUME_PARSE' | 'JOB_INTELLIGENCE' | 'APPLICATION_MATCH';
  targetId: string;
  status: string;
  detectedLanguage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  startedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  pipelineVersion: { code: string; semanticVersion: string };
  recovery: {
    attempts: number;
    lastErrorCode: string | null;
    nextAttemptAt: string | null;
    gaveUpAt: string | null;
    gaveUpReason: 'MAX_ATTEMPTS' | 'STALE_EXHAUSTED' | null;
  } | null;
}

export interface AdminAuditEventItem {
  id: string;
  action: string;
  entityType: string | null;
  entityId: string | null;
  requestId: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
  actor: { id: string; email: string } | null;
}

export interface AdminPage<T> {
  items: T[];
  pagination: AdminPagination;
}
