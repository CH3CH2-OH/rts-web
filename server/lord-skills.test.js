import assert from 'node:assert/strict';
import test from 'node:test';
import { behaviorUseKind, describeSkill } from './lord-skill-behaviors.js';
import { defaultLordSkillCatalog } from './lords.js';
import { extortCollects, nextExtortStage } from './lord-skills.js';

test('横征暴敛 raises tax on the next round settlement, not the current one', () => {
  assert.equal(extortCollects('shown'), false);
  assert.equal(nextExtortStage('shown'), 'live');
  assert.equal(extortCollects('live'), true);
  assert.equal(nextExtortStage('live'), '');
  assert.equal(extortCollects(''), false);
  assert.equal(nextExtortStage(''), '');
});

test('水淹七军只作用于己方势力城池范围内的非本势力军队', () => {
  const flood = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '水淹七军'));
  assert.equal(flood.effect.includes('城池范围内'), true);
  assert.equal(flood.effect.includes('正在攻打'), false);
});

test('火牛破敌 burns one more building in the chosen city', () => {
  const ox = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '火牛破敌'));
  assert.equal(ox.effect.includes('目标城池的1座建筑'), true);
  assert.equal(ox.effect.includes('随机城池'), false);
});

test('白衣渡江 targets one dispatched army and cannot hide a garrison', () => {
  const hide = describeSkill(defaultLordSkillCatalog().find((row) => row.behavior === '白衣渡江'));
  assert.equal(hide.condition.includes('派出的一支军队'), true);
  assert.equal(hide.condition.includes('守军不能指定'), true);
  assert.equal(hide.effect.includes('全部部队'), false);
});

test('every default lord skill has a settlement class', () => {
  const skills = defaultLordSkillCatalog();
  assert.equal(skills.length, 31);
  assert.deepEqual(skills.filter((row) => row.behavior && !behaviorUseKind(row.behavior)), []);
  assert.equal(skills.filter((row) => !row.behavior).length, 1);
});

test('图穷匕见 can be used even though the sheet marks it passive', () => {
  const dagger = defaultLordSkillCatalog().find((row) => row.behavior === '图穷匕见');
  const daggerText = describeSkill(dagger);
  assert.equal(daggerText.effect.includes('计谋图穷匕见'), true);
  assert.equal(daggerText.effect.includes('放出计谋的这座城'), true);
  assert.equal(behaviorUseKind(dagger.behavior), 'active');
  assert.equal(dagger.params.successRate, 50);
  assert.equal(behaviorUseKind('宽农安民'), 'passive');
  assert.equal(behaviorUseKind('变法'), 'toggle');
});
