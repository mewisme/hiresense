import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

import { extractCompanyPage } from '../src/market/company.js';
import { extractJobPage } from '../src/market/job.js';
import {
  buildLocations,
  normalizeCompany,
  normalizeJob,
  readJsonlMap,
  toNormalizedAsset,
} from '../src/market/normalize.js';
import type { NormalizedJobV2, RawJobV2 } from '../src/market/schema.js';
import { COMPANY_URL, fixture, JOB_URL } from './helpers.js';

const CRAWLED_AT = '2026-11-16T00:00:00.000Z';

function rawJob(): RawJobV2 {
  const result = extractJobPage(fixture('topcv-job-2271064.html'), JOB_URL, '2271064', CRAWLED_AT);
  assert.ok(!('removed' in result));
  return result;
}

function normalized(raw: RawJobV2): NormalizedJobV2 {
  const result = normalizeJob(raw);
  assert.ok(!('rejected' in result));
  return result;
}

test('normalizeJob maps the 2271064 fixture to every structured field', () => {
  const job = normalized(rawJob());
  assert.equal(job.schemaVersion, 2);
  assert.equal(job.externalJobId, '2271064');
  assert.equal(job.externalCompanyId, '245613');
  assert.equal(job.slugBase, 'truong-nhom-ban-hang-truc-tiep');
  assert.equal(job.employmentType, 'FULL_TIME');
  assert.equal(job.workplaceType, 'HYBRID');
  assert.equal(job.educationMinDegree, 'ASSOCIATE');
  assert.equal(job.seniorityLevel, 'TEAM_LEAD');
  assert.equal(job.seniorityLabel, 'Trưởng nhóm');
  assert.equal(job.openings, 1);
  assert.equal(job.genderRequirement, 'MALE');
  assert.equal(job.salaryMin, 13_000_000);
  assert.equal(job.salaryMax, 18_000_000);
  assert.equal(job.salaryCurrency, 'VND');
  assert.equal(job.salaryPeriod, 'MONTH');
  assert.equal(job.salaryNegotiable, false);
  assert.equal(job.salaryBasis, 'GROSS');
  assert.equal(job.experienceMinMonths, 24);
  assert.ok(job.benefits.some((line) => line.includes('13.000.000 – 18.000.000')));
  assert.ok(job.requirements.length > 0);
  for (const lines of [job.requirements, job.benefits, job.workingTime, job.howToApply]) {
    assert.ok(lines.every((line) => line !== '' && line === line.trim() && !/[\r\n]/.test(line)));
  }
  assert.deepEqual(job.locations, [
    {
      displayName: 'Đồng Tháp',
      city: null,
      region: 'Đồng Tháp',
      countryCode: 'VN',
      streetAddress: '205 Lê Văn Phẩm (Thành phố Mỹ Tho cũ)',
      ward: 'Phường Thới Sơn',
      postalCode: '870000',
      addressText: job.locations[0]!.addressText,
    },
  ]);
  assert.ok(job.locations[0]!.addressText?.startsWith('205 Lê Văn Phẩm'));
  assert.deepEqual(job.categoryPaths, [{ l1: 1, l2: 17, l3: 83 }]);
  assert.equal(job.industries.length, 2);
  assert.equal(job.benefitTags.filter((b) => b.kind === 'WELFARE').length, 6);
  assert.equal(job.benefitTags.filter((b) => b.kind === 'ALLOWANCE').length, 2);
  assert.equal(job.postedAt, '2026-08-27');
  assert.equal(job.deadline, '2026-09-26T23:59:59+07:00');
  assert.ok(!job.requirementTags.includes('Nam'));
  assert.ok(job.workingTime.length > 0);
  assert.ok(job.howToApply.length > 0);
});

test('normalizeJob line lists split on newlines and use [] when absent', () => {
  const job = normalized({
    ...rawJob(),
    requirements: ' Một \r\n\n  Hai\n ',
    benefits: null,
    workingTime: '   ',
    howToApply: 'A\nB',
  });
  assert.deepEqual(job.requirements, ['Một', 'Hai']);
  assert.deepEqual(job.benefits, []);
  assert.deepEqual(job.workingTime, []);
  assert.deepEqual(job.howToApply, ['A', 'B']);
  assert.equal(job.salaryBasis, null);
});

test('normalizeJob skills are deduped, required first', () => {
  const raw = {
    ...rawJob(),
    skillsRequired: ['Bán hàng', 'bán hàng ', 'Đàm phán'],
    skillsPreferred: ['Excel', 'Đàm phán'],
    skillsLd: ['EXCEL', 'Kinh doanh'],
  };
  assert.deepEqual(normalized(raw).skills, [
    { name: 'Bán hàng', isRequired: true },
    { name: 'Đàm phán', isRequired: true },
    { name: 'Excel', isRequired: false },
    { name: 'Kinh doanh', isRequired: true },
  ]);
});

test('normalizeJob handles negotiable salary', () => {
  const raw: RawJobV2 = {
    ...rawJob(),
    salaryText: 'Thoả thuận',
    salaryLd: { min: null, max: null, currency: 'VND', period: 'MONTH', textValue: 'Thoả thuận' },
  };
  const job = normalized(raw);
  assert.equal(job.salaryNegotiable, true);
  assert.equal(job.salaryMin, null);
  assert.equal(job.salaryMax, null);
});

