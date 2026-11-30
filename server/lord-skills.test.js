import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLordCatalog } from './lords.js';
import { classifyLordSkill, skillGains, skillUseKind } from './lord-skills.js';

test('every default lord skill has a settlement class', () => {
  const names = defaultLordCatalog().map((row) => row.skill.name);
  assert.equal(names.length, 30);
  assert.deepEqual(names.filter((name) => classifyLordSkill(name) === 'unknown'), []);
});

test('图穷匕见 can be used even though the sheet marks it passive', () => {
  assert.equal(skillUseKind('图穷匕见', '被动'), 'active');
  assert.equal(skillUseKind('宽农安民', '被动'), 'passive');
  assert.equal(skillUseKind('变法', '切换'), 'toggle');
});

test('simple gains keep every resource in the effect text', () => {
  assert.deepEqual(skillGains('花费3兵，获得30钱和30粮'), [
    { amount: 30, token: '钱' },
    { amount: 30, token: '粮' },
  ]);
  assert.deepEqual(skillGains('花费10钱，获得2点荣誉'), [
    { amount: 2, token: '点荣誉' },
  ]);
  assert.deepEqual(skillGains('获得1兵'), [{ amount: 1, token: '兵' }]);
});
