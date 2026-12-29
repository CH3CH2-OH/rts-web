import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const march = fs.readFileSync(new URL('./modules/march.js', import.meta.url), 'utf8');
const view = fs.readFileSync(new URL('./modules/view.js', import.meta.url), 'utf8');

test('自己的城被攻打时，城池信息按钮是驰援，并能从其他城派出部队', () => {
  assert.match(march, /if \(owner && String\(owner\.id\) === String\(me\.id\) && cityInBattle\(city\.id\)\) return '驰援'/);
  assert.match(march, /if \(label !== '攻打' && label !== '助战' && label !== '驰援'\) return false/);
  assert.match(view, /const attackLabel = label === '攻打' \|\| label === '助战' \|\| label === '驰援'/);
  assert.doesNotMatch(view, /if \(button\.dataset\.cityAction === 'aid'\) beginCityAid\(button\)/);
  assert.match(view, /beginCityMapAction\(city\)/);
});
