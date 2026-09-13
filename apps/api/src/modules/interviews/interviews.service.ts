import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CompanyAccessService } from '../companies/company-access.service';
import type { CompanyMembershipRole } from '../companies/types/company-membership.type';
import {
  toCandidateApplicationActivity,
  toRecruiterApplicationActivity,
} from './application-activity.mapper';
import { CancelInterviewDto } from './dto/cancel-interview.dto';
import { CreateInterviewDto } from './dto/create-interview.dto';
import { RescheduleInterviewDto } from './dto/reschedule-interview.dto';
import { InterviewsRepository } from './interviews.repository';

const INTERVIEW_VIEW_ROLES: readonly CompanyMembershipRole[] = [
  'OWNER',
  'ADMIN',
  'RECRUITER',
  'REVIEWER',
];
const INTERVIEW_MANAGE_ROLES: readonly CompanyMembershipRole[] = [
  'OWNER',
  'ADMIN',
  'RECRUITER',
];

@Injectable()
export class InterviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccessService: CompanyAccessService,
    private readonly interviewsRepository: InterviewsRepository,
  ) {}

  async listForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const membership = await this.companyAccessService.requireActiveMembership(
      userId,
      companyId,
      INTERVIEW_VIEW_ROLES,
    );
    const application =
      await this.interviewsRepository.findApplicationForCompany(
        applicationId,
        membership.company.id,
      );
    if (!application) throw new NotFoundException('Application not found');
    return this.interviewsRepository.listByApplication(application.id);
  }

  async listForCandidate(applicationId: string, userId: bigint) {
    const application =
      await this.interviewsRepository.findCandidateApplication(
        applicationId,
        userId,
      );
    if (!application) throw new NotFoundException('Application not found');
    return this.interviewsRepository.listByApplication(application.id);
  }

  async listActivityForRecruiter(
    companyId: string,
    applicationId: string,
    userId: bigint,
  ) {
    const membership = await this.companyAccessService.requireActiveMembership(
      userId,
      companyId,
      INTERVIEW_VIEW_ROLES,
    );
    const application =
      await this.interviewsRepository.findApplicationForCompany(
        applicationId,
        membership.company.id,
      );
    if (!application) throw new NotFoundException('Application not found');
    const [stages, interviews] = await Promise.all([
      this.interviewsRepository.listRecruiterStageActivity(application.id),
      this.interviewsRepository.listRecruiterInterviewActivity(application.id),
    ]);
    return toRecruiterApplicationActivity(stages, interviews);
  }

  async listActivityForCandidate(applicationId: string, userId: bigint) {
    const application =
      await this.interviewsRepository.findCandidateApplication(
        applicationId,
        userId,
      );
    if (!application) throw new NotFoundException('Application not found');
    const [stages, interviews] = await Promise.all([
      this.interviewsRepository.listCandidateStageActivity(application.id),
      this.interviewsRepository.listCandidateInterviewActivity(application.id),
    ]);
    return toCandidateApplicationActivity(stages, interviews);
  }

  async create(
    companyId: string,
    applicationId: string,
    userId: bigint,
    dto: CreateInterviewDto,
  ) {
    const schedule = this.parseSchedule(dto);
    return this.prisma.$transaction(async (tx) => {
      const membership =
        await this.companyAccessService.requireActiveMembership(
          userId,
          companyId,
          INTERVIEW_MANAGE_ROLES,
          tx,
        );
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          membership.company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      if (application.withdrawnAt || application.currentStage.isTerminal)
        throw new ConflictException(
          'Interview cannot be scheduled for a closed application',
        );
      if (!(await this.interviewsRepository.lockInterviewer(userId, tx)))
        throw new InternalServerErrorException('Interviewer account not found');
      if (
        await this.interviewsRepository.findOverlap(
          userId,
          schedule.startsAt,
          schedule.endsAt,
          undefined,
          tx,
        )
      )
        throw new ConflictException(
          'Interviewer already has an overlapping interview',
        );

      const interview = await this.interviewsRepository.create(
        application.id,
        userId,
        schedule.startsAt,
        schedule.endsAt,
        schedule.timezone,
        tx,
      );
      await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: userId,
          eventType: 'SCHEDULED',
          ...schedule,
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        membership.company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview creation failed');
      return result;
    });
  }

  async reschedule(
    companyId: string,
    applicationId: string,
    interviewId: string,
    userId: bigint,
    dto: RescheduleInterviewDto,
  ) {
    const schedule = this.parseSchedule(dto);
    return this.prisma.$transaction(async (tx) => {
      const membership =
        await this.companyAccessService.requireActiveMembership(
          userId,
          companyId,
          INTERVIEW_MANAGE_ROLES,
          tx,
        );
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          membership.company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      const interview = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        membership.company.id,
        tx,
      );
      if (!interview) throw new NotFoundException('Interview not found');
      if (interview.status !== 'SCHEDULED')
        throw new ConflictException(
          'Cancelled interview cannot be rescheduled',
        );
      if (
        !(await this.interviewsRepository.lockInterviewer(
          interview.interviewerUserId,
          tx,
        ))
      )
        throw new InternalServerErrorException('Interviewer account not found');
      if (
        await this.interviewsRepository.findOverlap(
          interview.interviewerUserId,
          schedule.startsAt,
          schedule.endsAt,
          interview.id,
          tx,
        )
      )
        throw new ConflictException(
          'Interviewer already has an overlapping interview',
        );

      await this.interviewsRepository.reschedule(
        interview.id,
        schedule.startsAt,
        schedule.endsAt,
        schedule.timezone,
        tx,
      );
      await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: userId,
          eventType: 'RESCHEDULED',
          ...schedule,
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        membership.company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview reschedule failed');
      return result;
    });
  }

  async cancel(
    companyId: string,
    applicationId: string,
    interviewId: string,
    userId: bigint,
    dto: CancelInterviewDto,
  ) {
    return this.prisma.$transaction(async (tx) => {
      const membership =
        await this.companyAccessService.requireActiveMembership(
          userId,
          companyId,
          INTERVIEW_MANAGE_ROLES,
          tx,
        );
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          membership.company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      const interview = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        membership.company.id,
        tx,
      );
      if (!interview) throw new NotFoundException('Interview not found');
      if (interview.status !== 'SCHEDULED')
        throw new ConflictException('Interview is already cancelled');

      const cancelledAt = new Date();
      await this.interviewsRepository.cancel(interview.id, cancelledAt, tx);
      await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: userId,
          eventType: 'CANCELLED',
          note: dto.reason ?? null,
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        membership.company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview cancellation failed');
      return result;
    });
  }

  private parseSchedule(dto: CreateInterviewDto | RescheduleInterviewDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (!(startsAt < endsAt))
      throw new BadRequestException(
        'Interview end time must be after start time',
      );
    return { startsAt, endsAt, timezone: dto.timezone };
  }
}
