import fs from 'node:fs';
import { canonicalProvince, fold } from './provinces.js';
import path from 'node:path';

import { log } from '../log.js';
import { contentHash, ensureMarketDirs, PATHS } from '../paths.js';
import type { AssetRecord } from './engine.js';
import {
  mapEducationDegree,
  mapEmploymentType,
  mapSeniority,
  mapWorkplaceType,
  parseCompanySize,
  parseExperience,
  parseManagementExperience,
  parseOpenings,
  parseSalary,
  parseSalaryBasis,
  splitRequirementChips,
} from './mappers.js';
import {
  SCHEMA_VERSION,
  SOURCE,
  isRawCompanyV2,
  isRawJobV2,
  type BenefitKind,
  type CategoryPath,
  type NormalizedAsset,
  type NormalizedCompanyV2,
  type NormalizedJobV2,
  type NormalizedLocation,
  type RawCompanyV2,
  type RawJobV2,
} from './schema.js';
import { slugifyName } from './slug.js';
import { atomicWriteJson } from './storage.js';
import { displayText, normalizedKey } from './text.js';

export const JOBS_PER_SHARD = 2000;

const MIME_EXTENSION = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const;

function nonEmpty(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text ? text : null;
}

/** One element per non-empty trimmed line; same rule as `splitLines` in apps/api/src/common/utils/lines.ts. */
export function splitLines(value: string | null | undefined): string[] {
  if (!value) return [];
  return value
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== '');
}

function validDate(value: string | null): string | null {
  return value && !Number.isNaN(Date.parse(value)) ? value : null;
}

function countryOrNull(value: string | null | undefined): string | null {
  const text = value?.trim();
  return text && /^[A-Za-z]{2}$/.test(text) ? text.toUpperCase() : null;
}

function resolveRegion(text: string | null): { region: string | null; foreign: boolean } {
  const province = canonicalProvince(text);
  if (province) return { region: province.name, foreign: province.isForeign };
  return { region: text, foreign: false };
}

/**
 * Locations feed the public location filter and facet (which group by
 * COALESCE(city, region, display_name)), so `region` is always the current
 * TopCV province and `city` stays null; the ward is kept in `ward`.
 */
export function buildLocations(raw: RawJobV2): NormalizedLocation[] {
  const lines = raw.addressLines.map((line) => line.trim()).filter(Boolean);
  if (lines.length === 0) {
    const header = nonEmpty(raw.locationHeader);
    if (!header) return [];
    const { region, foreign } = resolveRegion(header);
    return [
      {
        displayName: region ?? header,
        city: null,
        region,
        countryCode: foreign ? null : 'VN',
        streetAddress: null,
        ward: null,
        postalCode: null,
        addressText: null,
      },
    ];
  }
  const ld = raw.ldAddress;
  return lines.map((line) => {
    const colon = line.indexOf(':');
    let rawRegion: string | null = null;
    let addressText = line;
    if (colon >= 0) {
      rawRegion =
        line
          .slice(0, colon)
          .replace(/\s*\(mới\)\s*$/i, '')
          .trim() || null;
      addressText = line.slice(colon + 1).trim() || line;
    }
    let { region, foreign } = resolveRegion(rawRegion);
    if (region == null) ({ region, foreign } = resolveRegion(nonEmpty(ld?.region)));
    const ldRegion = canonicalProvince(ld?.region)?.name ?? nonEmpty(ld?.region);
    const sameRegion = region != null && ldRegion != null && fold(ldRegion) === fold(region);
    return {
      displayName: region ?? line.slice(0, 120),
      city: null,
      region,
      countryCode:
        sameRegion && ld
          ? (countryOrNull(ld.country) ?? (foreign ? null : 'VN'))
          : foreign
            ? null
            : 'VN',
      streetAddress: sameRegion && ld ? nonEmpty(ld.street) : null,
      ward: sameRegion && ld ? nonEmpty(ld.locality) : null,
      postalCode: sameRegion && ld ? nonEmpty(ld.postalCode) : null,
      addressText,
    };
  });
}

