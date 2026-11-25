import { Injectable } from '@nestjs/common';
import { DomainRealtimePublisher } from '../../infrastructure/realtime/domain-realtime.publisher';
import { AiRunRecoveryRepository } from './ai-run-recovery.repository';

export type AiRunKind =
  | 'RESUME_PARSE'
  | 'JOB_INTELLIGENCE'
  | 'APPLICATION_MATCH'
  | 'CANDIDATE_RECOMMENDATION'
  | 'CV_JOB_ASSESSMENT';

/**
 * Post-commit realtime hints for AI runs known only by type + public ID
 * (admin retry, stale recovery, queue reconciler). Never throws.
 */
@Injectable()
export class AiRunRealtimeNotifier {
  constructor(
    private readonly realtime: DomainRealtimePublisher,
    private readonly repository: AiRunRecoveryRepository,
  ) {}

  async runChanged(type: AiRunKind, runPublicId: string): Promise<void> {
    switch (type) {
      case 'RESUME_PARSE':
        return this.realtime.resumeParseChanged(runPublicId);
      case 'JOB_INTELLIGENCE':
        return this.realtime.jobIntelligenceChanged(runPublicId);
      case 'CANDIDATE_RECOMMENDATION':
        return this.realtime.recommendationChanged(runPublicId);
      case 'CV_JOB_ASSESSMENT':
        return this.realtime.cvJobAssessmentChanged(runPublicId);
      case 'APPLICATION_MATCH': {
        let applicationPublicId: string | null = null;
        try {
          applicationPublicId =
            await this.repository.findMatchRunApplicationPublicId(runPublicId);
        } catch {
          // Lookup is best-effort; the admin hint below still goes out.
        }
        if (applicationPublicId)
          return this.realtime.applicationChanged(
            applicationPublicId,
            'matching',
          );
        return this.realtime.adminChanged('ai-runs');
      }
    }
  }
}
