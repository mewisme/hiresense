import assert from 'node:assert/strict';
import test from 'node:test';

import { canonicalProvince } from '../src/market/provinces.js';

test('canonicalProvince resolves decorated and pre-merger names to the current province', () => {
  assert.equal(canonicalProvince('Hà Nội')?.name, 'Hà Nội');
  assert.equal(canonicalProvince('Thành phố Hồ Chí Minh')?.name, 'Hồ Chí Minh');
  assert.equal(canonicalProvince('TP.HCM')?.name, 'Hồ Chí Minh');
  assert.equal(canonicalProvince('Bình Dương')?.name, 'Hồ Chí Minh');
  assert.equal(canonicalProvince('Hồ Chí Minh (mới)')?.name, 'Hồ Chí Minh');
  assert.equal(canonicalProvince('tỉnh Tiền Giang')?.name, 'Đồng Tháp');
  assert.equal(canonicalProvince('Hai Phong')?.name, 'Hải Phòng');
  assert.equal(canonicalProvince('Đức')?.isForeign, true);
  assert.equal(canonicalProvince('Nơi nào đó'), null);
  assert.equal(canonicalProvince(null), null);
});
