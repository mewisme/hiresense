import assert from 'node:assert/strict';
import test from 'node:test';

import {
  mapEducationDegree,
  mapEmploymentType,
  mapSeniority,
  mapWorkplaceType,
  originalAssetUrl,
  parseCompanySize,
  parseWorkingTime,
  parseExperience,
  parseManagementExperience,
  parseOpenings,
  parseSalary,
  parseSalaryBasis,
  skillNames,
  splitRequirementChips,
} from '../src/market/mappers.js';

test('mapEmploymentType prefers JSON-LD enum then label', () => {
  assert.equal(mapEmploymentType('FULL_TIME', null), 'FULL_TIME');
  assert.equal(mapEmploymentType('PART_TIME', null), 'PART_TIME');
  assert.equal(mapEmploymentType('CONTRACTOR', null), 'CONTRACT');
  assert.equal(mapEmploymentType('TEMPORARY', null), 'TEMPORARY');
  assert.equal(mapEmploymentType('INTERN', null), 'INTERNSHIP');
  assert.equal(mapEmploymentType('OTHER', 'Bán thời gian'), 'PART_TIME');
  assert.equal(mapEmploymentType(null, 'Toàn thời gian'), 'FULL_TIME');
  assert.equal(mapEmploymentType(null, 'Thực tập'), 'INTERNSHIP');
  assert.equal(mapEmploymentType(null, 'Thời vụ'), 'TEMPORARY');
  assert.equal(mapEmploymentType(null, 'Khác'), null);
  assert.equal(mapEmploymentType(null, null), null);
});

test('mapWorkplaceType checks hybrid first', () => {
  assert.equal(mapWorkplaceType('Kết hợp tại văn phòng và từ xa (Hybrid)', null), 'HYBRID');
  assert.equal(mapWorkplaceType('Làm việc từ xa / Remote', null), 'REMOTE');
  assert.equal(mapWorkplaceType('Làm việc tại văn phòng / Onsite', null), 'ONSITE');
  assert.equal(mapWorkplaceType(null, 'Làm tại nhà'), 'REMOTE');
  assert.equal(mapWorkplaceType(null, 'Toàn thời gian'), null);
  assert.equal(mapWorkplaceType('Linh hoạt', 'Làm tại nhà'), null);
});

test('mapEducationDegree', () => {
  assert.equal(mapEducationDegree('Tiến sĩ trở lên'), 'DOCTORATE');
  assert.equal(mapEducationDegree('Thạc sĩ'), 'MASTER');
  assert.equal(mapEducationDegree('Đại học trở lên'), 'BACHELOR');
  assert.equal(mapEducationDegree('Cao Đẳng trở lên'), 'ASSOCIATE');
  assert.equal(mapEducationDegree('Trung cấp trở lên'), 'ASSOCIATE');
  assert.equal(mapEducationDegree('Trung học phổ thông (Cấp 3) trở lên'), 'HIGH_SCHOOL');
  assert.equal(mapEducationDegree('THPT'), 'HIGH_SCHOOL');
  assert.equal(mapEducationDegree('Không yêu cầu'), null);
  assert.equal(mapEducationDegree(null), null);
});

test('mapSeniority follows the documented order', () => {
  assert.deepEqual(mapSeniority('Thực tập sinh'), { level: 'INTERN', label: 'Thực tập sinh' });
  assert.equal(mapSeniority('Mới tốt nghiệp').level, 'ENTRY');
  assert.equal(mapSeniority('Trưởng nhóm').level, 'TEAM_LEAD');
  assert.equal(mapSeniority('Giám đốc và Cấp cao hơn').level, 'DIRECTOR');
  assert.equal(mapSeniority('Trưởng/Phó phòng').level, 'MANAGER');
  assert.equal(mapSeniority('Quản lý / Giám sát').level, 'MANAGER');
  assert.equal(mapSeniority('Nhân viên').level, 'STAFF');
  assert.deepEqual(mapSeniority('Cộng tác viên'), { level: null, label: 'Cộng tác viên' });
  assert.deepEqual(mapSeniority(null), { level: null, label: null });
});

test('parseExperience', () => {
  assert.deepEqual(parseExperience(24, 'Không yêu cầu'), { min: 24, max: null });
  assert.deepEqual(parseExperience(null, 'Không yêu cầu'), { min: 0, max: null });
  assert.deepEqual(parseExperience(null, 'Chưa có kinh nghiệm'), { min: 0, max: null });
  assert.deepEqual(parseExperience(null, 'Dưới 1 năm'), { min: 0, max: 12 });
  assert.deepEqual(parseExperience(null, '2 năm'), { min: 24, max: null });
  assert.deepEqual(parseExperience(null, 'Trên 5 năm'), { min: 60, max: null });
  assert.deepEqual(parseExperience(null, null), { min: null, max: null });
  assert.deepEqual(parseExperience(null, 'khác'), { min: null, max: null });
});

test('parseManagementExperience and parseOpenings', () => {
  assert.equal(parseManagementExperience('2 năm'), 24);
  assert.equal(parseManagementExperience('6 tháng'), 6);
  assert.equal(parseManagementExperience('không'), null);
  assert.equal(parseOpenings('3 người', null), 3);
  assert.equal(parseOpenings(null, 5), 5);
  assert.equal(parseOpenings('0 người', 4), null);
  assert.equal(parseOpenings(null, null), null);
});

