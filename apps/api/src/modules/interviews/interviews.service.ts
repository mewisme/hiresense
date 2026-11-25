import {
  BadRequestException,
  ConflictException,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { NotificationPublisher } from '../notifications/notification.publisher';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { ConfirmInterviewDto } from './dto/confirm-interview.dto';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CompanyAccessService } from '../companies/company-access.service';
import type { CompanyActor } from '../companies/company-access.service';
import type { CompanyMembershipRole } from '../companies/types/company-membership.type';
import {
  toCandidateApplicationActivity,
  toRecruiterApplicationActivity,
} from './application-activity.mapper';
import { CancelInterviewDto } from './dto/cancel-interview.dto';
import { CreateInterviewDto } from './dto/create-interview.dto';
import { RescheduleInterviewDto } from './dto/reschedule-interview.dto';
import { InterviewRangeQueryDto } from './dto/interview-range-query.dto';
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

const MAX_CALENDAR_RANGE_MS = 62 * 24 * 60 * 60 * 1000;

@Injectable()
export class InterviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly companyAccessService: CompanyAccessService,
    private readonly interviewsRepository: InterviewsRepository,
    private readonly realtime: DomainRealtimePublisher,
    @Optional()
    private readonly notificationPublisher?: NotificationPublisher,
  ) {}

  async listForRecruiter(
    companyId: string,
    applicationId: string,
    actor: CompanyActor,
  ) {
    const { company } = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      INTERVIEW_VIEW_ROLES,
    );
    const application =
      await this.interviewsRepository.findApplicationForCompany(
        applicationId,
        company.id,
      );
    if (!application) throw new NotFoundException('Application not found');
    return this.interviewsRepository.listByApplication(application.id);
  }

  async listCompanyCalendar(
    companyId: string,
    actor: CompanyActor,
    range: InterviewRangeQueryDto,
  ) {
    const { from, to } = this.parseRange(range);
    const { company } = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      INTERVIEW_VIEW_ROLES,
    );
    return this.interviewsRepository.listForCompanyRange(company.id, from, to);
  }

  async listCandidateCalendar(userId: bigint, range: InterviewRangeQueryDto) {
    const { from, to } = this.parseRange(range);
    return this.interviewsRepository.listForCandidateRange(userId, from, to);
  }

  private parseRange(range: InterviewRangeQueryDto) {
    const from = new Date(range.from);
    const to = new Date(range.to);
    const span = to.getTime() - from.getTime();
    if (!Number.isFinite(span) || span <= 0 || span > MAX_CALENDAR_RANGE_MS)
      throw new BadRequestException(
        'Interview range must be between 1 and 62 days',
      );
    return { from, to };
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
    actor: CompanyActor,
  ) {
    const { company } = await this.companyAccessService.requireCompanyAccess(
      actor,
      companyId,
      INTERVIEW_VIEW_ROLES,
    );
    const application =
      await this.interviewsRepository.findApplicationForCompany(
        applicationId,
        company.id,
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
    actor: CompanyActor,
    dto: CreateInterviewDto,
  ) {
    const schedule = this.parseSchedule(dto);
    const created = await this.prisma.$transaction(async (tx) => {
      const { company } = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        INTERVIEW_MANAGE_ROLES,
        tx,
      );
      const resolved =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          company.id,
          tx,
        );
      if (!resolved) throw new NotFoundException('Application not found');
      if (
        !(await this.interviewsRepository.lockApplicationById(resolved.id, tx))
      )
        throw new NotFoundException('Application not found');
      // Closure state is checked on a fresh read taken after the lock.
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      if (application.withdrawnAt || application.currentStage.isTerminal)
        throw new ConflictException(
          'Interview cannot be scheduled for a closed application',
        );
      if (!(await this.interviewsRepository.lockInterviewer(actor.id, tx)))
        throw new InternalServerErrorException('Interviewer account not found');
      if (
        await this.interviewsRepository.findOverlap(
          actor.id,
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
        actor.id,
        schedule.startsAt,
        schedule.endsAt,
        schedule.timezone,
        tx,
      );
      const event = await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: actor.id,
          eventType: 'SCHEDULED',
          scheduleRevision: 1,
          ...schedule,
        },
        tx,
      );
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `interview-event/${event.publicId}/SCHEDULED`,
          type: 'INTERVIEW_CREATED',
          actorUserId: actor.id,
          companyId: company.id,
          applicationId: application.id,
          interviewId: interview.id,
          payload: { scheduleRevision: 1 },
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview creation failed');
      return result;
    });
    await this.publishChange(applicationId);
    return created;
  }

  /** Post-commit hint: interview list, activity timeline and next-interview state. */
  private async publishChange(applicationId: string) {
    await this.realtime.applicationChanged(applicationId, 'interviews');
    await this.realtime.applicationChanged(applicationId, 'activity');
    await this.realtime.applicationChanged(applicationId, 'applications');
  }

  async reschedule(
    companyId: string,
    applicationId: string,
    interviewId: string,
    actor: CompanyActor,
    dto: RescheduleInterviewDto,
  ) {
    const schedule = this.parseSchedule(dto);
    const rescheduled = await this.prisma.$transaction(async (tx) => {
      const { company } = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        INTERVIEW_MANAGE_ROLES,
        tx,
      );
      const resolved =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          company.id,
          tx,
        );
      if (!resolved) throw new NotFoundException('Application not found');
      if (
        !(await this.interviewsRepository.lockApplicationById(resolved.id, tx))
      )
        throw new NotFoundException('Application not found');
      // Closure state is checked on a fresh read taken after the lock.
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      if (application.withdrawnAt || application.currentStage.isTerminal)
        throw new ConflictException(
          'Interview cannot be rescheduled for a closed application',
        );
      const located = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        company.id,
        tx,
      );
      if (!located) throw new NotFoundException('Interview not found');
      if (!(await this.interviewsRepository.lockInterviewById(located.id, tx)))
        throw new NotFoundException('Interview not found');
      // Status and revision are read again under the interview lock.
      const interview = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        company.id,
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

      const updated = await this.interviewsRepository.reschedule(
        interview.id,
        schedule.startsAt,
        schedule.endsAt,
        schedule.timezone,
        tx,
      );
      const newRevision = updated.scheduleRevision;
      const event = await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: actor.id,
          eventType: 'RESCHEDULED',
          scheduleRevision: newRevision,
          ...schedule,
        },
        tx,
      );
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `interview-event/${event.publicId}/RESCHEDULED`,
          type: 'INTERVIEW_RESCHEDULED',
          actorUserId: actor.id,
          companyId: company.id,
          applicationId: application.id,
          interviewId: interview.id,
          payload: { scheduleRevision: newRevision },
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview reschedule failed');
      return result;
    });
    await this.publishChange(applicationId);
    return rescheduled;
  }

  async cancel(
    companyId: string,
    applicationId: string,
    interviewId: string,
    actor: CompanyActor,
    dto: CancelInterviewDto,
  ) {
    const cancelled = await this.prisma.$transaction(async (tx) => {
      const { company } = await this.companyAccessService.requireCompanyAccess(
        actor,
        companyId,
        INTERVIEW_MANAGE_ROLES,
        tx,
      );
      const application =
        await this.interviewsRepository.findApplicationForCompany(
          applicationId,
          company.id,
          tx,
        );
      if (!application) throw new NotFoundException('Application not found');
      if (
        !(await this.interviewsRepository.lockApplicationById(
          application.id,
          tx,
        ))
      )
        throw new NotFoundException('Application not found');
      const located = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        company.id,
        tx,
      );
      if (!located) throw new NotFoundException('Interview not found');
      if (!(await this.interviewsRepository.lockInterviewById(located.id, tx)))
        throw new NotFoundException('Interview not found');
      const interview = await this.interviewsRepository.findForCompany(
        interviewId,
        application.id,
        company.id,
        tx,
      );
      if (!interview) throw new NotFoundException('Interview not found');
      if (interview.status !== 'SCHEDULED')
        throw new ConflictException('Interview is already cancelled');

      const cancelledAt = new Date();
      await this.interviewsRepository.cancel(interview.id, cancelledAt, tx);
      const event = await this.interviewsRepository.createEvent(
        {
          interviewId: interview.id,
          actorUserId: actor.id,
          eventType: 'CANCELLED',
          scheduleRevision: interview.scheduleRevision,
          note: dto.reason ?? null,
        },
        tx,
      );
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `interview-event/${event.publicId}/CANCELLED`,
          type: 'INTERVIEW_CANCELLED',
          actorUserId: actor.id,
          companyId: company.id,
          applicationId: application.id,
          interviewId: interview.id,
          payload: { scheduleRevision: interview.scheduleRevision },
        },
        tx,
      );
      const result = await this.interviewsRepository.findByIdForCompany(
        interview.id,
        application.id,
        company.id,
        tx,
      );
      if (!result)
        throw new InternalServerErrorException('Interview cancellation failed');
      return result;
    });
    await this.publishChange(applicationId);
    return cancelled;
  }

  async confirmCandidate(
    applicationId: string,
    interviewId: string,
    userId: bigint,
    dto: ConfirmInterviewDto,
  ) {
    const confirmation = await this.prisma.$transaction(async (tx) => {
      const interviewRecord =
        await this.interviewsRepository.findCandidateInterviewForConfirmation(
          applicationId,
          interviewId,
          userId,
          tx,
        );
      if (!interviewRecord) throw new NotFoundException('Interview not found');
      if (
        !(await this.interviewsRepository.lockApplicationById(
          interviewRecord.application.id,
          tx,
        ))
      )
        throw new NotFoundException('Application not found');
      if (
        !(await this.interviewsRepository.lockInterviewById(
          interviewRecord.id,
          tx,
        ))
      )
        throw new NotFoundException('Interview not found');

      // The pre-lock read only resolves identifiers; business checks use the
      // state re-read after both locks so concurrent closure cannot be missed.
      const lockedInterview =
        await this.interviewsRepository.findCandidateInterviewForConfirmation(
          applicationId,
          interviewId,
          userId,
          tx,
        );
      if (!lockedInterview) throw new NotFoundException('Interview not found');
      const { application } = lockedInterview;

      if (application.withdrawnAt || application.currentStage.isTerminal) {
        throw new ConflictException(
          'Interview belongs to a closed application',
        );
      }
      if (lockedInterview.status !== 'SCHEDULED') {
        throw new ConflictException('Interview is not scheduled');
      }
      if (lockedInterview.endsAt <= new Date()) {
        throw new ConflictException('Interview has already ended');
      }
      if (lockedInterview.scheduleRevision !== dto.scheduleRevision) {
        throw new ConflictException('Interview schedule has been updated');
      }
      if (
        lockedInterview.candidateConfirmedRevision === dto.scheduleRevision &&
        lockedInterview.candidateConfirmedAt !== null
      ) {
        return { result: lockedInterview, changed: false };
      }

      const now = new Date();
      const updated = await this.interviewsRepository.confirmCandidate(
        lockedInterview.id,
        dto.scheduleRevision,
        now,
        tx,
      );
      const event = await this.interviewsRepository.createEvent(
        {
          interviewId: lockedInterview.id,
          actorUserId: userId,
          eventType: 'CONFIRMED',
          scheduleRevision: dto.scheduleRevision,
          startsAt: lockedInterview.startsAt,
          endsAt: lockedInterview.endsAt,
          timezone: lockedInterview.timezone,
        },
        tx,
      );
      await this.notificationPublisher?.recordEvent(
        {
          eventKey: `interview-event/${event.publicId}/CONFIRMED`,
          type: 'INTERVIEW_CONFIRMED',
          actorUserId: userId,
          applicationId: application.id,
          interviewId: lockedInterview.id,
          payload: { scheduleRevision: dto.scheduleRevision },
        },
        tx,
      );
      return { result: updated, changed: true };
    });
    // An already-confirmed revision is an idempotent no-op and stays silent.
    if (confirmation.changed) await this.publishChange(applicationId);
    return confirmation.result;
  }

  private parseSchedule(dto: CreateInterviewDto | RescheduleInterviewDto) {
    const startsAt = new Date(dto.startsAt);
    const endsAt = new Date(dto.endsAt);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime()))
      throw new BadRequestException('Invalid interview date format');
    if (!(startsAt < endsAt))
      throw new BadRequestException(
        'Interview end time must be after start time',
      );
    return { startsAt, endsAt, timezone: dto.timezone };
  }
}
