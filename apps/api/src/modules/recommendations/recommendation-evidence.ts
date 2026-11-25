import { createHash } from 'node:crypto';
import type {
  RecommendationEvidenceUnit,
  RecommendationPairAssessmentRequest,
  RecommendationRequirementPriority,
  RecommendationRequirementUnit,
} from '@hiresense/types';
import { recommendationHash } from '../../infrastructure/ai/recommendation-validation';
import { readResumeIntelligenceProductView } from '../resume-parsing/utils/resume-intelligence-output.util';

export interface RecommendationSourceSpan {
  sourceField: RecommendationEvidenceUnit['sourceField'];
  start: number;
  end: number;
  original: string;
  sanitized: string;
}
export interface RecommendationEvidenceDocument {
  units: RecommendationEvidenceUnit[];
  requirements: RecommendationRequirementUnit[];
  spans: Record<string, RecommendationSourceSpan>;
  sourceHash: string;
  retrievalText: string;
}
export interface RecommendationJobSource {
  title: string;
  summary: string | null;
  description: string;
  responsibilities: string | null;
  requirements: string | null;
}
export class RecommendationSourceError extends Error {
  readonly code = 'RECOMMENDATION_SOURCE_TEXT_MISSING';
  constructor() {
    super('Recommendation source text is unavailable');
  }
}

const OCCUPATIONAL =
  /(?<!\p{L})(?:engineer(?:ing)?|developer|architect|designer|scientist|analyst|manager|specialist|consultant|sales|retail|marketing|software|full.?stack|backend|frontend|devops|sre|mobile|nurs(?:e|ing)|critical care|clinician|physician|pharmacist|therapist|teacher|educator|instructor|tutor|chef|cook|journalist|editor|writer|reporter|recruiter|accountant|planner|logistics|procurement|supply chain|brand|human resources|kỹ sư|lập trình|chuyên viên|kinh doanh|bán hàng|thiết kế|quản lý|giáo viên|giảng viên|điều dưỡng|bác sĩ|dược sĩ|đầu bếp|phóng viên|biên tập|nhân sự|tuyển dụng|kế toán|tài chính|cung ứng|vận tải)(?!\p{L})/iu;

/** Equal-length masking preserves source coordinates, including mixed title/contact lines. */
export function sanitizeRecommendationText(
  text: string,
  resume = false,
): string {
  let result = text
    .replace(/[\w.+-]+@[\w.-]+\.[\p{L}]{2,}/gu, (value) =>
      ' '.repeat(value.length),
    )
    .replace(
      /(?:https?:\/\/|www\.)[^\s|<>]+|(?:[\p{L}\d-]+\.)+(?:com|net|org|io|dev|me|vn|tech)\b(?:\/[^\s|<>]*)?/giu,
      (value) => ' '.repeat(value.length),
    )
    .replace(
      /(?<![\p{L}\d])(?:\+?\d[\d ().-]{7,}\d)(?![\p{L}\d])/gu,
      (value) =>
        value.replace(/\D/gu, '').length < 8 ||
        /^\d{4}\s*-\s*\d{4}$/u.test(value)
          ? value
          : ' '.repeat(value.length),
    )
    .replace(
      /(?<!\p{L})(?:email|e-mail|phone|telephone|điện thoại|sđt|contact|liên hệ)\s*:/giu,
      (value) => ' '.repeat(value.length),
    );
  if (resume) {
    result = result.replace(
      /(?:\bTP\.|\bTP(?=[ \t])|[Tt]hành phố|[Tt]ỉnh)[ \t]*(?:[\p{Lu}][\p{L}.-]*[ \t]+){0,4}[\p{Lu}][\p{L}.-]*/gu,
      (value) => ' '.repeat(value.length),
    );
    result = result.replace(
      /(?:[\p{Lu}][\p{L}.-]*\s+){0,4}[\p{Lu}][\p{L}.-]*,\s*(?:Việt\s*Nam|Viet\s*Nam|Vietnam)\b/gu,
      (value) => ' '.repeat(value.length),
    );
  }
  const lines = result.split('\n');
  const headerNames: string[] = [];
  result = lines
    .map((line, index) =>
      line
        .split(/([|·•])/u)
        .map((segment) => {
          if (/^[|·•]$/u.test(segment)) return segment;
          const trimmed = segment.trim();
          const sensitive =
            /^(?:name|full name|họ(?: và)? tên|address|địa chỉ|date of birth|dob|ngày sinh|gender|giới tính|marital|nationality|quốc tịch)\s*:/iu.test(
              trimmed,
            );
          const possibleName =
            resume &&
            /^[\p{Lu}][\p{L}'-]+(?:\s+[\p{Lu}][\p{L}'-]+){1,5}$/u.test(
              trimmed,
            ) &&
            !OCCUPATIONAL.test(trimmed) &&
            !/^(?:curriculum vitae|resume|cv|profile|summary|tóm tắt|hồ sơ|experience|kinh nghiệm)$/iu.test(
              trimmed,
            ) &&
            (index < 40 ||
              lines.some(
                (other) =>
                  other !== line &&
                  other.includes(trimmed) &&
                  OCCUPATIONAL.test(other),
              ));
          if (possibleName) headerNames.push(trimmed);
          return sensitive || possibleName
            ? ' '.repeat(segment.length)
            : segment;
        })
        .join(''),
    )
    .join('\n');
  for (const name of headerNames)
    result = result.replaceAll(name, ' '.repeat(name.length));
  return result;
}