test('normalizeJob falls back to header salary text and sanitizes ranges', () => {
  const job = normalized({
    ...rawJob(),
    salaryLd: null,
    salaryText: '6.6 - 10 triệu',
    experienceMonthsLd: null,
    experienceLabel: 'Dưới 1 năm',
    requirementChips: ['Tuổi 30 - 20'],
  });
  assert.equal(job.salaryMin, 6_600_000);
  assert.equal(job.salaryMax, 10_000_000);
  assert.equal(job.salaryCurrency, 'VND');
  assert.equal(job.experienceMinMonths, 0);
  assert.equal(job.experienceMaxMonths, 12);
  assert.equal(job.ageMin, 20);
  assert.equal(job.ageMax, 30);
});

test('normalizeJob rejects jobs without description', () => {
  assert.deepEqual(normalizeJob({ ...rawJob(), description: '  ' }), {
    rejected: 'MISSING_DESCRIPTION',
  });
  assert.deepEqual(normalizeJob({ ...rawJob(), description: null }), {
    rejected: 'MISSING_DESCRIPTION',
  });
});

test('normalizeJob hash ignores crawledAt and tracks content', () => {
  const base = rawJob();
  const a = normalized(base);
  const b = normalized({ ...base, crawledAt: '2027-01-01T00:00:00.000Z' });
  const c = normalized({ ...base, title: `${base.title} 2` });
  assert.equal(a.sourceHash, b.sourceHash);
  assert.notEqual(a.sourceHash, c.sourceHash);
  assert.match(a.sourceHash, /^[0-9a-f]{64}$/);
});

test('buildLocations handles region splits, unmatched LD and header fallback', () => {
  const base = rawJob();
  const header = buildLocations({ ...base, addressLines: [], locationHeader: 'Hà Nội' });
  assert.deepEqual(header, [
    {
      displayName: 'Hà Nội',
      city: null,
      region: 'Hà Nội',
      countryCode: 'VN',
      streetAddress: null,
      ward: null,
      postalCode: null,
      addressText: null,
    },
  ]);
  assert.deepEqual(buildLocations({ ...base, addressLines: [], locationHeader: null }), []);

  const other = buildLocations({
    ...base,
    addressLines: ['Hà Nội (mới): 1 Phố Huế', 'Đức: Berlin', 'Số 5 đường X'],
  });
  assert.equal(other[0]!.region, 'Hà Nội');
  assert.equal(other[0]!.addressText, '1 Phố Huế');
  assert.equal(other[0]!.streetAddress, null);
  assert.equal(other[0]!.countryCode, 'VN');
  assert.equal(other[1]!.countryCode, null);
  assert.equal(other[2]!.region, 'Đồng Tháp'); // falls back to the JSON-LD province
  assert.equal(other[2]!.displayName, 'Đồng Tháp');
  assert.equal(other[2]!.addressText, 'Số 5 đường X');
});

test('normalizeCompany maps the 245613 fixture', () => {
  const raw = extractCompanyPage(fixture('topcv-company-245613.html'), COMPANY_URL, CRAWLED_AT);
  const company = normalizeCompany(raw, { logo: null, cover: null });
  assert.equal(company.externalCompanyId, '245613');
  assert.equal(company.slugBase, 'cong-ty-tnhh-yakult-vn');
  assert.equal(company.companySizeMin, 500);
  assert.equal(company.companySizeMax, 1000);
  assert.equal(company.industries.length, 7);
  assert.equal(company.industries[0], 'Sản xuất thực phẩm khác chưa được phân vào đâu');
  assert.equal(company.websiteUrl, 'https://www.yakult.vn');
  assert.equal(company.logo, null);
  assert.match(company.sourceHash, /^[0-9a-f]{64}$/);
  const withLogo = normalizeCompany(raw, {
    logo: {
      path: '/x/logo.jpg',
      mimeType: 'image/jpeg',
      sizeBytes: 3,
      sha256: 'a'.repeat(64),
      extension: 'jpg',
    },
    cover: null,
  });
  assert.notEqual(withLogo.sourceHash, company.sourceHash);
  assert.equal(
    withLogo.sourceHash,
    normalizeCompany(
      { ...raw, crawledAt: '2030-01-01T00:00:00.000Z' },
      {
        logo: withLogo.logo,
        cover: null,
      },
    ).sourceHash,
  );
});

test('toNormalizedAsset requires an OK record with an existing file', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-asset-'));
  try {
    const file = path.join(dir, 'logo.png');
    fs.writeFileSync(file, 'x');
    const record = {
      status: 'OK' as const,
      sourceUrl: 'https://static.topcv.vn/a.png',
      path: file,
      mimeType: 'image/png' as const,
      sizeBytes: 1,
      sha256: 'b'.repeat(64),
    };
    assert.deepEqual(toNormalizedAsset(record), {
      path: path.resolve(file),
      mimeType: 'image/png',
      sizeBytes: 1,
      sha256: 'b'.repeat(64),
      extension: 'png',
    });
    assert.equal(toNormalizedAsset({ ...record, status: 'FAILED' }), null);
    assert.equal(toNormalizedAsset({ ...record, path: path.join(dir, 'missing.png') }), null);
    assert.equal(toNormalizedAsset(undefined), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('readJsonlMap is last-wins and ignores a torn tail', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'seed-jsonl-'));
  try {
    const file = path.join(dir, 'a.jsonl');
    fs.writeFileSync(file, '{"k":"a","v":1}\n{"k":"a","v":2}\n{"k":"b","v":3}\n{"k":"c","v"');
    assert.deepEqual(
      [...readJsonlMap<number>(file)],
      [
        ['a', 2],
        ['b', 3],
      ],
    );
    assert.equal(readJsonlMap(path.join(dir, 'missing.jsonl')).size, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
