import { Transform } from 'class-transformer';
import {
  ArrayUnique,
  IsArray,
  IsIn,
  IsBoolean,
  IsISO8601,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { IsPublicId } from '../../common/validation/is-public-id.validator';
import { ApplicationListQueryDto } from '../applications/dto/application-list-query.dto';
import { JOB_STATUSES } from '../jobs/types/job-status.type';

const USER_STATUSES = [
  'ACTIVE',
  'DISABLED',
  'PENDING_VERIFICATION',
  'DELETED',
] as const;
const COMPANY_STATUSES = ['ACTIVE', 'SUSPENDED', 'ARCHIVED'] as const;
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

export class AdminRecruitersQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;
}

const COMPANY_SORT_FIELDS = [
  'createdAt',
  'name',
  'jobCount',
  'membershipCount',
] as const;

export class AdminCompaniesQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(COMPANY_STATUSES)
  status?: (typeof COMPANY_STATUSES)[number];

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(100)
  q?: string;

  @IsOptional()
  @IsIn(['ASSIGNED', 'UNASSIGNED'])
  ownership?: 'ASSIGNED' | 'UNASSIGNED';

  @IsOptional()
  @IsIn(['WITH_JOBS', 'WITHOUT_JOBS'])
  jobs?: 'WITH_JOBS' | 'WITHOUT_JOBS';

  @IsOptional()
  @IsIn(COMPANY_SORT_FIELDS)
  sortBy?: (typeof COMPANY_SORT_FIELDS)[number];

  @IsOptional()
  @IsIn(['asc', 'desc'])
  sortOrder?: 'asc' | 'desc';
}

export class AdminJobsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(JOB_STATUSES)
  status?: (typeof JOB_STATUSES)[number];

  @IsOptional()
  @IsPublicId()
  companyId?: string;
}

export class AdminApplicationsQueryDto extends ApplicationListQueryDto {
  @IsIn(['APPLIED_AT'])
  override sortBy = 'APPLIED_AT' as const;

  @Transform(({ value }) => (value === undefined ? 7 : Number(value)))
  @IsInt()
  @Min(1)
  @Max(90)
  idleDays = 7;

  @Transform(({ value }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  staleOnly = false;
}

export class AdminAiRunsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(AI_RUN_STATUSES)
  status?: (typeof AI_RUN_STATUSES)[number];

  @IsOptional()
  @IsIn(AI_RUN_TYPES)
  type?: (typeof AI_RUN_TYPES)[number];
}

export class AdminAuditEventsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(64)
  action?: string;

  @IsOptional()
  @IsPublicId()
  actorId?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @MaxLength(64)
  entityType?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}.*/)
  from?: string;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim() || undefined : value,
  )
  @IsString()
  @Matches(/^\d{4}-\d{2}-\d{2}.*/)
  to?: string;
}

export class AdminRecruiterRequestsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsPublicId()
  requestId?: string;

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

  @IsInt()
  @Min(1)
  expectedRevision!: number;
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

export type PreviousOwnerAction = 'KEEP_AS_RECRUITER' | 'REMOVE_COMPANY_ACCESS';

export class AdminCompanyOwnerDto {
  @IsPublicId()
  newOwnerUserId!: string;

  @IsArray()
  @ArrayUnique()
  @IsPublicId({ each: true })
  expectedOwnerUserIds!: string[];

  @ValidateIf((_object, value) => value !== undefined)
  @IsIn(['KEEP_AS_RECRUITER', 'REMOVE_COMPANY_ACCESS'])
  previousOwnerAction?: PreviousOwnerAction;

  @IsIn(['ASSIGN_OWNER', 'TRANSFER_OWNER'])
  confirmation!: 'ASSIGN_OWNER' | 'TRANSFER_OWNER';

  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}

export class AdminJobStatusDto {
  @IsIn(['SUSPEND', 'CLOSE', 'REINSTATE'])
  action!: 'SUSPEND' | 'CLOSE' | 'REINSTATE';

  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MaxLength(500)
  reason?: string;
}

export class AdminNotificationOperationsQueryDto extends AdminPaginationQueryDto {
  @IsOptional()
  @IsIn(['PROCESSING', 'DELIVERY'])
  kind?: 'PROCESSING' | 'DELIVERY';

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsPublicId()
  companyId?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  appliedFrom?: string;

  @IsOptional()
  @IsISO8601({ strict: true })
  appliedBefore?: string;
}

export const ADMIN_AI_RUN_TYPE = {
  RESUME_PARSE: 'RESUME_PARSE',
  JOB_INTELLIGENCE: 'JOB_INTELLIGENCE',
  APPLICATION_MATCH: 'APPLICATION_MATCH',
} as const;

export class AdminAiRunRetryDto {
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason!: string;
}