test('splitRequirementChips', () => {
  assert.deepEqual(
    splitRequirementChips([
      '2 năm kinh nghiệm chuyên môn',
      'Cao Đẳng trở lên',
      'Nam',
      'Tuổi 18 - 27',
      'Có bằng lái xe',
      'Có bằng lái xe',
    ]),
    { gender: 'MALE', ageMin: 18, ageMax: 27, tags: ['Có bằng lái xe'] },
  );
  assert.equal(splitRequirementChips(['Nữ']).gender, 'FEMALE');
  assert.deepEqual(splitRequirementChips(['Đại học']).tags, ['Đại học']);
});

test('parseSalary', () => {
  const ld = {
    min: 13_000_000,
    max: 18_000_000,
    currency: 'VND',
    period: 'MONTH',
    textValue: null,
  };
  assert.deepEqual(parseSalary(ld, '13 - 18 triệu'), {
    min: 13_000_000,
    max: 18_000_000,
    currency: 'VND',
    period: 'MONTH',
    negotiable: false,
  });
  assert.deepEqual(parseSalary(null, '6.6 - 10 triệu'), {
    min: 6_600_000,
    max: 10_000_000,
    currency: 'VND',
    period: null,
    negotiable: false,
  });
  assert.deepEqual(parseSalary(null, 'Tới 25 triệu'), {
    min: null,
    max: 25_000_000,
    currency: 'VND',
    period: null,
    negotiable: false,
  });
  assert.deepEqual(parseSalary(null, 'Từ 10 triệu'), {
    min: 10_000_000,
    max: null,
    currency: 'VND',
    period: null,
    negotiable: false,
  });
  assert.deepEqual(parseSalary(null, '1,000 - 2,000 USD'), {
    min: 1000,
    max: 2000,
    currency: 'USD',
    period: null,
    negotiable: false,
  });
  const negotiable = parseSalary(null, 'Thoả thuận');
  assert.equal(negotiable.negotiable, true);
  assert.equal(negotiable.min, null);
  assert.equal(parseSalary(null, 'Thỏa thuận').negotiable, true);
  assert.equal(parseSalary(null, null).negotiable, false);
});

test('parseSalaryBasis', () => {
  assert.equal(parseSalaryBasis('TỔNG THU NHẬP (gross): 13.000.000'), 'GROSS');
  assert.equal(parseSalaryBasis('Lương NET 15 triệu'), 'NET');
  assert.equal(parseSalaryBasis('Lương gross hoặc net'), null);
  assert.equal(parseSalaryBasis(null), null);
});

test('parseCompanySize', () => {
  assert.deepEqual(parseCompanySize('500-1000 nhân viên'), { min: 500, max: 1000 });
  assert.deepEqual(parseCompanySize('1.000-4.999 nhân viên'), { min: 1000, max: 4999 });
  assert.deepEqual(parseCompanySize('10.000+ nhân viên'), { min: 10_000, max: null });
  assert.deepEqual(parseCompanySize('Chưa cập nhật'), { min: null, max: null });
});

test('skillNames and originalAssetUrl', () => {
  assert.deepEqual(skillNames('Bán lẻ - Hàng tiêu dùng - FMCG, Thực phẩm / Đồ uống'), [
    'Bán lẻ - Hàng tiêu dùng - FMCG',
    'Thực phẩm / Đồ uống',
  ]);
  assert.deepEqual(skillNames('Excel, excel, Word'), ['Excel', 'Word']);
  assert.equal(
    originalAssetUrl('https://cdn-new.topcv.vn/unsafe/https://static.topcv.vn/company_logos/a.jpg'),
    'https://static.topcv.vn/company_logos/a.jpg',
  );
  assert.equal(
    originalAssetUrl(
      'https://cdn-new.topcv.vn/unsafe/150x/https://static.topcv.vn/company_logos/a.jpg',
    ),
    'https://static.topcv.vn/company_logos/a.jpg',
  );
  assert.equal(originalAssetUrl('https://static.topcv.vn/x.png'), 'https://static.topcv.vn/x.png');
  assert.equal(originalAssetUrl('/relative/x.png'), null);
});

test('parseWorkingTime extracts weekdays and time ranges per line', () => {
  const rows = parseWorkingTime([
    'Thứ 2 - Thứ 6 (từ 08:00 đến 17:00)',
    'Thứ 7 (từ 08:00 đến 12:00)',
    '8:00-16:40',
    '- Ca sáng: 8h30- 13h00, từ thứ 2 đến thứ 7',
    'T2-T7 (từ 8:00 đến 17:00, nghỉ trưa 1 tiếng)',
    'Eve: 9:00 PM – 1:00 AM, Monday - Friday',
    'Linh hoạt',
  ]);
  assert.deepEqual(rows[0], {
    text: 'Thứ 2 - Thứ 6 (từ 08:00 đến 17:00)',
    days: [1, 2, 3, 4, 5],
    startTime: '08:00',
    endTime: '17:00',
  });
  assert.deepEqual([rows[1]!.days, rows[1]!.startTime, rows[1]!.endTime], [[6], '08:00', '12:00']);
  assert.deepEqual([rows[2]!.days, rows[2]!.startTime, rows[2]!.endTime], [null, '08:00', '16:40']);
  assert.deepEqual(
    [rows[3]!.days, rows[3]!.startTime, rows[3]!.endTime],
    [[1, 2, 3, 4, 5, 6], '08:30', '13:00'],
  );
  assert.deepEqual(
    [rows[4]!.days, rows[4]!.startTime, rows[4]!.endTime],
    [[1, 2, 3, 4, 5, 6], '08:00', '17:00'],
  );
  assert.deepEqual(
    [rows[5]!.days, rows[5]!.startTime, rows[5]!.endTime],
    [[1, 2, 3, 4, 5], '21:00', '01:00'],
  );
  assert.deepEqual([rows[6]!.days, rows[6]!.startTime, rows[6]!.endTime], [null, null, null]);
});
