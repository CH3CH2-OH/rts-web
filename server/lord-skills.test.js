import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultLordSkillCatalog } from './lords.js';
import { classifyLordSkill, extortCollects, nextExtortStage, skillGains, skillUseKind } from './lord-skills.js';

test('横征暴敛 raises tax on the next round settlement, not the current one', () => {
  assert.equal(extortCollects('shown'), false);
  assert.equal(nextExtortStage('shown'), 'live');
  assert.equal(extortCollects('live'), true);
  assert.equal(nextExtortStage('live'), '');
  assert.equal(extortCollects(''), false);
  assert.equal(nextExtortStage(''), '');
});

test('水淹七军只作用于己方势力城池范围内的非本势力军队', () => {
  const skill = defaultLordSkillCatalog().find((row) => row.name === '水淹七军');
  assert.equal(skill.effect.includes('城池范围内'), true);
  assert.equal(skill.effect.includes('正在攻打'), false);
});

test('火牛破敌 burns one more building in the chosen city', () => {
  const skill = defaultLordSkillCatalog().find((row) => row.name === '火牛破敌');
  assert.equal(skill.effect.includes('目标城池的一座建筑'), true);
  assert.equal(skill.effect.includes('随机城池'), false);
});

test('白衣渡江 targets one dispatched army and cannot hide a garrison', () => {
  const skill = defaultLordSkillCatalog().find((row) => row.name === '白衣渡江');
  assert.equal(skill.effect.includes('派出的一支军队'), true);
  assert.equal(skill.effect.includes('守军不能指定'), true);
  assert.equal(skill.effect.includes('全部部队'), false);
});

test('every default lord skill has a settlement class', () => {
  const names = defaultLordSkillCatalog().map((row) => row.name);
  assert.equal(names.length, 31);
  assert.deepEqual(names.filter((name) => name && classifyLordSkill(name) === 'unknown'), []);
  assert.equal(names.filter((name) => !name).length, 1);
});

test('图穷匕见 can be used even though the sheet marks it passive', () => {
  const skill = defaultLordSkillCatalog().find((row) => row.name === '图穷匕见');
  assert.equal(skill.effect.includes('幕府获得计谋'), true);
  assert.equal(skill.effect.includes('放出计谋的这座城'), true);
  assert.equal(skillUseKind('图穷匕见', '被动'), 'active');
  assert.equal(skill.successRate, 50);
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
