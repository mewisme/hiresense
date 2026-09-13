import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { IsPublicId } from '../../common/validation/is-public-id.validator';

const USER_STATUSES = [
  'ACTIVE',
  'DISABLED',
  'PENDING_VERIFICATION',
  'DELETED',
] as const;
const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
const JOB_STATUSES = [
  'DRAFT',
  'PUBLISHED',
  'PAUSED',
  'CLOSED',
  'ARCHIVED',
] as const;
const AI_RUN_STATUSES = [
  'PENDING',
  'PROCESSING',
  'SUCCEEDED',
  'FAILED',
] as const;
const AI_RUN_TYPES = [
  'RESUME_PARSE',
  'JOB_INTELLIGENCE',
  'APPLICATION_MATCH',
] as const;
const ROLE_REQUEST_STATUSES = ['PENDING', 'APPROVED', 'REJECTED'] as const;

class AdminPaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 1 : Number(value)))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? 20 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  limit = 20;
}

export class AdminUsersQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(USER_STATUSES)
  status?: (typeof USER_STATUSES)[number];
}

export class AdminCompaniesQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(COMPANY_STATUSES)
  status?: (typeof COMPANY_STATUSES)[number];
}

export class AdminJobsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(JOB_STATUSES)
  status?: (typeof JOB_STATUSES)[number];

  @IsOptional()
  @IsPublicId()
  companyId?: string;
}

export class AdminApplicationsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsPublicId()
  companyId?: string;

  @IsOptional()
  @IsPublicId()
  jobId?: string;

  @IsOptional()
  @IsPublicId()
  stageId?: string;
}

export class AdminAiRunsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(AI_RUN_STATUSES)
  status?: (typeof AI_RUN_STATUSES)[number];

  @IsOptional()
  @IsIn(AI_RUN_TYPES)
  type?: (typeof AI_RUN_TYPES)[number];
}

export class AdminAuditEventsQueryDto extends AdminPaginationQueryDto {}

export class AdminRecruiterRequestsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(ROLE_REQUEST_STATUSES)
  status?: (typeof ROLE_REQUEST_STATUSES)[number];
}

export class AdminRecruiterRequestDecisionDto {
  @IsIn(['APPROVED', 'REJECTED'])
  decision!: 'APPROVED' | 'REJECTED';

  @IsIn(['APPROVE', 'REJECT'])
  confirmation!: 'APPROVE' | 'REJECT';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class AdminUserStatusDto {
  @IsIn(['ACTIVE', 'DISABLED'])
  status!: 'ACTIVE' | 'DISABLED';

  @IsIn(['ENABLE', 'DISABLE'])
  confirmation!: 'ENABLE' | 'DISABLE';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class AdminCompanyStatusDto {
  @IsIn(['ACTIVE', 'SUSPENDED'])
  status!: 'ACTIVE' | 'SUSPENDED';

  @IsIn(['REACTIVATE', 'SUSPEND'])
  confirmation!: 'REACTIVATE' | 'SUSPEND';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
