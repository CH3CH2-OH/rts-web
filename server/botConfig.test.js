import assert from 'node:assert/strict';
import test from 'node:test';
import { botTree, defaultBotConfig, defaultBotPlanConfig, defaultBotStyles, normalizeBotConfig, readBotPlanConfig } from './botConfig.js';
import { normalizeBotRule, normalizeConfig } from './config-defaults.js';

test('default bot config matches the behavior tree fields', () => {
  const config = defaultBotConfig();
  assert.equal(config.daily.maxActions, 3);
  assert.equal(config.survive.weight, 100);
  assert.equal(config.expand.minTroops, 30);
  assert.equal(config.expand.garrisonMin, 10);
  assert.equal(config.seek.threshold, 60);
  assert.equal(config.take.hostility, 50);
  assert.equal(config.promote.askThreshold, 50);
  assert.equal(config.rebel.foodDaysAfter, 2);
  assert.equal(config.rebel.rejoinBlockDays, 3);
  assert.equal(config.alliance, undefined);
  assert.equal(normalizeBotConfig(config).ok, true);
});

test('missing sections fall back to defaults', () => {
  const parsed = normalizeBotConfig({});
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.config, defaultBotConfig());
});

test('out of range values are rejected with the node title', () => {
  const config = defaultBotConfig();
  config.seek.threshold = 101;
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /求盟/);
  assert.match(parsed.error, /门槛/);
});

test('all four economy weights cannot be zero', () => {
  const config = defaultBotConfig();
  config.survive.weight = 0;
  config.stockpile.weight = 0;
  config.recruit.weight = 0;
  config.expand.weight = 0;
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /权重不能全是 0/);
});

test('rule bot fill settings default off and clamp the count', () => {
  assert.deepEqual(normalizeBotRule(null, null), { fillEmpty: false, count: 0, schemeId: 'default' });
  assert.deepEqual(normalizeConfig({
    bots: { fillEmpty: true, count: 99, schemeId: 'rush-1' },
  }, {}).bots, { fillEmpty: true, count: 12, schemeId: 'rush-1' });
  assert.equal(normalizeConfig({ bots: { schemeId: '../bad' } }, {}).bots.schemeId, 'default');
});

test('the tree keeps alliance and rebel under the daily decision', () => {
  const root = botTree()[0];
  assert.equal(root.id, 'daily');
  const titles = root.children.map((node) => node.title);
  assert.deepEqual(titles, ['保命', '屯田', '招兵', '扩张', '结盟', '叛乱']);
  const alliance = root.children.find((node) => node.id === 'alliance');
  assert.deepEqual(alliance.children.map((node) => node.id), ['seek', 'take', 'promote']);
});

test('admin bot payload includes the phase-one action table', async () => {
  const { botPhaseOneActionTable } = await import('./botActions.js');
  const rows = botPhaseOneActionTable();
  assert.equal(rows.some((row) => row.id === 'expand' && row.supported === true), true);
  assert.equal(rows.some((row) => row.id === 'alliance' && row.supported === true), true);
});

test('admin bot payload shape keeps weights and roster beside schemes', async () => {
  const { defaultBotConfig, normalizeBotConfig } = await import('./botConfig.js');
  const { normalizeBotRoster } = await import('./botRoster.js');
  const weights = normalizeBotConfig({ weights: defaultBotConfig() });
  const roster = normalizeBotRoster([{ name: '张角', style: 'diplomatic' }]);
  assert.equal(weights.ok, true);
  assert.equal(weights.config.daily.maxActions, 3);
  assert.equal(roster.roster[0].style, 'diplomatic');
});

