import { GUARDS_METADATA } from '@nestjs/common/constants';
import { describe, expect, it } from '@jest/globals';
import { ThrottlerGuard } from '@nestjs/throttler';
import { JobIntelligenceController } from '../../modules/jobs/job-intelligence.controller';
import { MatchingController } from '../../modules/matching/matching.controller';
import { ResumeParsingController } from '../../modules/resume-parsing/resume-parsing.controller';

type ControllerMethod = (...args: never[]) => unknown;

function guardsOf(method: ControllerMethod): unknown[] {
  return Reflect.getMetadata(GUARDS_METADATA, method) ?? [];
}

describe('RateLimitExpensiveOperation', () => {
  it.each([
    ResumeParsingController.prototype.parse,
    ResumeParsingController.prototype.reparse,
    JobIntelligenceController.prototype.analyze,
    JobIntelligenceController.prototype.rerun,
    MatchingController.prototype.run,
    MatchingController.prototype.runSemantic,
    MatchingController.prototype.runHybrid,
  ] as ControllerMethod[])(
    'protects expensive POST handlers with ThrottlerGuard',
    (method) => {
      expect(guardsOf(method)).toContain(ThrottlerGuard);
    },
  );

  it.each([
    ResumeParsingController.prototype.latest,
    JobIntelligenceController.prototype.latest,
    MatchingController.prototype.getCurrent,
    MatchingController.prototype.getRun,
  ] as ControllerMethod[])(
    'does not throttle polling/read handlers',
    (method) => {
      expect(guardsOf(method)).not.toContain(ThrottlerGuard);
    },
  );
});
