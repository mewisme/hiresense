import assert from 'node:assert/strict';
import test from 'node:test';

import { extractJobPage } from '../src/market/job.js';
import type { RawJobV2 } from '../src/market/schema.js';
import { COMPANY_URL, fixture, JOB_URL } from './helpers.js';

function extract(): RawJobV2 {
  const result = extractJobPage(
    fixture('topcv-job-2271064.html'),
    JOB_URL,
    '2271064',
    '2026-11-16T00:00:00.000Z',
  );
  assert.ok(!('removed' in result));
  return result;
}

test('extractJobPage reads header, JSON-LD and structured blocks', () => {
  const job = extract();
  assert.equal(job.schemaVersion, 2);
  assert.equal(job.source, 'topcv');
  assert.equal(job.externalJobId, '2271064');
  assert.equal(job.sourceUrl, JOB_URL);
  assert.equal(job.title, 'Trưởng Nhóm Bán Hàng Trực Tiếp');
  assert.equal(job.companyName, 'CÔNG TY TNHH YAKULT VN');
  assert.equal(job.externalCompanyId, '245613');
  assert.equal(job.companyProfileUrl, COMPANY_URL);
  assert.ok(job.companyLogoUrl?.endsWith('cong-ty-tnhh-yakult-vn-618c937e49905.jpg'));
  assert.ok(job.companyLogoUrl?.startsWith('https://static.topcv.vn/'));
  assert.equal(job.postedAt, '2026-08-27');
  assert.equal(job.deadline, '2026-09-26T23:59:59+07:00');
  assert.deepEqual(job.salaryLd, {
    min: 13_000_000,
    max: 18_000_000,
    currency: 'VND',
    period: 'MONTH',
    textValue: null,
  });
  assert.equal(job.salaryText, '13 - 18 triệu');
  assert.equal(job.experienceLabel, '2 năm');
  assert.equal(job.experienceMonthsLd, 24);
  assert.equal(job.locationHeader, 'Đồng Tháp');
  assert.equal(job.workplaceLabel, 'Kết hợp tại văn phòng và từ xa (Hybrid)');
  assert.equal(job.employmentTypeLabel, 'Toàn thời gian');
  assert.equal(job.employmentTypeLd, 'FULL_TIME');
  assert.equal(job.seniorityLabel, 'Trưởng nhóm');
  assert.equal(job.educationLabel, 'Cao Đẳng trở lên');
  assert.equal(job.openingsLd, 1);
  assert.match(job.openingsLabel ?? '', /^1/);
  assert.ok(job.requirementChips.includes('Nam'));
  assert.deepEqual(job.industryKnowledge, [
    'Bán lẻ - Hàng tiêu dùng - FMCG',
    'Thực phẩm / Đồ uống',
  ]);
  assert.equal(job.welfareTags.length, 6);
  assert.deepEqual(job.allowanceTags, ['Ăn trưa', 'Xăng xe']);
  assert.deepEqual(job.categoryPaths, [{ l1: 1, l2: 17, l3: 83 }]);
  assert.equal(job.ldAddress?.region, 'Đồng Tháp');
  assert.equal(job.ldAddress?.postalCode, '870000');
});

test('extractJobPage keeps salary numbers and cleans text sections', () => {
  const job = extract();
  assert.ok(job.benefits?.includes('13.000.000 – 18.000.000'));
  assert.ok(job.description?.includes('Quản lý hiệu quả team bán hàng.'));
  assert.ok(job.requirements?.includes('Tốt nghiệp cao đẳng trở lên'));
  assert.equal(job.addressLines.length, 1);
  assert.ok(job.addressLines[0]!.startsWith('Đồng Tháp: 205 Lê Văn Phẩm'));
  assert.ok(job.workingTime);
  const lines = job.workingTime!.split('\n');
  assert.equal(new Set(lines).size, lines.length, 'duplicate lines removed');
  assert.ok(job.howToApply?.includes('Ứng viên nộp hồ sơ trực tuyến'));
});

test('extractJobPage reports removed jobs', () => {
  const html =
    '<html><head><title>Tìm việc làm nhanh</title></head><body><h1>Tìm việc</h1></body></html>';
  assert.deepEqual(extractJobPage(html, JOB_URL, '2271064'), { removed: true });
  // Redirected to another job's page: also treated as removed.
  assert.deepEqual(
    extractJobPage(
      fixture('topcv-job-2271064.html'),
      'https://www.topcv.vn/viec-lam/other/999.html',
      '2271064',
    ),
    { removed: true },
  );
});

test('extractJobPage throws PARSE_FAILED when JSON-LD lacks required parts', () => {
  const ld = JSON.stringify({ '@type': 'JobPosting', title: 'X' });
  const html = `<html><body><script type="application/ld+json">${ld}</script></body></html>`;
  assert.throws(() => extractJobPage(html, JOB_URL, '2271064'), /PARSE_FAILED/);
});

test('extractJobPage reads brand-page jobs and brand company ids', () => {
  const url =
    'https://www.topcv.vn/brand/misa/tuyen-dung/chuyen-vien-tu-van-bao-hiem-misa-insurance-luong-cung-8-trieu-thang-hoa-hong-hap-dan-j2350129.html';
  const job = extractJobPage(fixture('topcv-job-brand-2350129.html'), url, '2350129');
  assert.ok(!('removed' in job));
  const raw = job as RawJobV2;
  assert.equal(raw.externalJobId, '2350129');
  assert.equal(raw.sourceUrl, url);
  assert.equal(raw.externalCompanyId, '3786');
  assert.equal(raw.companyProfileUrl, 'https://www.topcv.vn/brand/misa?id=3786');
  assert.deepEqual(raw.salaryLd, {
    min: 20_000_000,
    max: null,
    currency: 'VND',
    period: 'MONTH',
    textValue: null,
  });
  assert.equal(raw.workplaceLabel, 'Làm việc tại văn phòng / Onsite');
  assert.deepEqual(raw.categoryPaths, [{ l1: 1, l2: 7, l3: 39 }]);
  assert.ok(raw.description?.startsWith('JETPAY'));
});

test('extractJobPage reads postings whose section and block titles are English', () => {
  const html = fixture('topcv-job-2271064.html')
    .replace(/Mô tả công việc/g, 'Job Description')
    .replace(/Yêu cầu ứng viên/g, 'Candidate Requirements')
    .replace(/Quyền lợi ứng viên/g, 'Benefits')
    .replace(/Địa điểm làm việc/g, 'Location')
    .replace(/Thời gian làm việc/g, 'Work Schedule')
    .replace(/Cách thức ứng tuyển/g, 'How to Apply');
  const result = extractJobPage(html, JOB_URL, '2271064', '2026-11-16T00:00:00.000Z');
  assert.ok(!('removed' in result));
  const original = extract();
  assert.equal(result.description, original.description);
  assert.equal(result.requirements, original.requirements);
  assert.ok(result.benefits?.includes('13.000.000 – 18.000.000'));
  assert.equal(result.addressLines.length, original.addressLines.length);
  assert.equal(result.howToApply, original.howToApply);
});