test('default bot config includes the plan section', () => {
  const config = defaultBotConfig();
  assert.equal(config.plan.surviveFoodDays, 1);
  assert.equal(config.plan.probeTroops, 3);
  assert.equal(config.plan.probeUnit, 'infantry');
  assert.equal(config.plan.minMarkets, 1);
  assert.equal(config.plan.minBarracks, 1);
  assert.equal(config.plan.fieldKeep, 0);
  assert.equal(config.plan.allowChip, 1);
  assert.equal(config.plan.switchHopeless, 1);
  assert.equal(config.plan.watchOtherBattles, 1);
  assert.equal(config.plan.abortMaxRatio, 1);
  assert.equal(config.plan.abortHopelessFight, 1);
  assert.equal(config.plan.expeditionLine, 0);
  assert.equal(config.plan.probeStep, 3);
  assert.equal(config.plan.chipMinAttackerLeft, 0);
  assert.equal(config.plan.chipDefenderDrop, 0);
  assert.equal(config.plan.rejectedTtlDays, 0);
});

test('missing plan section falls back to defaults', () => {
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.plan.probeTroops, 3);
  assert.equal(parsed.config.plan.probeUnit, 'infantry');
});

test('plan probe troops out of range is rejected', () => {
  const config = defaultBotConfig();
  config.plan.probeTroops = 0;
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /试探兵力/);
});

test('plan probe unit must be infantry archer or cavalry', () => {
  const config = defaultBotConfig();
  config.plan.probeUnit = 'spear';
  const parsed = normalizeBotConfig(config);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /试探兵种/);
});

test('plan defaults include probe cap, switch margin and memory days', () => {
  const plan = defaultBotPlanConfig();
  assert.equal(plan.maxProbeTimes, 2);
  assert.equal(plan.switchMargin, 8);
  assert.equal(plan.memoryDays, 6);
  assert.equal(plan.moodDays, 3);
});

test('default styles expose aggressive, steady and diplomatic tilts', () => {
  const styles = defaultBotStyles();
  assert.equal(styles.aggressive.attack > styles.steady.attack, true);
  assert.equal(styles.steady.farm > styles.aggressive.farm, true);
  assert.equal(styles.diplomatic.ally > styles.aggressive.ally, true);
});

test('normalize fills missing style defaults and rejects out of range probe cap', () => {
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.plan.maxProbeTimes, 2);
  assert.equal(parsed.config.styles.steady.farm, defaultBotStyles().steady.farm);
  const bad = readBotPlanConfig({ maxProbeTimes: 0 });
  assert.equal(bad.ok, false);
});

test('break defaults expose raid and vassal weights', async () => {
  const { defaultBotBreakConfig, defaultBotConfig } = await import('./botConfig.js');
  const br = defaultBotBreakConfig();
  assert.equal(br.threshold, 0);
  assert.equal(br.food, 40);
  assert.equal(br.ally, 40);
  assert.equal(br.moneyLine, 200);
  assert.equal(br.cityCap, 4);
  assert.equal(defaultBotConfig().break.threshold, 0);
});

test('normalize fills missing break defaults and rejects out of range threshold', async () => {
  const { normalizeBotConfig, readBotBreakConfig } = await import('./botConfig.js');
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.break.food, 40);
  const bad = readBotBreakConfig({ threshold: 101 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /阈值/);
});

test('alliance switches default on and seek rate defaults to 5', async () => {
  const { defaultBotLateConfig, defaultBotConfig, normalizeBotConfig, readBotLateConfig } = await import('./botConfig.js');
  assert.deepEqual(defaultBotLateConfig(), { allowAlly: 1, allowSplit: 1, seekRate: 5 });
  assert.equal(defaultBotConfig().late.seekRate, 5);
  const parsed = normalizeBotConfig({ daily: { maxActions: 3 } });
  assert.equal(parsed.ok, true);
  assert.equal(parsed.config.late.allowAlly, 1);
  assert.equal(parsed.config.late.allowSplit, 1);
  assert.equal(parsed.config.late.seekRate, 5);
  const off = readBotLateConfig({ allowAlly: 0, allowSplit: 0, seekRate: 0 });
  assert.equal(off.ok, true);
  assert.equal(off.config.seekRate, 0);
  const bad = readBotLateConfig({ seekRate: 101 });
  assert.equal(bad.ok, false);
  assert.match(bad.error, /寻求结盟概率/);
});
