import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cityInfoBadgeFocusCityId } from './cityInfoBadgeFocus.js';

test('其他城的徽章聚焦那座城，自己的城仍回主城', () => {
  assert.equal(cityInfoBadgeFocusCityId('city-beijing', false, 'city-lelang'), 'city-beijing');
  assert.equal(cityInfoBadgeFocusCityId('city-lelang', true, 'city-lelang'), 'city-lelang');
  assert.equal(cityInfoBadgeFocusCityId('city-sub', true, 'city-lelang'), 'city-lelang');
  assert.equal(cityInfoBadgeFocusCityId('', false, 'city-lelang'), 'city-lelang');
  assert.equal(cityInfoBadgeFocusCityId('city-beijing', false, ''), 'city-beijing');
});

test('城池信息徽章点击按当前标签选城，其他城改口为聚焦该城', () => {
  const viewJs = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');
  assert.match(viewJs, /function focusCityFromInfoBadge\(/);
  assert.match(viewJs, /cityInfoBadgeFocusCityId\(/);
  assert.match(viewJs, /badgeEl\.setAttribute\('aria-label', own \? '聚焦主城' : '聚焦该城'\)/);
  assert.doesNotMatch(viewJs, /focusOwnMainCityFromBadge/);
});

