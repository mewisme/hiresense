import assert from 'node:assert/strict';
import test from 'node:test';

import { extractCompanyPage } from '../src/market/company.js';
import { COMPANY_URL, fixture } from './helpers.js';

test('extractCompanyPage reads profile fields', () => {
  const company = extractCompanyPage(
    fixture('topcv-company-245613.html'),
    COMPANY_URL,
    '2026-11-16T00:00:00.000Z',
  );
  assert.equal(company.externalCompanyId, '245613');
  assert.equal(company.name, 'CÔNG TY TNHH YAKULT VN');
  assert.equal(company.websiteUrl, 'https://www.yakult.vn');
  assert.equal(company.address, '195 Trương Văn Bang KP1, P Thạnh mỹ Lợi, Tp Thủ Đức HCM');
  assert.equal(company.sizeText, '500-1000 nhân viên');
  assert.equal(company.industries.length, 7);
  assert.equal(company.industries[0], 'Sản xuất thực phẩm khác chưa được phân vào đâu');
  assert.equal(new Set(company.industries).size, 7);
  assert.equal(
    company.logoUrl,
    'https://static.topcv.vn/company_logos/cong-ty-tnhh-yakult-vn-618c937e49905.jpg',
  );
  assert.equal(company.coverUrl, null);
  assert.ok(company.description?.includes('Yakult'));
});

test('extractCompanyPage rejects pages without an id or name', () => {
  assert.throws(
    () => extractCompanyPage('<h1>X</h1>', 'https://www.topcv.vn/cong-ty'),
    /PARSE_FAILED/,
  );
  assert.throws(() => extractCompanyPage('<p>x</p>', COMPANY_URL), /PARSE_FAILED/);
});

test('extractCompanyPage reads brand (diamond) company pages', () => {
  const company = extractCompanyPage(
    fixture('topcv-company-brand-3786.html'),
    'https://www.topcv.vn/brand/misa?id=3786',
    '2026-11-16T00:00:00.000Z',
  );
  assert.equal(company.externalCompanyId, '3786');
  assert.equal(company.name, 'Công ty Cổ phần MISA');
  assert.equal(company.sizeText, '5000+ nhân viên');
  assert.equal(company.industries.length, 10);
  assert.equal(company.industries[0], 'Lập trình máy tính khác');
  assert.equal(
    company.address,
    'Tầng 9 tòa nhà Technosoft ngõ 15 Duy Tân, Dịch Vọng Hậu, Cầu Giấy, Hà Nội',
  );
  assert.ok(company.logoUrl?.startsWith('https://static.topcv.vn/company_logos/'));
  assert.ok(company.description?.startsWith('Thành lập năm 1994'));
});
