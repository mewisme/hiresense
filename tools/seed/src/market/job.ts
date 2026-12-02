import { blockText, inlineText, parseHtml } from './dom.js';
import { originalAssetUrl, parseWorkingTime, skillNames } from './mappers.js';
import { scrubPii } from './pii.js';
import { SCHEMA_VERSION, SOURCE, type CategoryPath, type RawJobV2 } from './schema.js';
import { companyIdFromUrl, jobIdFromUrl, stripQuery } from './topcv-urls.js';

type Json = Record<string, unknown>;

function isRecord(value: unknown): value is Json {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function str(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

function hasType(node: Json, type: string): boolean {
  const t = node['@type'];
  return Array.isArray(t) ? t.includes(type) : t === type;
}

function findJobPosting(doc: Document): Json | null {
  for (const script of Array.from(doc.querySelectorAll('script[type="application/ld+json"]'))) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(script.textContent ?? '');
    } catch {
      continue;
    }
    const candidates: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    for (const c of [...candidates]) {
      if (isRecord(c) && Array.isArray(c['@graph'])) candidates.push(...(c['@graph'] as unknown[]));
    }
    for (const c of candidates) {
      if (isRecord(c) && hasType(c, 'JobPosting')) return c;
    }
  }
  return null;
}

/**
 * TopCV titles a job page in the language of the posting, so every label the
 * extractor reads exists in a Vietnamese and an English form.
 */
const SECTION_TITLES = {
  description: ['Mô tả công việc', 'Job Description'],
  requirements: ['Yêu cầu ứng viên', 'Candidate Requirements'],
  benefits: ['Quyền lợi ứng viên', 'Benefits'],
  compensation: ['Thu nhập', 'Compensation & Earnings'],
} as const;
const ADDRESS_LOCATION = ['Địa điểm làm việc', 'Location'];
const ADDRESS_WORKING_TIME = ['Thời gian làm việc', 'Work Schedule'];
const ADDRESS_HOW_TO_APPLY = ['Cách thức ứng tuyển', 'How to Apply'];
const CHIP_GROUPS = ['Yêu cầu', 'Requirements'];

function pick(map: Map<string, string>, keys: readonly string[]): string | undefined {
  for (const key of keys) {
    const value = map.get(key);
    if (value) return value;
  }
  return undefined;
}

function sectionBody(doc: Document, headings: readonly string[]): Element | null {
  for (const h2 of Array.from(
    doc.querySelectorAll('h2.box-job-information-detail-item__title--title'),
  )) {
    const title = inlineText(h2);
    if (!title || !headings.includes(title)) continue;
    const section = h2.closest('.box-job-information-detail-item');
    if (!section) continue;
    for (const child of Array.from(section.children)) {
      if (child.contains(h2)) continue;
      if (child.matches('.required-tags, .box-job-information-address-and-time-list')) continue;
      return child;
    }
  }
  return null;
}

function sectionText(doc: Document, headings: readonly string[]): string | null {
  const text = blockText(sectionBody(doc, headings));
  return text ? scrubPii(text).trim() || null : null;
}

function joinSections(...parts: Array<string | null>): string | null {
  const text = parts.filter((p): p is string => Boolean(p)).join('\n\n');
  return text || null;
}

function labelMap(
  doc: Document,
  itemSelector: string,
  titleSelector: string,
  valueSelector: string,
  value: (el: Element | null) => string | null,
): Map<string, string> {
  const out = new Map<string, string>();
  for (const item of Array.from(doc.querySelectorAll(itemSelector))) {
    const title = inlineText(item.querySelector(titleSelector))?.replace(/:$/, '').trim();
    const text = value(item.querySelector(valueSelector));
    if (title && text && !out.has(title)) out.set(title, text);
  }
  return out;
}

function listField(map: Map<string, string>, key: string): string[] {
  const value = map.get(key);
  return value ? skillNames(value) : [];
}

