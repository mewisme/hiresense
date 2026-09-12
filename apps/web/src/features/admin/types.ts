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
    total: number;
  };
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

export interface AdminCompanyItem {
  id: string;
  name: string;
  slug: string;
  status: string;
  membershipCount: number;
  jobCount: number;
  createdAt: string;
  updatedAt: string;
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
}

export interface AdminPage<T> {
  items: T[];
  pagination: AdminPagination;
}
