import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import type { Job, JobVersion } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { joinLines, splitLines } from '../../common/utils/lines';
import {
  assertApplicationDeadlineOpen,
  isApplicationDeadlineOpen,
} from './utils/application-deadline';
import type { CreateJobLocationDto } from './dto/create-job-location.dto';
import { CreateJobDto } from './dto/create-job.dto';
import type { CreateJobSkillDto } from './dto/create-job-skill.dto';
import { UpdateJobDto } from './dto/update-job.dto';
import { CompanyAccessService } from '../companies/company-access.service';
import { LocationsService } from '../locations/locations.service';
import type { CompanyActor } from '../companies/company-access.service';
import { JobVersionLocationsRepository } from './repositories/job-version-locations.repository';
import { JobVersionSkillsRepository } from './repositories/job-version-skills.repository';
import { JobVersionsRepository } from './repositories/job-versions.repository';
import { JobsRepository } from './repositories/jobs.repository';
import { normalizeSoftSkills } from './utils/soft-skills.util';
import { createJobSlug } from './utils/job-slug.util';

const JOB_MANAGE_MEMBERSHIP_ROLES = ['OWNER', 'ADMIN', 'RECRUITER'] as const;
const JOB_VIEW_MEMBERSHIP_ROLES = [
  'OWNER',
  'ADMIN',
  'RECRUITER',
  'REVIEWER',
] as const;

type EditableJobVersion = {
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  requirements: string | null;
  benefits: string | null;
  softSkills: string[];
  employmentType: string | null;
  workplaceType: string | null;
  experienceMinMonths: number | null;
  experienceMaxMonths: number | null;
  educationMinDegree: string | null;
  salaryMin: Prisma.Decimal | null;
  salaryMax: Prisma.Decimal | null;
  salaryCurrency: string | null;
  applicationDeadline: Date | null;
};

