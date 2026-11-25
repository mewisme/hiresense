export type ResumeWarningNoticeKey =
  | 'resumesSimplifiedExtractionNotice'
  | 'resumesUnverifiedEvidenceNotice'
  | 'resumesBasicAnalysisNotice';

// Only these backend warning codes are user-visible; everything else (and the codes
// themselves) stays hidden so no pipeline or model detail leaks into the candidate UI.
const WARNING_NOTICES: Readonly<Record<string, ResumeWarningNoticeKey>> = {
  LLM_NOT_READY_FALLBACK_RULE_BASED: 'resumesSimplifiedExtractionNotice',
  LLM_EXTRACTION_FAILED_FALLBACK_RULE_BASED: 'resumesSimplifiedExtractionNotice',
  LLM_OUTPUT_UNGROUNDED_DROPPED: 'resumesUnverifiedEvidenceNotice',
  V1_FALLBACK: 'resumesBasicAnalysisNotice',
};

export function resumeWarningNoticeKeys(
  warnings: readonly string[] | null | undefined,
): ResumeWarningNoticeKey[] {
  const keys = new Set<ResumeWarningNoticeKey>();
  for (const warning of warnings ?? []) {
    const key = WARNING_NOTICES[warning];
    if (key) keys.add(key);
  }
  return [...keys];
}
