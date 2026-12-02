import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLordSkillCatalog } from './lords.js';
import { classifyLordSkill, skillGains, skillUseKind } from './lord-skills.js';

test('every default lord skill has a settlement class', () => {
  const names = defaultLordSkillCatalog().map((row) => row.name);
  assert.equal(names.length, 31);
  assert.deepEqual(names.filter((name) => name && classifyLordSkill(name) === 'unknown'), []);
  assert.equal(names.filter((name) => !name).length, 1);
});

test('图穷匕见 can be used even though the sheet marks it passive', () => {
  assert.equal(skillUseKind('图穷匕见', '被动'), 'active');
  assert.equal(skillUseKind('宽农安民', '被动'), 'passive');
  assert.equal(skillUseKind('变法', '切换'), 'toggle');
});

test('simple gains keep every resource in the effect text', () => {
  assert.deepEqual(skillGains('花费3兵，获得300钱和300粮'), [
    { amount: 300, token: '钱' },
    { amount: 300, token: '粮' },
  ]);
  assert.deepEqual(skillGains('花费100钱，获得2点荣誉'), [
    { amount: 2, token: '点荣誉' },
  ]);
  assert.deepEqual(skillGains('开局时获得200粮'), [{ amount: 200, token: '粮' }]);
  assert.deepEqual(skillGains('获得1兵'), [{ amount: 1, token: '兵' }]);
});