@Injectable()
export class JobsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jobsRepository: JobsRepository,
    private readonly jobVersionsRepository: JobVersionsRepository,
    private readonly jobVersionLocationsRepository: JobVersionLocationsRepository,
    private readonly jobVersionSkillsRepository: JobVersionSkillsRepository,
    private readonly companyAccessService: CompanyAccessService,
    private readonly locationsService: LocationsService,
  ) {}

  async create(companyId: string, actor: CompanyActor, dto: CreateJobDto) {
    this.validateRanges(dto);

    const skills = dto.skills ?? [];
    const locations = dto.locations ?? [];
    this.validateDuplicateSkills(skills.map((skill) => skill.skillId));
    this.validateDuplicateLocations(locations);

    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );
      const skillIds = await this.resolveSkillIds(skills, tx);

      const job = await this.jobsRepository.create(
        {
          companyId: access.company.id,
          createdByUserId: actor.id,
          slug: createJobSlug(dto.title),
          status: 'DRAFT',
        },
        tx,
      );

      const version = await this.jobVersionsRepository.create(
        {
          jobId: job.id,
          versionNo: 1,
          title: dto.title,
          summary: dto.summary ?? null,
          description: dto.description,
          responsibilities: dto.responsibilities ?? null,
          requirements: splitLines(dto.requirements),
          benefits: splitLines(dto.benefits),
          softSkills: normalizeSoftSkills(dto.softSkills),
          employmentType: dto.employmentType ?? null,
          workplaceType: dto.workplaceType ?? null,
          experienceMinMonths: dto.experienceMinMonths ?? null,
          experienceMaxMonths: dto.experienceMaxMonths ?? null,
          educationMinDegree: dto.educationMinDegree ?? null,
          salaryMin: dto.salaryMin ? new Prisma.Decimal(dto.salaryMin) : null,
          salaryMax: dto.salaryMax ? new Prisma.Decimal(dto.salaryMax) : null,
          salaryCurrency: dto.salaryCurrency ?? null,
          applicationDeadline: this.toApplicationDeadline(
            dto.applicationDeadline,
          ),
          createdByUserId: actor.id,
        },
        tx,
      );

      await this.jobVersionSkillsRepository.createMany(
        skills.map((skill) => ({
          jobVersionId: version.id,
          skillId: skillIds.get(skill.skillId)!,
          importance: skill.importance ?? 3,
          isRequired: skill.isRequired ?? true,
          weight: new Prisma.Decimal(skill.weight ?? '1'),
          minExperienceMonths: skill.minExperienceMonths ?? null,
        })),
        tx,
      );

      await this.jobVersionLocationsRepository.createMany(
        await this.toLocationInputs(version.id, locations, tx),
        tx,
      );

      const [versionSkills, versionLocations] = await Promise.all([
        this.jobVersionSkillsRepository.findByJobVersionId(version.id, tx),
        this.jobVersionLocationsRepository.findByJobVersionId(version.id, tx),
      ]);

      return {
        job,
        version,
        skills: versionSkills,
        locations: versionLocations,
      };
    });
  }

  async update(
    companyId: string,
    jobId: string,
    actor: CompanyActor,
    dto: UpdateJobDto,
  ) {
    this.validateUpdatePayload(dto);

    if (dto.skills !== undefined) {
      this.validateDuplicateSkills(dto.skills.map((skill) => skill.skillId));
    }
    if (dto.locations !== undefined)
      this.validateDuplicateLocations(dto.locations);

    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      if (dto.skills !== undefined) {
        await this.resolveSkillIds(dto.skills, tx);
      }

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      if (job.status === 'ARCHIVED') {
        throw new BadRequestException('Archived job cannot be edited');
      }

      const latest = await this.jobVersionsRepository.findLatestByJobId(
        job.id,
        tx,
      );
      if (!latest) throw new NotFoundException('Job version not found');

      if (latest.versionStatus === 'DRAFT') {
        const merged = this.mergeVersion(latest, dto);
        this.validateMergedRanges(merged);

        const updated = await this.jobVersionsRepository.updateDraft(
          latest.id,
          this.toDraftUpdateInput(merged),
          tx,
        );
        if (updated.count !== 1)
          throw new BadRequestException('Job draft could not be updated');

        if (dto.skills !== undefined)
          await this.replaceSkills(latest.id, dto.skills, tx);
        if (dto.locations !== undefined)
          await this.replaceLocations(latest.id, dto.locations, tx);

        const version = await this.jobVersionsRepository.findByIdWithSkills(
          latest.id,
          tx,
        );
        if (!version) throw new NotFoundException('Job version not found');

        return { job, version, createdNewVersion: false };
      }

      if (latest.versionStatus !== 'PUBLISHED') {
        throw new BadRequestException(
          `Unsupported job version status: ${latest.versionStatus}`,
        );
      }

      const merged = this.mergeVersion(latest, dto);
      this.validateMergedRanges(merged);

      const versionNo = await this.jobVersionsRepository.getNextVersionNo(
        job.id,
        tx,
      );

      const version = await this.jobVersionsRepository.create(
        {
          jobId: job.id,
          versionNo,
          title: merged.title,
          summary: merged.summary,
          description: merged.description,
          responsibilities: merged.responsibilities,
          requirements: splitLines(merged.requirements),
          benefits: splitLines(merged.benefits),
          softSkills: merged.softSkills,
          employmentType: merged.employmentType,
          workplaceType: merged.workplaceType,
          experienceMinMonths: merged.experienceMinMonths,
          experienceMaxMonths: merged.experienceMaxMonths,
          educationMinDegree: merged.educationMinDegree,
          salaryMin: merged.salaryMin,
          salaryMax: merged.salaryMax,
          salaryCurrency: merged.salaryCurrency,
          applicationDeadline: merged.applicationDeadline,
          seniorityLevel: latest.seniorityLevel,
          seniorityLabel: latest.seniorityLabel,
          openings: latest.openings,
          genderRequirement: latest.genderRequirement,
          ageMin: latest.ageMin,
          ageMax: latest.ageMax,
          requirementTags: latest.requirementTags,
          salaryNegotiable: latest.salaryNegotiable,
          salaryPeriod: latest.salaryPeriod,
          salaryBasis: latest.salaryBasis,
          workingTime: latest.workingTime,
          howToApply: latest.howToApply,
          managementExperienceMonths: latest.managementExperienceMonths,
          createdByUserId: actor.id,
        },
        tx,
      );

      await this.jobVersionsRepository.cloneTaxonomy(latest.id, version.id, tx);

      if (dto.skills !== undefined) {
        await this.replaceSkills(version.id, dto.skills, tx);
      } else {
        const previousSkills =
          await this.jobVersionSkillsRepository.findByJobVersionId(
            latest.id,
            tx,
          );

        await this.jobVersionSkillsRepository.createMany(
          previousSkills.map((item) => ({
            jobVersionId: version.id,
            skillId: item.skillId,
            importance: item.importance,
            isRequired: item.isRequired,
            weight: item.weight,
            minExperienceMonths: item.minExperienceMonths,
          })),
          tx,
        );
      }

      if (dto.locations !== undefined) {
        await this.replaceLocations(version.id, dto.locations, tx);
      } else {
        const previousLocations =
          await this.jobVersionLocationsRepository.findByJobVersionId(
            latest.id,
            tx,
          );
        await this.jobVersionLocationsRepository.createMany(
          previousLocations.map((item) => ({
            jobVersionId: version.id,
            displayName: item.displayName,
            city: item.city,
            region: item.region,
            countryCode: item.countryCode,
            streetAddress: item.streetAddress,
            ward: item.ward,
            postalCode: item.postalCode,
            addressText: item.addressText,
            provinceId: item.provinceId,
            wardId: item.wardId,
            ordinal: item.ordinal,
          })),
          tx,
        );
      }

      const created = await this.jobVersionsRepository.findByIdWithSkills(
        version.id,
        tx,
      );
      if (!created) throw new NotFoundException('Job version not found');

      return { job, version: created, createdNewVersion: true };
    });
  }

  async pause(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');
      if (job.status !== 'PUBLISHED')
        throw new BadRequestException('Only a published job can be paused');

      const updated = await this.jobsRepository.pausePublished(job.id, tx);
      if (updated.count !== 1)
        throw new BadRequestException('Job could not be paused');

      const result = await this.jobsRepository.findActiveOwnedById(
        job.id,
        access.company.id,
        tx,
      );
      if (!result) throw new NotFoundException('Job not found');
      return this.withCurrentPublishedVersionPublicId(result, tx);
    });
  }

  async close(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      if (job.status !== 'PUBLISHED' && job.status !== 'PAUSED') {
        throw new BadRequestException(
          'Only a published or paused job can be closed',
        );
      }

      const closedAt = new Date();
      const updated = await this.jobsRepository.closePublishedOrPaused(
        job.id,
        closedAt,
        tx,
      );
      if (updated.count !== 1)
        throw new BadRequestException('Job could not be closed');

      const result = await this.jobsRepository.findActiveOwnedById(
        job.id,
        access.company.id,
        tx,
      );
      if (!result) throw new NotFoundException('Job not found');
      return this.withCurrentPublishedVersionPublicId(result, tx);
    });
  }

  async reopen(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      if (job.status !== 'PAUSED' && job.status !== 'CLOSED') {
        throw new BadRequestException(
          'Only a paused or closed job can be reopened',
        );
      }

      if (!job.currentPublishedVersionId) {
        throw new BadRequestException('Job has no published version to reopen');
      }

      const [pinned] = await this.jobVersionsRepository.findByIds(
        [job.currentPublishedVersionId],
        tx,
      );
      if (!pinned) throw new NotFoundException('Job version not found');
      assertApplicationDeadlineOpen(pinned.applicationDeadline);

      const updated = await this.jobsRepository.reopenPausedOrClosed(
        job.id,
        tx,
      );
      if (updated.count !== 1)
        throw new BadRequestException('Job could not be reopened');

      const result = await this.jobsRepository.findActiveOwnedById(
        job.id,
        access.company.id,
        tx,
      );
      if (!result) throw new NotFoundException('Job not found');
      return this.withCurrentPublishedVersionPublicId(result, tx);
    });
  }

  async publish(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');
      if (job.status === 'SUSPENDED')
        throw new BadRequestException('Suspended job cannot be published');
      if (job.status === 'ARCHIVED')
        throw new BadRequestException('Archived job cannot be published');
      if (job.status === 'CLOSED')
        throw new BadRequestException(
          'Closed job must be reopened before publishing',
        );

      const draft = await this.jobVersionsRepository.findLatestDraftByJobId(
        job.id,
        tx,
      );
      if (!draft)
        throw new BadRequestException('Job has no draft version to publish');

      const latest = await this.jobVersionsRepository.findLatestByJobId(
        job.id,
        tx,
      );
      if (!latest || latest.id !== draft.id)
        throw new BadRequestException(
          'Only the latest job version can be published',
        );

      this.validatePublishableVersion(draft);

      const publishedAt = new Date();
      const published = await this.jobVersionsRepository.publishDraft(
        draft.id,
        publishedAt,
        tx,
      );
      if (published.count !== 1)
        throw new BadRequestException('Job version is no longer publishable');

      const updatedJob = await this.jobsRepository.publish(
        job.id,
        draft.id,
        publishedAt,
        job.firstPublishedAt ?? publishedAt,
        tx,
      );

      const version = await this.jobVersionsRepository.findByIdWithSkills(
        draft.id,
        tx,
      );
      if (!version)
        throw new NotFoundException('Published job version not found');

      return { job: updatedJob, version };
    });
  }

  async listManaged(
    companyId: string,
    actor: CompanyActor,
    query?: { q?: string },
  ) {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      JOB_VIEW_MEMBERSHIP_ROLES,
    );

    const jobs = await this.jobsRepository.findByCompanyId(access.company.id);
    if (jobs.length === 0) return [];

    const jobIds = jobs.map((job) => job.id);
    const publishedVersionIds = jobs.flatMap((job) =>
      job.currentPublishedVersionId ? [job.currentPublishedVersionId] : [],
    );

    const [drafts, publishedVersions] = await Promise.all([
      this.jobVersionsRepository.findDraftsByJobIds(jobIds),
      this.jobVersionsRepository.findByIds(publishedVersionIds),
    ]);

    const latestDraftByJobId = new Map<bigint, (typeof drafts)[number]>();

    for (const draft of drafts) {
      if (!latestDraftByJobId.has(draft.jobId))
        latestDraftByJobId.set(draft.jobId, draft);
    }

    const publishedById = new Map(
      publishedVersions.map((version) => [version.id, version] as const),
    );

    const mapped = jobs.map((job) => ({
      job,
      currentDraftVersion: latestDraftByJobId.get(job.id) ?? null,
      currentPublishedVersion: job.currentPublishedVersionId
        ? (publishedById.get(job.currentPublishedVersionId) ?? null)
        : null,
    }));
    if (!query?.q) return mapped;
    const needle = query.q.toLowerCase();
    return mapped.filter(
      (item) =>
        item.job.slug.toLowerCase().includes(needle) ||
        (item.currentPublishedVersion?.title ?? '')
          .toLowerCase()
          .includes(needle) ||
        (item.currentDraftVersion?.title ?? '').toLowerCase().includes(needle),
    );
  }

  async getManagedDetail(
    companyId: string,
    jobId: string,
    actor: CompanyActor,
  ) {
    const access = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      JOB_VIEW_MEMBERSHIP_ROLES,
    );

    const job = await this.jobsRepository.findActiveOwnedByPublicId(
      jobId,
      access.company.id,
    );
    if (!job) throw new NotFoundException('Job not found');

    const [versions, currentDraftVersion, currentPublishedVersion] =
      await Promise.all([
        this.jobVersionsRepository.findByJobId(job.id),
        this.jobVersionsRepository.findLatestDraftByJobIdWithSkills(job.id),
        job.currentPublishedVersionId
          ? this.jobVersionsRepository.findByJobAndIdWithSkills(
              job.id,
              job.currentPublishedVersionId,
            )
          : Promise.resolve(null),
      ]);

    return { job, versions, currentDraftVersion, currentPublishedVersion };
  }

  async archive(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      if (job.status !== 'DRAFT' && job.status !== 'CLOSED') {
        throw new BadRequestException(
          'Only a draft or closed job can be archived',
        );
      }

      const updated = await this.jobsRepository.archiveDraftOrClosed(
        job.id,
        tx,
      );
      if (updated.count !== 1)
        throw new BadRequestException('Job could not be archived');

      const result = await this.jobsRepository.findActiveOwnedById(
        job.id,
        access.company.id,
        tx,
      );
      if (!result) throw new NotFoundException('Job not found');

      return this.withCurrentPublishedVersionPublicId(result, tx);
    });
  }

  async delete(companyId: string, jobId: string, actor: CompanyActor) {
    return this.prisma.$transaction(async (tx) => {
      const access = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        JOB_MANAGE_MEMBERSHIP_ROLES,
        tx,
      );

      const locked = await this.jobsRepository.lockActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!locked) throw new NotFoundException('Job not found');

      const job = await this.jobsRepository.findActiveOwnedByPublicId(
        jobId,
        access.company.id,
        tx,
      );
      if (!job) throw new NotFoundException('Job not found');

      if (!['DRAFT', 'CLOSED', 'ARCHIVED'].includes(job.status)) {
        throw new BadRequestException(
          'Published or paused job must be closed before deletion',
        );
      }

      const deletedAt = new Date();
      const deleted = await this.jobsRepository.softDeleteDraftClosedOrArchived(
        job.id,
        deletedAt,
        tx,
      );
      if (deleted.count !== 1)
        throw new BadRequestException('Job could not be deleted');

      return {
        id: job.publicId,
        status: 'ARCHIVED',
        deletedAt,
      };
    });
  }

  private async withCurrentPublishedVersionPublicId(
    job: Job,
    tx: Prisma.TransactionClient,
  ) {
    const currentPublishedVersion = job.currentPublishedVersionId
      ? await this.jobVersionsRepository.findById(
          job.currentPublishedVersionId,
          tx,
        )
      : null;
    return {
      ...job,
      currentPublishedVersionPublicId:
        currentPublishedVersion?.publicId ?? null,
    };
  }

  private validateDuplicateSkills(skillIds: string[]): void {
    if (new Set(skillIds).size !== skillIds.length)
      throw new BadRequestException('Duplicate skills are not allowed');
  }

  private validateDuplicateLocations(locations: CreateJobLocationDto[]): void {
    const keys = locations.map((location) => {
      if (location.locationId) return `id:${location.locationId}`;
      if (!location.displayName)
        throw new BadRequestException(
          'Each job location needs a locationId or a displayName',
        );
      return location.displayName
        .normalize('NFKC')
        .trim()
        .toLocaleLowerCase('en-US');
    });
    if (new Set(keys).size !== keys.length)
      throw new BadRequestException('Duplicate job locations are not allowed');
  }

  private validateRanges(dto: CreateJobDto): void {
    const experienceMin = dto.experienceMinMonths;
    const experienceMax = dto.experienceMaxMonths;

    if (
      experienceMin != null &&
      experienceMax != null &&
      experienceMax < experienceMin
    ) {
      throw new BadRequestException(
        'experienceMaxMonths must be greater than or equal to experienceMinMonths',
      );
    }

    if (dto.salaryMin != null && dto.salaryMax != null) {
      const salaryMin = new Prisma.Decimal(dto.salaryMin);
      const salaryMax = new Prisma.Decimal(dto.salaryMax);
      if (salaryMax.lessThan(salaryMin))
        throw new BadRequestException(
          'salaryMax must be greater than or equal to salaryMin',
        );
    }

    if (
      (dto.salaryMin != null || dto.salaryMax != null) &&
      !dto.salaryCurrency
    ) {
      throw new BadRequestException(
        'salaryCurrency is required when salary range is provided',
      );
    }
  }

  private async replaceSkills(
    jobVersionId: bigint,
    skills: CreateJobSkillDto[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.jobVersionSkillsRepository.deleteByJobVersionId(
      jobVersionId,
      tx,
    );

    const skillIds = await this.resolveSkillIds(skills, tx);
    await this.jobVersionSkillsRepository.createMany(
      skills.map((skill) => ({
        jobVersionId,
        skillId: skillIds.get(skill.skillId)!,
        importance: skill.importance ?? 3,
        isRequired: skill.isRequired ?? true,
        weight: new Prisma.Decimal(skill.weight ?? '1'),
        minExperienceMonths: skill.minExperienceMonths ?? null,
      })),
      tx,
    );
  }

  private async replaceLocations(
    jobVersionId: bigint,
    locations: CreateJobLocationDto[],
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    await this.jobVersionLocationsRepository.deleteByJobVersionId(
      jobVersionId,
      tx,
    );
    await this.jobVersionLocationsRepository.createMany(
      await this.toLocationInputs(jobVersionId, locations, tx),
      tx,
    );
  }

  private async toLocationInputs(
    jobVersionId: bigint,
    locations: CreateJobLocationDto[],
    tx: Prisma.TransactionClient,
  ) {
    const resolved = await this.locationsService.resolveForJobLocations(
      locations.flatMap((item) => (item.locationId ? [item.locationId] : [])),
      tx,
    );
    return locations.map((location, ordinal) => {
      const match = location.locationId
        ? resolved.get(location.locationId)
        : undefined;
      return {
        jobVersionId,
        displayName: location.displayName ?? match!.displayName,
        city: location.city ?? null,
        region: match ? match.region : (location.region ?? null),
        ward: match ? match.ward : null,
        countryCode: match ? match.countryCode : (location.countryCode ?? null),
        provinceId: match?.provinceId ?? null,
        wardId: match?.wardId ?? null,
        addressText: location.addressText ?? null,
        ordinal,
      };
    });
  }

  private mergeVersion(
    current: JobVersion,
    dto: UpdateJobDto,
  ): EditableJobVersion {
    return {
      title: dto.title ?? current.title,
      summary: dto.summary !== undefined ? dto.summary : current.summary,
      description: dto.description ?? current.description,
      responsibilities:
        dto.responsibilities !== undefined
          ? dto.responsibilities
          : current.responsibilities,
      requirements:
        dto.requirements !== undefined
          ? dto.requirements
          : joinLines(current.requirements),
      benefits:
        dto.benefits !== undefined ? dto.benefits : joinLines(current.benefits),
      softSkills:
        dto.softSkills !== undefined
          ? normalizeSoftSkills(dto.softSkills)
          : current.softSkills,
      employmentType:
        dto.employmentType !== undefined
          ? dto.employmentType
          : current.employmentType,
      workplaceType:
        dto.workplaceType !== undefined
          ? dto.workplaceType
          : current.workplaceType,
      experienceMinMonths:
        dto.experienceMinMonths !== undefined
          ? dto.experienceMinMonths
          : current.experienceMinMonths,
      experienceMaxMonths:
        dto.experienceMaxMonths !== undefined
          ? dto.experienceMaxMonths
          : current.experienceMaxMonths,
      educationMinDegree:
        dto.educationMinDegree !== undefined
          ? dto.educationMinDegree
          : current.educationMinDegree,
      salaryMin:
        dto.salaryMin !== undefined
          ? dto.salaryMin === null
            ? null
            : new Prisma.Decimal(dto.salaryMin)
          : current.salaryMin,
      salaryMax:
        dto.salaryMax !== undefined
          ? dto.salaryMax === null
            ? null
            : new Prisma.Decimal(dto.salaryMax)
          : current.salaryMax,
      salaryCurrency:
        dto.salaryCurrency !== undefined
          ? dto.salaryCurrency
          : current.salaryCurrency,
      applicationDeadline:
        dto.applicationDeadline !== undefined
          ? this.toApplicationDeadline(dto.applicationDeadline)
          : current.applicationDeadline,
    };
  }

  private async resolveSkillIds(
    skills: CreateJobSkillDto[],
    tx?: Prisma.TransactionClient,
  ): Promise<Map<string, bigint>> {
    if (skills.length === 0) return new Map();

    const ids = skills.map((skill) => skill.skillId);
    const active = await this.jobVersionSkillsRepository.findActiveByPublicIds(
      ids,
      tx,
    );

    if (active.length !== ids.length) {
      throw new BadRequestException(
        'One or more job skills do not exist or are inactive',
      );
    }

    if (active.some((skill) => skill.isSoft))
      throw new BadRequestException(
        'Soft skills are not job skill requirements; send them in softSkills',
      );

    const resolved = new Map(active.map((skill) => [skill.publicId, skill.id]));
    // Two submitted IDs can be spellings of one canonical skill.
    this.validateDuplicateSkills([...resolved.values()].map(String));
    return resolved;
  }

  private validateMergedRanges(version: EditableJobVersion): void {
    if (
      version.experienceMinMonths != null &&
      version.experienceMaxMonths != null &&
      version.experienceMaxMonths < version.experienceMinMonths
    ) {
      throw new BadRequestException(
        'experienceMaxMonths must be greater than or equal to experienceMinMonths',
      );
    }

    if (
      version.salaryMin != null &&
      version.salaryMax != null &&
      version.salaryMax.lessThan(version.salaryMin)
    ) {
      throw new BadRequestException(
        'salaryMax must be greater than or equal to salaryMin',
      );
    }

    if (
      (version.salaryMin != null || version.salaryMax != null) &&
      !version.salaryCurrency
    ) {
      throw new BadRequestException(
        'salaryCurrency is required when salary range is provided',
      );
    }
  }

  private toDraftUpdateInput(version: EditableJobVersion) {
    return {
      title: version.title,
      summary: version.summary,
      description: version.description,
      responsibilities: version.responsibilities,
      requirements: splitLines(version.requirements),
      benefits: splitLines(version.benefits),
      softSkills: version.softSkills,
      employmentType: version.employmentType,
      workplaceType: version.workplaceType,
      experienceMinMonths: version.experienceMinMonths,
      experienceMaxMonths: version.experienceMaxMonths,
      educationMinDegree: version.educationMinDegree,
      salaryMin: version.salaryMin,
      salaryMax: version.salaryMax,
      salaryCurrency: version.salaryCurrency,
      applicationDeadline: version.applicationDeadline,
    };
  }

  private validatePublishableVersion(version: {
    title: string;
    description: string;
    experienceMinMonths: number | null;
    experienceMaxMonths: number | null;
    educationMinDegree: string | null;
    salaryMin: Prisma.Decimal | null;
    salaryMax: Prisma.Decimal | null;
    salaryCurrency: string | null;
    applicationDeadline: Date | null;
  }): void {
    if (!version.title.trim())
      throw new BadRequestException('Job title is required before publishing');
    if (!version.description.trim())
      throw new BadRequestException(
        'Job description is required before publishing',
      );
    if (!isApplicationDeadlineOpen(version.applicationDeadline))
      throw new BadRequestException(
        'applicationDeadline must be in the future before publishing',
      );
    this.validateMergedRanges({
      title: version.title,
      summary: null,
      description: version.description,
      responsibilities: null,
      requirements: null,
      benefits: null,
      softSkills: [],
      employmentType: null,
      workplaceType: null,
      experienceMinMonths: version.experienceMinMonths,
      experienceMaxMonths: version.experienceMaxMonths,
      educationMinDegree: version.educationMinDegree,
      salaryMin: version.salaryMin,
      salaryMax: version.salaryMax,
      salaryCurrency: version.salaryCurrency,
      applicationDeadline: version.applicationDeadline,
    });
  }

  private toApplicationDeadline(value: string | null | undefined): Date | null {
    if (!value) return null;
    const deadline = new Date(value);
    if (Number.isNaN(deadline.getTime()))
      throw new BadRequestException(
        'applicationDeadline must be a valid ISO date-time',
      );
    return deadline;
  }

  private validateUpdatePayload(dto: UpdateJobDto): void {
    if (Object.keys(dto).length === 0)
      throw new BadRequestException('At least one job field must be provided');
  }
}
