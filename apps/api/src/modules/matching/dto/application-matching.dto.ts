export interface ApplicationMatchRunStatusDto {
  runId: string;
  pipeline: string;
  status: 'PENDING' | 'PROCESSING' | 'SUCCEEDED' | 'FAILED';
  createdAt: string;
  updatedAt: string;
}

export type ApplicationMatchingType = 'baseline' | 'semantic' | 'hybrid';
