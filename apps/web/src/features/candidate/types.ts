import type { ResumeAnalysisProgress, ResumeIntelligenceProductView } from '@hiresense/types';
import type { PublicJobListItem } from '@/features/public/types';

export interface CandidateProfile {
  id: string;
  userId: string;
  fullName: string;
  phone: string | null;
  headline: string | null;
  summary: string | null;
  city: string | null;
  region: string | null;
  countryCode: string | null;
  timezone: string;
  experienceMonthsDeclared: number | null;
  portfolioUrl: string | null;
  githubUrl: string | null;
  linkedinUrl: string | null;
}

export interface ResumeListItem {
  id: string;
  /** Effective display name: custom, else the suggestion, else the file name. */
  name: string;
  suggestedName: string | null;
  nameIsCustom: boolean;
  isDefault: boolean;
  currentVersionId: string | null;
  currentVersion: {
    id: string;
    versionNo: number;
    createdAt: string;
    file: { originalFilename: string; sizeBytes: string };
  } | null;
  createdAt: string;
  updatedAt: string;
}

export interface ResumeVersionItem {
  id: string;
  versionNo: number;
  createdAt: string;
  file: {
    originalFilename: string;
    mimeType: string;
    sizeBytes: string;
    sha256: string;
    status: string;
  };
}

export interface ResumeDetail {
  id: string;
  name: string;
  suggestedName: string | null;
  nameIsCustom: boolean;
  isDefault: boolean;
  currentVersionId: string | null;
  versions: ResumeVersionItem[];
  createdAt: string;
  updatedAt: string;
}

export interface ResumeParseRunItem {
  id: string;
  status: string;
  detectedLanguage: string | null;
  errorCode: string | null;
  errorMessage: string | null;
  pipeline: { code: string; semanticVersion: string };
  result: { intelligence: ResumeIntelligenceProductView | null } | null;
  progress: ResumeAnalysisProgress | null;
}

export interface SavedJobListItem extends PublicJobListItem {
  savedAt: string;
}