function kindFor(
  text: string,
  fallback: RecommendationEvidenceUnit['kind'],
): RecommendationEvidenceUnit['kind'] {
  if (/^(?:projects?|dự án)\b/iu.test(text.trim())) return 'PROJECT';
  if (/^(?:education|học vấn|bằng cấp)\b/iu.test(text.trim()))
    return 'EDUCATION';
  if (/^(?:skills?|technical skills|kỹ năng|công nghệ)\b/iu.test(text.trim()))
    return 'SKILL';
  if (OCCUPATIONAL.test(text) && text.length < 180) return 'ROLE';
  return fallback;
}

function appendSpans(
  document: RecommendationEvidenceDocument,
  side: 'resume' | 'job',
  field: RecommendationEvidenceUnit['sourceField'],
  original: string,
  sanitized: string,
  start: number,
  end: number,
  kind: RecommendationEvidenceUnit['kind'],
) {
  let cursor = start;
  while (cursor < end) {
    while (cursor < end && /\s/u.test(sanitized[cursor]!)) cursor++;
    if (cursor >= end) break;
    let stop = Math.min(cursor + 800, end);
    if (stop < end) {
      const region = sanitized.slice(cursor, stop);
      const boundary = Math.max(
        region.lastIndexOf('\n'),
        region.lastIndexOf('. '),
        region.lastIndexOf('; '),
        region.lastIndexOf(' '),
      );
      if (boundary > 0) stop = cursor + boundary + 1;
    }
    while (stop > cursor && /\s/u.test(sanitized[stop - 1]!)) stop--;
    if (stop <= cursor) break;
    const text = sanitized.slice(cursor, stop);
    const id = `${side}:${field}:${cursor}:${stop}`;
    const covered = document.units.some((unit) => {
      const span = document.spans[unit.id]!;
      return (
        unit.sourceField === field &&
        UNIT_PRIORITY[unit.kind] <= UNIT_PRIORITY[kind] &&
        span.start <= cursor &&
        span.end >= stop
      );
    });
    if (!covered && !document.spans[id] && text.trim()) {
      document.units.push({ id, kind, sourceField: field, text });
      document.spans[id] = {
        sourceField: field,
        start: cursor,
        end: stop,
        original: original.slice(cursor, stop),
        sanitized: text,
      };
    }
    cursor = stop;
  }
}

function emptyDocument(sourceHash: string): RecommendationEvidenceDocument {
  return {
    units: [],
    requirements: [],
    spans: {},
    sourceHash,
    retrievalText: '',
  };
}

