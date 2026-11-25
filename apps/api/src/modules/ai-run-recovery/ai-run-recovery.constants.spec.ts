import { describe, expect, it } from '@jest/globals';
import {
  isTransientAiErrorCode,
  retryDelayMs,
} from './ai-run-recovery.constants';

describe('ai run recovery constants', () => {
  it('classifies transient error codes', () => {
    expect(isTransientAiErrorCode('AI_TIMEOUT')).toBe(true);
    expect(isTransientAiErrorCode('SOURCE_FILE_EMPTY')).toBe(false);
    expect(isTransientAiErrorCode('LLM_DISABLED')).toBe(false);
    expect(isTransientAiErrorCode(null)).toBe(false);
  });

  it('backs off x5 per attempt up to the cap', () => {
    expect(retryDelayMs(0, 60000, 7200000)).toBe(60000);
    expect(retryDelayMs(1, 60000, 7200000)).toBe(300000);
    expect(retryDelayMs(4, 60000, 7200000)).toBe(7200000);
  });
});
