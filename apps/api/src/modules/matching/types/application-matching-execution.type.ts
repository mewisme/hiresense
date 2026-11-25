import type { AiPipelineVersion } from '../../../generated/prisma/client';
import type { ResumeParseRunWithResult } from '../../resume-parsing/repositories/resume-parse-runs.repository';
import type { ApplicationMatchingSource } from '../repositories/matching.repository';
import type {
  PersistMatchScoreComponentInput,
  PersistMatchSkillResultInput,
} from '../repositories/application-match-runs.repository';
import type { JobSkillRequirementSnapshot } from '../services/job-skill-requirements.service';

export interface ApplicationMatchingSourceInputs {
  application: ApplicationMatchingSource;
  requirements: JobSkillRequirementSnapshot;
  parseRun: ResumeParseRunWithResult;
}

export interface ApplicationMatchingInputs extends ApplicationMatchingSourceInputs {
  pipeline: AiPipelineVersion;
}

export interface HybridApplicationMatchingInputs extends ApplicationMatchingInputs {
  baselinePipeline: AiPipelineVersion;
  semanticPipeline: AiPipelineVersion;
}

export interface CalculatedApplicationMatch {
  overallScore: number | null;
  components: PersistMatchScoreComponentInput[];
  skillResults: PersistMatchSkillResultInput[];
}