export function buildResumeRecommendationEvidence(parseRun: {
  rawText: string | null;
  rawOutput?: unknown;
}): RecommendationEvidenceDocument {
  if (!parseRun.rawText?.trim()) throw new RecommendationSourceError();
  const original = parseRun.rawText.replace(/\r\n?/g, '\n');
  const sanitized = sanitizeRecommendationText(original, true);
  const document = emptyDocument(recommendationHash({ rawText: original }));
  const intelligence = readResumeIntelligenceProductView(parseRun.rawOutput);
  const hints: Array<{
    text: string;
    kind: RecommendationEvidenceUnit['kind'];
  }> = [];
  for (const item of intelligence?.experiences ?? []) {
    if (item.jobTitle) hints.push({ text: item.jobTitle, kind: 'ROLE' });
    if (item.description)
      hints.push({ text: item.description, kind: 'RESPONSIBILITY' });
    hints.push(
      ...item.responsibilities.map((text) => ({
        text,
        kind: 'RESPONSIBILITY' as const,
      })),
    );
  }
  for (const section of intelligence?.sections ?? []) {
    const kind = kindFor(section.code + ' ' + (section.title ?? ''), 'CONTEXT');
    hints.push(...section.evidence.map((span) => ({ text: span.text, kind })));
  }
  // Extraction can prioritize an existing span, never create a new source fact.
  for (const hint of hints) {
    if (!hint.text.trim()) continue;
    const start = original.indexOf(hint.text.replace(/\r\n?/g, '\n'));
    if (start < 0) continue;
    appendSpans(
      document,
      'resume',
      'rawText',
      original,
      sanitized,
      start,
      start + hint.text.replace(/\r\n?/g, '\n').length,
      hint.kind,
    );
  }
  for (const match of sanitized.matchAll(/[^\n]+/gu)) {
    const start = match.index;
    if (!match[0].trim()) continue;
    // Keep fallback lines even when a generated section could not be source-validated.
    if (
      document.units.some(
        (unit) =>
          document.spans[unit.id]!.start <= start &&
          document.spans[unit.id]!.end >= start + match[0].length,
      )
    )
      continue;
    appendSpans(
      document,
      'resume',
      'rawText',
      original,
      sanitized,
      start,
      start + match[0].length,
      kindFor(match[0], 'CONTEXT'),
    );
  }
  document.units.sort(
    (a, b) =>
      document.spans[a.id]!.start - document.spans[b.id]!.start ||
      a.id.localeCompare(b.id),
  );
  const prioritized = orderedUnits(document.units);
  const occupational = prioritized.filter(
    (unit) => unit.kind !== 'EDUCATION' && unit.kind !== 'CONTEXT',
  );
  const hasRole = occupational.some((unit) => unit.kind === 'ROLE');
  const hasWork = occupational.some(
    (unit) => unit.kind === 'RESPONSIBILITY' || unit.kind === 'PROJECT',
  );
  // Valid extracted work takes precedence over generic sections and duplicated
  // fallback paragraphs. Keep all canonical units for assessment/provenance.
  const retrievalUnits = hasRole && hasWork ? occupational : prioritized;
  document.retrievalText = retrievalUnits.map((unit) => unit.text).join('\n');
  if (!document.retrievalText.trim()) throw new RecommendationSourceError();
  return document;
}

/** Existing job-intelligence hashes used fixed field order, not canonical object order. */
export function jobIntelligenceSourceHash(
  version: RecommendationJobSource,
): string {
  return createHash('sha256')
    .update(
      JSON.stringify({
        title: version.title,
        summary: version.summary,
        description: version.description,
        responsibilities: version.responsibilities,
        requirements: version.requirements,
      }),
    )
    .digest('hex');
}

export function buildJobRecommendationEvidence(
  version: RecommendationJobSource,
  intelligenceRun?: {
    status: string;
    sourceHash: string;
    rawOutput: unknown;
  } | null,
): RecommendationEvidenceDocument {
  const document = emptyDocument(
    recommendationHash({
      title: version.title,
      summary: version.summary,
      description: version.description,
      responsibilities: version.responsibilities,
      requirements: version.requirements,
    }),
  );
  const fields = [
    'title',
    'responsibilities',
    'summary',
    'requirements',
    'description',
  ] as const;
  for (const field of fields) {
    const original = (version[field] ?? '').replace(/\r\n?/g, '\n');
    const sanitized = sanitizeRecommendationText(original);
    let excludedSection = false;
    for (const match of sanitized.matchAll(/[^\n]+/gu)) {
      if (
        /^(?:benefits?|phúc lợi|quyền lợi|about (?:us|the company)|về công ty|liên hệ|contact)\s*:?/iu.test(
          match[0].trim(),
        )
      ) {
        excludedSection = true;
        continue;
      }
      if (
        /^(?:responsibilities|requirements|job description|what you.ll do|mô tả công việc|yêu cầu|nhiệm vụ)\s*:?/iu.test(
          match[0].trim(),
        )
      )
        excludedSection = false;
      if (excludedSection) continue;
      appendSpans(
        document,
        'job',
        field,
        original,
        sanitized,
        match.index,
        match.index + match[0].length,
        field === 'title'
          ? 'ROLE'
          : field === 'responsibilities' || field === 'description'
            ? 'RESPONSIBILITY'
            : kindFor(match[0], 'CONTEXT'),
      );
    }
  }
  const required =
    /\b(?:must|required|mandatory|essential)\b|bắt buộc|yêu cầu|cần có/iu;
  const preferred =
    /\b(?:preferred|preferable|nice.to.have|advantage|plus)\b|ưu tiên|lợi thế/iu;
  const adoptRequirement = (
    unit: RecommendationEvidenceUnit,
    kind: RecommendationRequirementUnit['kind'],
    explicitPriority?: unknown,
  ) => {
    if (document.requirements.some((item) => item.jobUnitId === unit.id))
      return;
    let priority: RecommendationRequirementPriority = preferred.test(unit.text)
      ? 'PREFERRED'
      : required.test(unit.text)
        ? 'REQUIRED'
        : 'UNSPECIFIED';
    if (explicitPriority === 'REQUIRED' || explicitPriority === 'PREFERRED')
      priority = explicitPriority;
    document.requirements.push({
      id: `requirement:${unit.id}`,
      kind,
      text: unit.text,
      priority,
      jobUnitId: unit.id,
    });
  };
  if (
    intelligenceRun?.status === 'SUCCEEDED' &&
    intelligenceRun.sourceHash === jobIntelligenceSourceHash(version)
  ) {
    const output = intelligenceRun.rawOutput;
    if (
      output !== null &&
      typeof output === 'object' &&
      !Array.isArray(output)
    ) {
      const data = output as Record<string, unknown>;
      const extracted = [
        ...(Array.isArray(data.skills)
          ? data.skills.map((value) => ({ value, kind: 'SKILL' as const }))
          : []),
        { value: data.experience, kind: 'EXPERIENCE' as const },
        { value: data.education, kind: 'EDUCATION' as const },
        ...(Array.isArray(data.textRequirements)
          ? data.textRequirements.map((value) => ({
              value,
              kind: 'OTHER' as const,
            }))
          : []),
      ];
      for (const { value, kind } of extracted) {
        if (value === null || typeof value !== 'object' || Array.isArray(value))
          continue;
        const record = value as Record<string, unknown>;
        const evidence = record.evidence as
          { sourceField?: unknown; text?: unknown } | undefined;
        if (
          typeof evidence?.text !== 'string' ||
          typeof evidence.sourceField !== 'string'
        )
          continue;
        const field = evidence.sourceField.toLowerCase();
        const unit = document.units.find(
          (item) =>
            item.sourceField === field &&
            item.text.includes(evidence.text as string),
        );
        if (unit) adoptRequirement(unit, kind, record.priority);
      }
    }
  }
  for (const unit of document.units.filter(
    (item) => item.sourceField === 'requirements',
  )) {
    const kind = /experience|kinh nghiệm/iu.test(unit.text)
      ? 'EXPERIENCE'
      : /degree|bachelor|master|education|bằng|tốt nghiệp/iu.test(unit.text)
        ? 'EDUCATION'
        : 'OTHER';
    adoptRequirement(unit, kind);
  }
  document.retrievalText = document.units.map((unit) => unit.text).join('\n');
  return document;
}

