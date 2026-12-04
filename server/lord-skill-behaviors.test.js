import assert from 'node:assert/strict';
import test from 'node:test';
import {
  behaviorIdOf,
  behaviorSchemas,
  normalizeBehaviorNames,
  behaviorUseKind,
  boostMultiplier,
  cutMultiplier,
  describeSkill,
  firstSkillWithBehavior,
  foodYieldMultiplier,
  migrateLegacySkill,
  moveTimeScale,
  normalizeSkillParams,
  raidHonorCost,
  raidRate,
  skillParams,
  slowPercent,
  speedTimeScale,
} from './lord-skill-behaviors.js';

test('behavior table has the closed set and empty use kind', () => {
  const names = behaviorSchemas().map((row) => row.behavior);
  assert.equal(names.length, 30);
  assert.equal(new Set(names).size, 30);
  assert.equal(behaviorUseKind('屯田'), 'active');
  assert.equal(behaviorUseKind('积谷屯粮'), 'opening');
  assert.equal(behaviorUseKind('宽农安民'), 'passive');
  assert.equal(behaviorUseKind('变法'), 'toggle');
  assert.equal(behaviorUseKind(''), '');
  assert.equal(behaviorUseKind('不存在'), '');
  assert.equal(behaviorIdOf('汉室宗亲'), 'han-kin');
  assert.equal(behaviorIdOf('han-kin'), 'han-kin');
  const renamed = behaviorSchemas({ 'han-kin': '皇家血脉' });
  assert.equal(renamed.find((row) => row.id === 'han-kin').name, '皇家血脉');
  assert.equal(renamed.find((row) => row.id === 'han-kin').behavior, 'han-kin');
  const savedNames = normalizeBehaviorNames({ 'han-kin': '皇家血脉', farm: '屯田' });
  assert.equal(savedNames.ok, true);
  assert.deepEqual(savedNames.names, { 'han-kin': '皇家血脉' });
  assert.equal(normalizeBehaviorNames({ 'no-such': '甲' }).ok, false);
});

test('params reject unknown behavior, missing keys, and out of range', () => {
  const missing = normalizeSkillParams('屯田', {}, '技能 6');
  assert.equal(missing.ok, false);
  assert.match(missing.error, /技能 6/);
  assert.match(missing.error, /food/);
  const high = normalizeSkillParams('屯田', { food: 1000001 }, '技能 6');
  assert.equal(high.ok, false);
  const extra = normalizeSkillParams('屯田', { food: 80, money: 1 }, '技能 6');
  assert.equal(extra.ok, true);
  assert.deepEqual(extra.params, { food: 80 });
  const unknown = normalizeSkillParams('王霸之气', {}, '技能 8');
  assert.equal(unknown.ok, false);
  assert.match(unknown.error, /技能 8/);
  assert.match(unknown.error, /王霸之气/);
  const empty = normalizeSkillParams('', { food: 1 }, '技能 27');
  assert.equal(empty.ok, true);
  assert.deepEqual(empty.params, {});
});

test('describeSkill fills defaults and hides a closed office gate', () => {
  const farm = describeSkill({ behavior: '屯田', params: { food: 80 } });
  assert.equal(farm.effect, '获得80粮');
  assert.equal(farm.condition, '');
  const intel = describeSkill({ behavior: '知己知彼', params: { requireOffice: false } });
  assert.equal(intel.condition, '指定一座城池');
  const both = describeSkill({ behavior: '多计并施', params: { requireOffice: true, blockWhileScheme: false, schemeCount: 2 } });
  assert.equal(both.condition, '需拥有谋略府；指定一座目标城池');
  const timed = describeSkill({ behavior: '府兵征募', params: { durationMs: 1500, speedPercent: 20 } });
  assert.equal(timed.effect, '1.5秒内，你以及你的内阁的招兵速度提高20%');
  const partial = skillParams({ behavior: '破釜沉舟', params: { foodLoss: 50 } });
  assert.equal(partial.foodLoss, 50);
  assert.equal(partial.durationMs, 60000);
  assert.equal(partial.damageMultiplier, 2);
});

test('legacy text fills parsed numbers and then drops the prose', () => {
  const farm = migrateLegacySkill({ name: '屯田', effect: '获得80粮' });
  assert.equal(farm.changed, true);
  assert.equal(farm.skill.behavior, 'farm');
  assert.deepEqual(farm.skill.params, { food: 80 });
  assert.equal(farm.skill.effect, undefined);
  assert.equal(farm.skill.condition, undefined);
  const extort = migrateLegacySkill({ name: '横征暴敛', effect: '提升到180%' });
  assert.equal(extort.skill.params.taxPercent, 180);
  const boats = migrateLegacySkill({ name: '破釜沉舟', effect: '粮食-250' });
  assert.equal(boats.skill.params.foodLoss, 250);
  assert.equal(boats.skill.params.durationMs, 60000);
  const dagger = migrateLegacySkill({ name: '图穷匕见', successRate: 80, type: '被动' });
  assert.deepEqual(dagger.skill.params, { requireOffice: true, successRate: 80 });
  const blank = migrateLegacySkill({ name: '', effect: '' });
  assert.equal(blank.skill.behavior, '');
  assert.deepEqual(blank.skill.params, {});
  const kept = migrateLegacySkill({ behavior: '屯田', params: { food: 12 }, effect: '获得999粮' });
  assert.equal(kept.skill.params.food, 12);
  assert.equal(kept.skill.effect, undefined);
});

test('first matching behavior wins and formulas match the spec', () => {
  const skills = [
    { id: 1, behavior: '屯田', params: { food: 10 } },
    { id: 2, behavior: '屯田', params: { food: 90 } },
  ];
  assert.equal(firstSkillWithBehavior(skills, '屯田').id, 1);
  assert.equal(firstSkillWithBehavior(skills, '水淹七军'), null);
  assert.equal(foodYieldMultiplier(10), 1.1);
  assert.equal(cutMultiplier(20), 0.8);
  assert.equal(cutMultiplier(1000), 0);
  assert.equal(boostMultiplier(30), 1.3);
  assert.equal(speedTimeScale(20), 1 / 1.2);
  assert.equal(speedTimeScale(0), 1);
  assert.equal(moveTimeScale(2), 0.5);
  assert.equal(raidHonorCost(3, 1), 2);
  assert.equal(raidHonorCost(1, 5), 0);
  assert.equal(raidRate(40, 2), 80);
  assert.equal(raidRate(60, 2), 100);
  assert.equal(slowPercent(100), 100);
  assert.equal(slowPercent(140), 100);
});