function parseCategoryPaths(doc: Document): CategoryPath[] {
  const all: CategoryPath[] = [];
  for (const a of Array.from(doc.querySelectorAll('a.box-category-tag'))) {
    const href = a.getAttribute('href');
    if (!href) continue;
    const m = stripQuery(href).match(/-cr(\d+)(?:cb(\d+))?(?:cl(\d+))?$/);
    if (!m) continue;
    all.push({
      l1: Number(m[1]),
      l2: m[2] != null ? Number(m[2]) : null,
      l3: m[3] != null ? Number(m[3]) : null,
    });
  }
  let kept = all.filter((p) => p.l3 != null);
  if (kept.length === 0) {
    const deepest = new Map<number, CategoryPath>();
    for (const p of all) {
      const current = deepest.get(p.l1);
      const depth = (x: CategoryPath) => (x.l3 != null ? 3 : x.l2 != null ? 2 : 1);
      if (!current || depth(p) > depth(current)) deepest.set(p.l1, p);
    }
    kept = [...deepest.values()];
  }
  const seen = new Set<string>();
  return kept.filter((p) => {
    const key = `${p.l1}/${p.l2}/${p.l3}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function dedupeLines(text: string | null): string | null {
  if (!text) return null;
  const seen = new Set<string>();
  const lines = text.split('\n').filter((line) => {
    if (seen.has(line)) return false;
    seen.add(line);
    return true;
  });
  return lines.join('\n') || null;
}

/** Company page URL: /cong-ty/ pages lose their tracking query, brand pages keep the ?id= that identifies them. */
function companyProfileUrl(sameAs: string | null, companyId: string, finalUrl: string): string {
  if (sameAs && /\/cong-ty\/[^/]+\/\d+\.html/.test(sameAs)) return stripQuery(sameAs);
  if (sameAs && companyIdFromUrl(sameAs) === companyId) return sameAs;
  return `${new URL(finalUrl).origin}/cong-ty/x/${companyId}.html`;
}

function deadlineFromHeader(label: string | undefined): string | null {
  const m = label?.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}T23:59:59+07:00`;
}

export function extractJobPage(
  html: string,
  finalUrl: string,
  expectedJobId: string,
  crawledAt: string = new Date().toISOString(),
): RawJobV2 | { removed: true } {
  const doc = parseHtml(html);
  const ld = findJobPosting(doc);
  if (!ld || jobIdFromUrl(finalUrl) !== expectedJobId) return { removed: true };

  const title = str(ld.title);
  if (!title) throw new Error('PARSE_FAILED: job posting has no title');

  const org = isRecord(ld.hiringOrganization) ? ld.hiringOrganization : {};
  const sameAs = str(org.sameAs);
  const identifierValue = isRecord(ld.identifier) ? str(ld.identifier.value) : null;
  const companyId = (sameAs ? companyIdFromUrl(sameAs) : null) ?? identifierValue;
  if (!companyId) {
    throw new Error(
      'PARSE_FAILED: job posting has no company id (hiringOrganization.sameAs / identifier)',
    );
  }

  const description = sectionText(doc, SECTION_TITLES.description);
  if (!description) throw new Error('PARSE_FAILED: job has no description section');

  const header = labelMap(
    doc,
    '.list-info__content',
    '.list-info__content__title',
    '.list-info__content__desc',
    inlineText,
  );
  const general = labelMap(
    doc,
    '.box-job-information-general-info-list__item',
    '[class*=content-title]',
    '[class*=content-desc]',
    inlineText,
  );
  const addressTime = labelMap(
    doc,
    '.box-job-information-address-and-time-list__item',
    '[class*=item--title]',
    '[class*=item--content]',
    blockText,
  );
  const required = labelMap(doc, '.required-tag', '[class*=title]', '[class*=desc]', inlineText);

  const requirementChips: string[] = [];
  for (const group of Array.from(doc.querySelectorAll('.job-tags__group'))) {
    if (
      !CHIP_GROUPS.includes(
        inlineText(group.querySelector('.job-tags__group-name'))?.replace(/:$/, '') ?? '',
      )
    ) {
      continue;
    }
    for (const a of Array.from(group.querySelectorAll('a.item'))) {
      const chip = inlineText(a);
      if (chip && !requirementChips.includes(chip)) requirementChips.push(chip);
    }
  }

  const address =
    isRecord(ld.jobLocation) && isRecord(ld.jobLocation.address) ? ld.jobLocation.address : null;
  const salary = isRecord(ld.baseSalary) ? ld.baseSalary : null;
  const salaryValue = salary && isRecord(salary.value) ? salary.value : null;
  const salaryScalar = salary ? salary.value : null;
  let salaryMin = salaryValue ? num(salaryValue.minValue) : null;
  let salaryMax = salaryValue ? num(salaryValue.maxValue) : null;
  if (salaryMin == null && salaryMax == null) {
    const single = salaryValue ? num(salaryValue.value) : num(salaryScalar);
    if (single != null) {
      salaryMin = single;
      salaryMax = single;
    }
  }
  const salaryTextValue =
    salaryValue && typeof salaryValue.value === 'string' && num(salaryValue.value) == null
      ? str(salaryValue.value)
      : typeof salaryScalar === 'string' && num(salaryScalar) == null
        ? str(salaryScalar)
        : null;

  const experience = isRecord(ld.experienceRequirements) ? ld.experienceRequirements : null;
  const employmentLd = Array.isArray(ld.employmentType)
    ? str(ld.employmentType[0])
    : str(ld.employmentType);
  const skillsRaw = Array.isArray(ld.skills) ? ld.skills.join(',') : (str(ld.skills) ?? '');
  const skillsLd = skillsRaw
    .split(/[,;|]/)
    .map((s) => s.trim())
    .filter(Boolean);

  const workingTimeText = dedupeLines(pick(addressTime, ADDRESS_WORKING_TIME) ?? null);
  const howToApply = pick(addressTime, ADDRESS_HOW_TO_APPLY);
  const addressLines = (pick(addressTime, ADDRESS_LOCATION) ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const canonical = doc.querySelector('link[rel="canonical"]')?.getAttribute('href');

  return {
    schemaVersion: SCHEMA_VERSION,
    source: SOURCE,
    externalJobId: expectedJobId,
    sourceUrl: canonical ? stripQuery(canonical) : stripQuery(finalUrl),
    crawledAt,
    title,
    companyName: str(org.name) ?? str(isRecord(ld.identifier) ? ld.identifier.name : null) ?? '',
    externalCompanyId: companyId,
    companyProfileUrl: companyProfileUrl(sameAs, companyId, finalUrl),
    companyLogoUrl: str(org.logo) ? originalAssetUrl(str(org.logo)!) : null,
    postedAt: str(ld.datePosted),
    deadline: str(ld.validThrough) ?? deadlineFromHeader(header.get('Hạn ứng tuyển')),
    salaryText: inlineText(doc.querySelector('.box-header-job__salary--title')),
    salaryLd: salary
      ? {
          min: salaryMin,
          max: salaryMax,
          currency: str(salary.currency),
          period: salaryValue ? str(salaryValue.unitText) : null,
          textValue: salaryTextValue,
        }
      : null,
    experienceLabel: header.get('Kinh nghiệm') ?? null,
    experienceMonthsLd: experience ? num(experience.monthsOfExperience) : null,
    managementExperienceLabel: general.get('Kinh nghiệm quản lý') ?? null,
    locationHeader: header.get('Địa điểm') ?? null,
    addressLines,
    ldAddress: address
      ? {
          street: str(address.streetAddress),
          locality: str(address.addressLocality),
          region: str(address.addressRegion),
          postalCode: str(address.postalCode),
          country: str(address.addressCountry),
        }
      : null,
    workingTime: workingTimeText,
    workingTimeParsed: parseWorkingTime((workingTimeText ?? '').split(/\r?\n/)),
    howToApply: howToApply ?? null,
    seniorityLabel: general.get('Cấp bậc') ?? null,
    educationLabel: general.get('Học vấn') ?? null,
    openingsLabel: general.get('Số lượng tuyển') ?? null,
    openingsLd: num(ld.totalJobOpenings),
    workplaceLabel: general.get('Hình thức làm việc') ?? null,
    employmentTypeLabel: general.get('Loại hình làm việc') ?? null,
    employmentTypeLd: employmentLd,
    requirementChips,
    skillsRequired: listField(required, 'Kỹ năng cần có'),
    skillsPreferred: listField(required, 'Kỹ năng nên có'),
    skillsLd,
    industryKnowledge: listField(required, 'Kiến thức ngành'),
    welfareTags: listField(required, 'Phúc lợi'),
    allowanceTags: listField(required, 'Phụ cấp'),
    supportTags: listField(required, 'Hỗ trợ'),
    categoryPaths: parseCategoryPaths(doc),
    description,
    requirements: sectionText(doc, SECTION_TITLES.requirements),
    benefits: joinSections(
      sectionText(doc, SECTION_TITLES.compensation),
      sectionText(doc, SECTION_TITLES.benefits),
    ),
  };
}