const UNIT_PRIORITY: Record<RecommendationEvidenceUnit['kind'], number> = {
  ROLE: 0,
  RESPONSIBILITY: 1,
  PROJECT: 2,
  SKILL: 3,
  EXPERIENCE: 4,
  EDUCATION: 5,
  CONTEXT: 6,
};
function orderedUnits(
  units: RecommendationEvidenceUnit[],
): RecommendationEvidenceUnit[] {
  return units
    .map((unit, index) => ({ unit, index }))
    .sort(
      (a, b) =>
        UNIT_PRIORITY[a.unit.kind] - UNIT_PRIORITY[b.unit.kind] ||
        a.index - b.index,
    )
    .map(({ unit }) => unit);
}

export function buildRecommendationPairRequest(
  resumeParseRunId: string,
  jobVersionId: string,
  resume: RecommendationEvidenceDocument,
  job: RecommendationEvidenceDocument,
): RecommendationPairAssessmentRequest {
  const priorities: Record<RecommendationRequirementPriority, number> = {
    REQUIRED: 0,
    PREFERRED: 1,
    UNSPECIFIED: 2,
  };
  const requirements = job.requirements
    .map((unit, index) => ({ unit, index }))
    .sort(
      (a, b) =>
        priorities[a.unit.priority] - priorities[b.unit.priority] ||
        a.index - b.index,
    )
    .slice(0, 8)
    .map(({ unit }) => unit);
  const backingIds = new Set(requirements.map((item) => item.jobUnitId));
  const backing = job.units.filter((unit) => backingIds.has(unit.id));
  const rest = orderedUnits(
    job.units.filter(
      (unit) => !backingIds.has(unit.id) && unit.sourceField !== 'requirements',
    ),
  );
  const jobEvidence = [...backing, ...rest.slice(0, 32 - backing.length)];
  const body = {
    version: '1' as const,
    resumeParseRunId,
    jobVersionId,
    resumeEvidence: orderedUnits(resume.units).slice(0, 64),
    jobEvidence,
    requirements,
    sourceCoverage: {
      totalResumeUnits: resume.units.length,
      totalJobUnits: job.units.length,
      totalRequirements: job.requirements.length,
    },
  };
  return { ...body, inputHash: recommendationHash(body) };
}

export function validateRecommendationSourceQuote(
  document: RecommendationEvidenceDocument,
  unitId: string,
  quote: string,
): boolean {
  const span = document.spans[unitId];
  if (!span || !quote.trim()) return false;
  let index = span.sanitized.indexOf(quote);
  while (index >= 0) {
    if (span.original.slice(index, index + quote.length) === quote) return true;
    index = span.sanitized.indexOf(quote, index + 1);
  }
  return false;
}
