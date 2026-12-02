import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AsyncJobQueueService } from '../infrastructure/queue/async-job-queue.service';
import { JobIntelligenceRunsRepository } from '../modules/jobs/repositories/job-intelligence-runs.repository';
import { ResumeParseRunsRepository } from '../modules/resume-parsing/repositories/resume-parse-runs.repository';
import { ApplicationMatchRunsRepository } from '../modules/matching/repositories/application-match-runs.repository';
import { CandidateJobRecommendationRunsRepository } from '../modules/recommendations/candidate-job-recommendation-runs.repository';
import { ApplicationMatchingService } from '../modules/matching/application-matching.service';
import { AiRunRecoveryService } from '../modules/ai-run-recovery/ai-run-recovery.service';
import { AiRunRealtimeNotifier } from '../modules/ai-run-recovery/ai-run-realtime.notifier';
import { CvJobAssessmentRunsRepository } from '../modules/matching/assessments/cv-job-assessment-runs.repository';

@Injectable()
export class QueueReconcilerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueReconcilerService.name);
  private readonly staleRunAfterMs: number;
  private readonly intervalMs: number;
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    config: ConfigService,
    private readonly queue: AsyncJobQueueService,
    private readonly resumeRuns: ResumeParseRunsRepository,
    private readonly jobRuns: JobIntelligenceRunsRepository,
    private readonly matchRuns: ApplicationMatchRunsRepository,
    private readonly recommendationRuns: CandidateJobRecommendationRunsRepository,
    private readonly applicationMatching: ApplicationMatchingService,
    private readonly recovery: AiRunRecoveryService,
    private readonly runRealtime: AiRunRealtimeNotifier,
    private readonly assessmentRuns: CvJobAssessmentRunsRepository,
  ) {
    this.staleRunAfterMs = config.getOrThrow<number>('ai.staleRunAfterMs');
    this.intervalMs = config.getOrThrow<number>('queue.reconcileIntervalMs');
  }

  onModuleInit() {
    void this.reconcile();
    this.timer = setInterval(() => void this.reconcile(), this.intervalMs);
    this.timer.unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  async reconcile(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      const cutoff = new Date(Date.now() - this.staleRunAfterMs);
      let recoveredStaleExhausted = 0;
      try {
        recoveredStaleExhausted = (await this.recovery.recoverStale(cutoff))
          .exhausted;
      } catch (error) {
        this.logger.error({
          event: 'queue_recovery_stale_scan_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Stale run attempt cap failed; other recovery continues',
        });
      }
      const [
        resetResumeRunIds,
        resetJobRunIds,
        resetMatchRunIds,
        resetRecommendationRunIds,
      ] = await Promise.all([
        this.resumeRuns.resetStaleProcessingToPending(cutoff),
        this.jobRuns.resetStaleProcessingToPending(cutoff),
        this.matchRuns.resetStaleProcessingToPending(cutoff),
        this.recommendationRuns.resetStaleProcessingToPending(cutoff),
      ]);
      const recoveredResumeRuns = resetResumeRunIds.length;
      const recoveredJobRuns = resetJobRunIds.length;
      const recoveredMatchRuns = resetMatchRunIds.length;
      const recoveredRecommendationRuns = resetRecommendationRunIds.length;
      // Bulk resets are already committed; hint exactly the rows that changed.
      for (const id of resetResumeRunIds)
        await this.runRealtime.runChanged('RESUME_PARSE', id);
      for (const id of resetJobRunIds)
        await this.runRealtime.runChanged('JOB_INTELLIGENCE', id);
      for (const id of resetMatchRunIds)
        await this.runRealtime.runChanged('APPLICATION_MATCH', id);
      for (const id of resetRecommendationRunIds)
        await this.runRealtime.runChanged('CANDIDATE_RECOMMENDATION', id);
      const resetAssessmentRunIds =
        await this.assessmentRuns.resetStaleProcessingToPending(cutoff);
      for (const id of resetAssessmentRunIds)
        await this.runRealtime.runChanged('CV_JOB_ASSESSMENT', id);
      let initialMatchRuns = 0;
      try {
        const repaired =
          await this.applicationMatching.repairCurrentMatchRuns(200);
        if (repaired > 0)
          this.logger.log({
            event: 'queue_match_pointer_repaired',
            repaired,
            message: 'Repaired current match pointers from existing runs',
          });
      } catch (error) {
        this.logger.error({
          event: 'queue_match_pointer_repair_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Match pointer repair failed; other recovery continues',
        });
      }
      try {
        initialMatchRuns =
          await this.applicationMatching.enqueueMissingHybridRuns(200);
      } catch (error) {
        this.logger.error({
          event: 'queue_initial_matching_scan_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Initial matching scan failed; other recovery continues',
        });
      }
      let requeuedFailedRuns = 0;
      let gaveUpRuns = 0;
      try {
        const failed = await this.recovery.requeueDueFailed();
        requeuedFailedRuns = failed.requeued;
        gaveUpRuns = failed.gaveUp;
      } catch (error) {
        this.logger.error({
          event: 'queue_recovery_failed_scan_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Failed run recovery failed; other recovery continues',
        });
      }
      let unparsedResumeVersions = 0;
      try {
        unparsedResumeVersions = await this.recovery.enqueueUnparsedResumes();
      } catch (error) {
        this.logger.error({
          event: 'queue_recovery_unparsed_scan_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Unparsed resume scan failed; other recovery continues',
        });
      }
      const [resumeRunIds, jobRunIds, matchRunIds, recommendationRunIds] =
        await Promise.all([
          this.resumeRuns.findPendingIds(),
          this.jobRuns.findPendingIds(),
          this.matchRuns.findPendingPublicIds(),
          this.recommendationRuns.findPendingIds(),
        ]);
      await Promise.all([
        ...resumeRunIds.map((id) => this.queue.enqueueResumeParse(id)),
        ...jobRunIds.map((id) => this.queue.enqueueJobIntelligence(id)),
        ...matchRunIds.map((id) => this.queue.enqueueApplicationMatching(id)),
        ...recommendationRunIds.map((id) =>
          this.queue.enqueueCandidateJobRecommendations(id),
        ),
      ]);
      const assessmentRunIds = await this.assessmentRuns.findPendingIds();
      await Promise.all(
        assessmentRunIds.map((id) => this.queue.enqueueCvJobAssessment(id)),
      );
      try {
        await this.recovery.refreshGaugesAndPrune();
      } catch (error) {
        this.logger.error({
          event: 'queue_recovery_gauge_refresh_failed',
          errorName: error instanceof Error ? error.name : 'UnknownError',
          message: 'Recovery gauge refresh failed',
        });
      }
      if (
        recoveredStaleExhausted ||
        requeuedFailedRuns ||
        gaveUpRuns ||
        unparsedResumeVersions ||
        recoveredResumeRuns ||
        recoveredJobRuns ||
        recoveredMatchRuns ||
        recoveredRecommendationRuns ||
        initialMatchRuns ||
        resumeRunIds.length ||
        jobRunIds.length ||
        matchRunIds.length ||
        recommendationRunIds.length ||
        resetAssessmentRunIds.length ||
        assessmentRunIds.length
      )
        this.logger.log({
          event: 'queue_reconciled',
          recoveredResumeRuns,
          recoveredJobRuns,
          recoveredMatchRuns,
          recoveredRecommendationRuns,
          initialMatchRuns,
          recoveredStaleExhausted,
          requeuedFailedRuns,
          gaveUpRuns,
          unparsedResumeVersions,
          pendingResumeRuns: resumeRunIds.length,
          pendingJobRuns: jobRunIds.length,
          pendingMatchRuns: matchRunIds.length,
          pendingRecommendationRuns: recommendationRunIds.length,
          recoveredAssessmentRuns: resetAssessmentRunIds.length,
          pendingAssessmentRuns: assessmentRunIds.length,
          message: 'Queue reconciled from PostgreSQL',
        });
    } catch (error) {
      this.logger.error({
        event: 'queue_reconcile_failed',
        error: error instanceof Error ? error.message : String(error),
        message: 'Queue reconciliation failed',
      });
    } finally {
      this.running = false;
    }
  }
}