function uniqueLabels(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of values) {
    const name = displayText(value);
    const key = normalizedKey(name);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

function uniquePaths(paths: readonly CategoryPath[]): CategoryPath[] {
  const seen = new Set<string>();
  const out: CategoryPath[] = [];
  for (const p of paths) {
    const key = `${p.l1}/${p.l2 ?? ''}/${p.l3 ?? ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ l1: p.l1, l2: p.l2, l3: p.l3 });
  }
  return out;
}

export function normalizeJob(raw: RawJobV2): NormalizedJobV2 | { rejected: 'MISSING_DESCRIPTION' } {
  const description = nonEmpty(raw.description);
  if (!description) return { rejected: 'MISSING_DESCRIPTION' };

  const salary = parseSalary(raw.salaryLd, raw.salaryText);
  let salaryMin = salary.min;
  let salaryMax = salary.max;
  if (salaryMin != null && salaryMax != null && salaryMax < salaryMin) {
    [salaryMin, salaryMax] = [salaryMax, salaryMin];
  }
  const currency = salary.currency?.trim().toUpperCase() ?? null;
  const experience = parseExperience(raw.experienceMonthsLd, raw.experienceLabel);
  const seniority = mapSeniority(nonEmpty(raw.seniorityLabel));
  const chips = splitRequirementChips(raw.requirementChips);
  let ageMin = chips.ageMin;
  let ageMax = chips.ageMax;
  if (ageMin != null && ageMax != null && ageMax < ageMin) [ageMin, ageMax] = [ageMax, ageMin];

  const skills: Array<{ name: string; isRequired: boolean }> = [];
  const seenSkills = new Set<string>();
  const addSkills = (names: readonly string[], isRequired: boolean) => {
    for (const value of names) {
      const name = displayText(value);
      const key = normalizedKey(name);
      if (!key || seenSkills.has(key)) continue;
      seenSkills.add(key);
      skills.push({ name, isRequired });
    }
  };
  addSkills(raw.skillsRequired, true);
  addSkills(raw.skillsPreferred, false);
  addSkills(raw.skillsLd, true);

  const benefitTags: Array<{ name: string; kind: BenefitKind }> = [];
  const seenBenefits = new Set<string>();
  const addBenefits = (names: readonly string[], kind: BenefitKind) => {
    for (const value of names) {
      const name = displayText(value);
      const key = `${kind}:${normalizedKey(name)}`;
      if (!name || seenBenefits.has(key)) continue;
      seenBenefits.add(key);
      benefitTags.push({ name, kind });
    }
  };
  addBenefits(raw.welfareTags, 'WELFARE');
  addBenefits(raw.allowanceTags, 'ALLOWANCE');
  addBenefits(raw.supportTags, 'SUPPORT');

  const body: Omit<NormalizedJobV2, 'sourceHash'> = {
    schemaVersion: SCHEMA_VERSION,
    source: SOURCE,
    externalJobId: raw.externalJobId,
    externalCompanyId: raw.externalCompanyId,
    sourceUrl: raw.sourceUrl,
    crawledAt: raw.crawledAt,
    slugBase: slugifyName(raw.title, 80),
    title: raw.title.trim(),
    description,
    requirements: splitLines(raw.requirements),
    benefits: splitLines(raw.benefits),
    employmentType: mapEmploymentType(raw.employmentTypeLd, raw.employmentTypeLabel),
    workplaceType: mapWorkplaceType(raw.workplaceLabel, raw.employmentTypeLabel),
    experienceMinMonths: experience.min,
    experienceMaxMonths:
      experience.min != null && experience.max != null && experience.max < experience.min
        ? null
        : experience.max,
    educationMinDegree: mapEducationDegree(raw.educationLabel),
    seniorityLevel: seniority.level,
    seniorityLabel: seniority.label,
    openings: parseOpenings(raw.openingsLabel, raw.openingsLd),
    genderRequirement: chips.gender,
    ageMin,
    ageMax,
    requirementTags: chips.tags,
    managementExperienceMonths: parseManagementExperience(raw.managementExperienceLabel),
    salaryMin,
    salaryMax,
    salaryCurrency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    salaryNegotiable: salary.negotiable,
    salaryPeriod: salary.period,
    salaryBasis: parseSalaryBasis(raw.benefits),
    workingTime: splitLines(raw.workingTime),
    howToApply: splitLines(raw.howToApply),
    postedAt: validDate(raw.postedAt),
    deadline: validDate(raw.deadline),
    locations: buildLocations(raw),
    categoryPaths: uniquePaths(raw.categoryPaths),
    industries: uniqueLabels(raw.industryKnowledge),
    skills,
    benefitTags,
  };
  const { crawledAt: _crawledAt, ...hashable } = body;
  return { ...body, sourceHash: contentHash(hashable) };
}

export function toNormalizedAsset(record: AssetRecord | undefined): NormalizedAsset | null {
  if (
    !record ||
    record.status !== 'OK' ||
    !record.path ||
    !record.mimeType ||
    record.sizeBytes == null ||
    !record.sha256
  ) {
    return null;
  }
  const file = path.resolve(record.path);
  if (!fs.existsSync(file)) return null;
  return {
    path: file,
    mimeType: record.mimeType,
    sizeBytes: record.sizeBytes,
    sha256: record.sha256,
    extension: MIME_EXTENSION[record.mimeType],
  };
}

export function normalizeCompany(
  raw: RawCompanyV2,
  assets: { logo: NormalizedAsset | null; cover: NormalizedAsset | null },
): NormalizedCompanyV2 {
  const size = raw.size ?? parseCompanySize(raw.sizeText);
  const body: Omit<NormalizedCompanyV2, 'sourceHash'> = {
    schemaVersion: SCHEMA_VERSION,
    source: SOURCE,
    externalCompanyId: raw.externalCompanyId,
    sourceUrl: raw.sourceUrl,
    crawledAt: raw.crawledAt,
    slugBase: slugifyName(raw.name, 100),
    name: raw.name.trim(),
    description: nonEmpty(raw.description),
    websiteUrl: nonEmpty(raw.websiteUrl),
    headquartersAddress: nonEmpty(raw.address),
    companySizeMin: size.min,
    companySizeMax: size.max,
    industries: uniqueLabels(raw.industries),
    logoSourceUrl: nonEmpty(raw.logoUrl),
    logo: assets.logo,
    cover: assets.cover,
  };
  const { crawledAt: _crawledAt, ...hashable } = body;
  return { ...body, sourceHash: contentHash(hashable) };
}

/** Read-only last-wins replay of a `{"k":key,"v":value}` state file (safe next to a running crawl). */
export function readJsonlMap<V>(file: string): Map<string, V> {
  const map = new Map<string, V>();
  if (!fs.existsSync(file)) return map;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try {
      const parsed = JSON.parse(line) as { k?: unknown; v?: V };
      if (typeof parsed.k === 'string') map.set(parsed.k, parsed.v as V);
    } catch {
      // torn trailing line
    }
  }
  return map;
}

export interface NormalizeReport {
  generatedAt: string;
  raw: { jobs: number; companies: number };
  valid: { jobs: number; companies: number };
  invalid: { jobs: number; companies: number };
  rejected: Record<string, number>;
  missingCompany: number;
  fieldCounts: { jobs: Record<string, number>; companies: Record<string, number> };
  unmapped: Record<
    'seniorityLabel' | 'educationLabel' | 'workplaceLabel' | 'employmentTypeLabel' | 'region',
    Array<{ label: string; count: number }>
  >;
  unknownCategoryIds: Array<{ id: number; count: number }>;
  outputs: { companies: number; jobs: number; jobShards: number };
}

function countFields(record: object, into: Record<string, number>): void {
  for (const [key, value] of Object.entries(record)) {
    const present =
      value != null &&
      value !== '' &&
      value !== false &&
      !(Array.isArray(value) && value.length === 0);
    if (present) into[key] = (into[key] ?? 0) + 1;
  }
}

function top(tally: Map<string, number>, limit = 50): Array<{ label: string; count: number }> {
  return [...tally]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, limit)
    .map(([label, count]) => ({ label, count }));
}

function listRawFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .map((name) => path.join(dir, name));
}

function readJsonFile(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return undefined;
  }
}

function knownCategoryIds(): Set<number> | null {
  if (!fs.existsSync(PATHS.categories)) return null;
  const json = readJsonFile(PATHS.categories) as
    { data?: { list_categories?: Array<{ id: number }> } } | undefined;
  const list = json?.data?.list_categories;
  return Array.isArray(list) ? new Set(list.map((node) => node.id)) : null;
}

export function removeNormalizedOutputs(dir: string): void {
  if (!fs.existsSync(dir)) return;
  for (const name of fs.readdirSync(dir)) {
    if (name === 'companies.ndjson' || /^jobs-\d{5}\.ndjson$/.test(name)) {
      fs.rmSync(path.join(dir, name), { force: true });
    }
  }
}

/**
 * Normalize every raw company/job snapshot into `normalized/`. Output is staged in a temp
 * directory and swapped in only after everything was written.
 */
export function runNormalize(): NormalizeReport {
  ensureMarketDirs();
  const stage = path.join(PATHS.normalized, `.stage-${process.pid}`);
  fs.rmSync(stage, { recursive: true, force: true });
  fs.mkdirSync(stage, { recursive: true });

  const assets = readJsonlMap<AssetRecord>(path.join(PATHS.stateDir, 'assets.jsonl'));
  const categoryIds = knownCategoryIds();
  const unknownCategories = new Map<number, number>();
  const unmapped = {
    seniorityLabel: new Map<string, number>(),
    educationLabel: new Map<string, number>(),
    workplaceLabel: new Map<string, number>(),
    employmentTypeLabel: new Map<string, number>(),
    region: new Map<string, number>(),
  };
  const bump = (tally: Map<string, number>, label: string | null) => {
    const text = label?.trim();
    if (text) tally.set(text, (tally.get(text) ?? 0) + 1);
  };

  const report: NormalizeReport = {
    generatedAt: new Date().toISOString(),
    raw: { jobs: 0, companies: 0 },
    valid: { jobs: 0, companies: 0 },
    invalid: { jobs: 0, companies: 0 },
    rejected: {},
    missingCompany: 0,
    fieldCounts: { jobs: {}, companies: {} },
    unmapped: {
      seniorityLabel: [],
      educationLabel: [],
      workplaceLabel: [],
      employmentTypeLabel: [],
      region: [],
    },
    unknownCategoryIds: [],
    outputs: { companies: 0, jobs: 0, jobShards: 0 },
  };

  // Companies first: a job is only normalized when its company snapshot exists.
  const companyIds = new Set<string>();
  const companiesFd = fs.openSync(path.join(stage, 'companies.ndjson'), 'w');
  try {
    for (const file of listRawFiles(PATHS.rawCompanies)) {
      report.raw.companies += 1;
      const raw = readJsonFile(file);
      if (!isRawCompanyV2(raw)) {
        report.invalid.companies += 1;
        continue;
      }
      const normalized = normalizeCompany(raw, {
        logo: toNormalizedAsset(assets.get(`${raw.externalCompanyId}:logo`)),
        cover: toNormalizedAsset(assets.get(`${raw.externalCompanyId}:cover`)),
      });
      companyIds.add(raw.externalCompanyId);
      report.valid.companies += 1;
      countFields(normalized, report.fieldCounts.companies);
      fs.writeSync(companiesFd, `${JSON.stringify(normalized)}\n`);
      report.outputs.companies += 1;
    }
  } finally {
    fs.closeSync(companiesFd);
  }

  let shardFd: number | null = null;
  let inShard = 0;
  const closeShard = () => {
    if (shardFd != null) fs.closeSync(shardFd);
    shardFd = null;
  };
  try {
    for (const file of listRawFiles(PATHS.rawJobs)) {
      report.raw.jobs += 1;
      const raw = readJsonFile(file);
      if (!isRawJobV2(raw)) {
        report.invalid.jobs += 1;
        continue;
      }
      if (!companyIds.has(raw.externalCompanyId)) {
        report.missingCompany += 1;
        continue;
      }
      const normalized = normalizeJob(raw);
      if ('rejected' in normalized) {
        report.rejected[normalized.rejected] = (report.rejected[normalized.rejected] ?? 0) + 1;
        continue;
      }
      report.valid.jobs += 1;
      countFields(normalized, report.fieldCounts.jobs);
      if (normalized.seniorityLevel == null) bump(unmapped.seniorityLabel, raw.seniorityLabel);
      if (normalized.educationMinDegree == null) bump(unmapped.educationLabel, raw.educationLabel);
      if (normalized.workplaceType == null) bump(unmapped.workplaceLabel, raw.workplaceLabel);
      if (normalized.employmentType == null) {
        bump(unmapped.employmentTypeLabel, raw.employmentTypeLabel);
      }
      for (const loc of normalized.locations) {
        if (loc.region != null && canonicalProvince(loc.region) == null)
          bump(unmapped.region, loc.region);
      }
      if (categoryIds) {
        for (const p of normalized.categoryPaths) {
          for (const id of [p.l1, p.l2, p.l3]) {
            if (id != null && !categoryIds.has(id)) {
              unknownCategories.set(id, (unknownCategories.get(id) ?? 0) + 1);
            }
          }
        }
      }
      if (shardFd == null || inShard >= JOBS_PER_SHARD) {
        closeShard();
        report.outputs.jobShards += 1;
        shardFd = fs.openSync(
          path.join(stage, `jobs-${String(report.outputs.jobShards).padStart(5, '0')}.ndjson`),
          'w',
        );
        inShard = 0;
      }
      fs.writeSync(shardFd, `${JSON.stringify(normalized)}\n`);
      inShard += 1;
      report.outputs.jobs += 1;
    }
  } finally {
    closeShard();
  }

  report.unmapped = {
    seniorityLabel: top(unmapped.seniorityLabel),
    educationLabel: top(unmapped.educationLabel),
    workplaceLabel: top(unmapped.workplaceLabel),
    employmentTypeLabel: top(unmapped.employmentTypeLabel),
    region: top(unmapped.region),
  };
  report.unknownCategoryIds = [...unknownCategories]
    .sort((a, b) => b[1] - a[1] || a[0] - b[0])
    .slice(0, 50)
    .map(([id, count]) => ({ id, count }));

  removeNormalizedOutputs(PATHS.normalized);
  for (const name of fs.readdirSync(stage)) {
    fs.renameSync(path.join(stage, name), path.join(PATHS.normalized, name));
  }
  fs.rmSync(stage, { recursive: true, force: true });

  const reportFile = path.join(
    PATHS.reports,
    `normalize-${report.generatedAt.replace(/[:.]/g, '-')}.json`,
  );
  atomicWriteJson(reportFile, report);
  log(
    'ok',
    `Normalized companies=${report.outputs.companies} jobs=${report.outputs.jobs} shards=${report.outputs.jobShards} ` +
      `invalid=${report.invalid.jobs + report.invalid.companies} missingCompany=${report.missingCompany} ` +
      `rejected=${Object.values(report.rejected).reduce((a, b) => a + b, 0)} report=${reportFile}`,
  );
  return report;
}
