import assert from 'node:assert/strict';
import test from 'node:test';

import { scrubPii } from '../src/market/pii.js';

test('scrubPii keeps salaries, times, dates and hotlines', () => {
  for (const text of [
    'TỔNG THU NHẬP (gross): 13.000.000 – 18.000.000 VNĐ/tháng.',
    'Thời gian làm việc: 08:00 - 17:30',
    'Hạn nộp 2026-09-26',
    'Hotline 1900 068 889',
  ]) {
    assert.equal(scrubPii(text), text);
  }
});

test('scrubPii removes e-mails and Vietnamese phone numbers', () => {
  assert.equal(scrubPii('Gọi 0912345678 ngay').replace(/\s+/g, ' '), 'Gọi ngay');
  assert.equal(scrubPii('Gọi +84 912 345 678 ngay').replace(/\s+/g, ' '), 'Gọi ngay');
  assert.equal(scrubPii('Gửi CV tới hr@example.com nhé').replace(/\s+/g, ' '), 'Gửi CV tới nhé');
});
