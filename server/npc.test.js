import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clampActionCost,
  packNpcStore,
  unpackNpcStore,
  normalizeNpcCatalog,
} from './npc.js';
import { normalizeConfig, rebelPriceLevelCost, rebelPriceUpgradeCost } from './config-defaults.js';

test('抽卡消耗缺省为 0，非法数字被丢掉', () => {
  assert.deepEqual(clampActionCost(null), {
    money: 0, food: 0, troops: 0, honor: 0, premium: 0,
  });
  assert.deepEqual(clampActionCost({ money: 12.6, food: -3, honor: '8', premium: 1e9 }), {
    money: 13, food: 0, troops: 0, honor: 8, premium: 1000000,
  });
});

test('旧存档没有抽卡消耗时按不消耗读取，保存时写回', () => {
  const packed = packNpcStore([], { breedDays: 3, growthDays: 5, breedLimit: 1 });
  assert.deepEqual(packed.drawCost, { money: 0, food: 0, troops: 0, honor: 0, premium: 0 });
  const unpacked = unpackNpcStore({ npcs: [], breedDays: 4, growthDays: 6, breedLimit: 2, drawCost: { money: 20, premium: 1 } });
  assert.equal(unpacked.drawCost.money, 20);
  assert.equal(unpacked.drawCost.premium, 1);
  assert.equal(unpacked.drawCost.food, 0);
  assert.deepEqual(unpackNpcStore([]).drawCost.honor, 0);
});

test('名单不再保存单个 NPC 的结婚、离婚、繁衍消耗', () => {
  const parsed = normalizeNpcCatalog([{
    id: 'npc-a',
    name: '阿竹',
    gender: 'female',
    quality: 'R',
    politics: 1,
    commerce: 2,
    military: 3,
    marryPremium: 9,
    breedHonor: 7,
    divorceMoney: 4,
  }]);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.list[0].marryPremium, undefined);
  assert.equal(parsed.list[0].breedHonor, undefined);
  assert.equal(parsed.list[0].divorceMoney, undefined);
});

test('结婚、离婚、繁衍消耗随游戏规则保存，缺省为 0', () => {
  const fresh = normalizeConfig({}, {});
  assert.deepEqual(fresh.npcMarryCost, { money: 0, food: 0, troops: 0, premium: 0, honor: 0 });
  assert.equal(fresh.npcDivorceCost.food, 0);
  assert.equal(fresh.npcBreedCost.honor, 0);
  const next = normalizeConfig({
    npcMarryCost: { money: 12, premium: 1 },
    npcDivorceCost: { food: 3 },
    npcBreedCost: { honor: 4, troops: 5 },
  }, {});
  assert.equal(next.npcMarryCost.money, 12);
  assert.equal(next.npcMarryCost.premium, 1);
  assert.equal(next.npcMarryCost.food, 0);
  assert.equal(next.npcDivorceCost.food, 3);
  assert.equal(next.npcBreedCost.honor, 4);
  assert.equal(next.npcBreedCost.troops, 5);
});

test('劫掠百分比随游戏规则保存，缺省为 40', () => {
  assert.equal(normalizeConfig({}, {}).raidPercent, 40);
  assert.equal(normalizeConfig({ raidPercent: 15 }, {}).raidPercent, 15);
  assert.equal(normalizeConfig({ raidPercent: 140 }, {}).raidPercent, 100);
  assert.equal(normalizeConfig({}, { raidPercent: 0 }).raidPercent, 0);
});

test('劫掠钱粮百分比和拆建筑开关随游戏规则保存', () => {
  const fresh = normalizeConfig({}, {});
  assert.equal(fresh.raidMoneyPercent, 40);
  assert.equal(fresh.raidFoodPercent, 40);
  assert.equal(fresh.raidDemolishInnerBuildings, false);
  assert.equal(fresh.raidDemolishOuterBuildings, false);
  assert.equal(fresh.raidDemolishBuildings, false);
  const legacy = normalizeConfig({ raidPercent: 15 }, {});
  assert.equal(legacy.raidMoneyPercent, 15);
  assert.equal(legacy.raidFoodPercent, 15);
  assert.equal(legacy.raidPercent, 15);
  const split = normalizeConfig({ raidMoneyPercent: 10, raidFoodPercent: 25, raidPercent: 15, raidDemolishBuildings: true }, {});
  assert.equal(split.raidMoneyPercent, 10);
  assert.equal(split.raidFoodPercent, 25);
  assert.equal(split.raidPercent, 10);
  assert.equal(split.raidDemolishInnerBuildings, true);
  assert.equal(split.raidDemolishOuterBuildings, true);
  assert.equal(split.raidDemolishBuildings, true);
  const kept = normalizeConfig({}, { raidPercent: 0, raidDemolishBuildings: true });
  assert.equal(kept.raidMoneyPercent, 0);
  assert.equal(kept.raidFoodPercent, 0);
  assert.equal(kept.raidDemolishInnerBuildings, true);
  assert.equal(kept.raidDemolishOuterBuildings, true);
  assert.equal(kept.raidDemolishBuildings, true);
  const innerOnly = normalizeConfig({ raidDemolishInnerBuildings: true, raidDemolishOuterBuildings: false }, {});
  assert.equal(innerOnly.raidDemolishInnerBuildings, true);
  assert.equal(innerOnly.raidDemolishOuterBuildings, false);
  assert.equal(innerOnly.raidDemolishBuildings, false);
  const outerOnly = normalizeConfig(
    { raidDemolishOuterBuildings: true },
    { raidDemolishBuildings: true },
  );
  assert.equal(outerOnly.raidDemolishInnerBuildings, false);
  assert.equal(outerOnly.raidDemolishOuterBuildings, true);
  assert.equal(outerOnly.raidDemolishBuildings, false);
  assert.equal(normalizeConfig({ raidFoodPercent: 0, raidPercent: 15 }, {}).raidFoodPercent, 0);
  assert.equal(normalizeConfig({ raidMoneyPercent: 140, raidFoodPercent: -3 }, {}).raidMoneyPercent, 100);
  assert.equal(normalizeConfig({ raidMoneyPercent: 140, raidFoodPercent: -3 }, {}).raidFoodPercent, 0);
});

test('劫掠荣誉消耗随游戏规则保存，缺省为 10', () => {
  assert.equal(normalizeConfig({}, {}).raidHonorCost, 10);
  assert.equal(normalizeConfig({ raidHonorCost: 25 }, {}).raidHonorCost, 25);
  assert.equal(normalizeConfig({ raidHonorCost: 0 }, {}).raidHonorCost, 0);
  assert.equal(normalizeConfig({ raidHonorCost: 99999 }, {}).raidHonorCost, 9999);
  assert.equal(normalizeConfig({}, { raidHonorCost: 3 }).raidHonorCost, 3);
});

test('内阁人数上限随游戏规则保存', () => {
  assert.equal(normalizeConfig({}, {}).cabinetMax, 3);
  assert.equal(normalizeConfig({}, {}).cabinetRebelCost.money, 150);
  assert.equal(normalizeConfig({ cabinetRebelCost: { money: 20, food: 3 } }, {}).cabinetRebelCost.food, 3);
  assert.equal(normalizeConfig({}, { rebelCost: { money: 80, food: 0, troops: 0, premium: 0, honor: 0 } }).cabinetRebelCost.money, 150);
  assert.equal(normalizeConfig({ cabinetMax: 0 }, {}).cabinetMax, 0);
  assert.equal(normalizeConfig({ cabinetMax: 8 }, {}).cabinetMax, 8);
  assert.equal(normalizeConfig({ cabinetMax: 200 }, {}).cabinetMax, 99);
  assert.equal(normalizeConfig({}, { cabinetMax: 5 }).cabinetMax, 5);
  assert.equal(normalizeConfig({}, {}).cabinetApplyCooldownSeconds, 30);
  assert.equal(normalizeConfig({ cabinetApplyCooldownSeconds: 0 }, {}).cabinetApplyCooldownSeconds, 0);
  assert.equal(normalizeConfig({ cabinetApplyCooldownSeconds: 90 }, {}).cabinetApplyCooldownSeconds, 90);
  assert.equal(normalizeConfig({ cabinetApplyCooldownSeconds: 9999 }, {}).cabinetApplyCooldownSeconds, 600);
  assert.equal(normalizeConfig({}, { cabinetApplyCooldownSeconds: 12 }).cabinetApplyCooldownSeconds, 12);
});

test('叛乱代价等级随游戏规则保存', () => {
  const fresh = normalizeConfig({}, {});
  assert.equal(fresh.rebelPriceMax, 0);
  assert.equal(fresh.cabinetRebelPriceMax, 0);
  assert.equal(fresh.rebelPriceLevels.length, 1);
  assert.equal(fresh.rebelCost.money, 150);
  assert.equal(fresh.cityDefense.levels.length, 1);
  assert.equal(fresh.cityDefense.levels[0].absorb, 5);
  assert.equal(fresh.cityDefense.levels[0].cost.money, 100);
  assert.equal(rebelPriceLevelCost(fresh, 'vassal', 0).money, 150);
  assert.equal(rebelPriceLevelCost(fresh, 'vassal', 1).money, 150);
  const trimmed = normalizeConfig({
    rebelPriceMax: 1,
    rebelCost: { money: 80 },
    rebelPriceLevels: [{ rebel: { money: 20 }, upgrade: { food: 8 } }],
    cabinetRebelPriceMax: 0,
  }, {});
  assert.equal(trimmed.rebelPriceLevels.length, 2);
  assert.equal(trimmed.rebelPriceLevels[0].rebel.money, 80);
  assert.equal(trimmed.rebelPriceLevels[1].rebel.money, 20);
  assert.equal(trimmed.rebelPriceLevels[1].upgrade.food, 8);
  assert.equal(trimmed.rebelCost.money, 80);
  assert.equal(trimmed.cabinetRebelPriceLevels.length, 1);
  assert.equal(trimmed.cabinetRebelPriceLevels[0].rebel.money, 150);
  assert.equal(rebelPriceLevelCost(trimmed, 'vassal', 1).money, 20);
  assert.equal(rebelPriceLevelCost(trimmed, 'cabinet', 1).money, 150);
  const current = normalizeConfig({
    rebelPriceMax: 1,
    rebelPriceLevels: [
      { rebel: { money: 40 } },
      { rebel: { money: 90 }, upgrade: { food: 5 } },
    ],
  }, {});
  assert.equal(current.rebelPriceLevels[0].rebel.money, 40);
  assert.equal(current.rebelCost.money, 40);
  assert.equal(rebelPriceUpgradeCost(current, 'vassal', 1).food, 5);
  assert.equal(normalizeConfig({ rebelPriceMax: 99 }, {}).rebelPriceMax, 10);
  const defense = normalizeConfig({
    cityDefense: {
      levels: [
        { level: 1, absorb: 2, cost: { money: 1 } },
        { level: 2, absorb: 4, cost: { money: 2 } },
      ],
    },
  }, {});
  assert.equal(defense.cityDefense.levels.length, 2);
  assert.equal(defense.cityDefense.levels[1].absorb, 4);
  assert.equal(defense.cityDefense.levels[1].cost.money, 2);
  assert.equal(defense.cityDefense.levels[0].repairCost.money, 50);
  assert.equal(defense.cityDefense.levels[1].repairCost.money, 50);
  const sharedRepair = normalizeConfig({
    cityDefense: {
      levels: [
        { level: 1, absorb: 5, cost: { money: 1 } },
        { level: 2, absorb: 6, cost: { money: 2 } },
      ],
      repairCost: { money: 80, food: 3 },
    },
  }, {});
  assert.equal(sharedRepair.cityDefense.levels[1].repairCost.money, 80);
  assert.equal(sharedRepair.cityDefense.levels[1].repairCost.food, 3);
  const leveled = normalizeConfig({
    cityDefense: {
      levels: [
        { level: 1, absorb: 5, cost: { money: 100 }, repairCost: { money: 10, food: 1 } },
        { level: 2, absorb: 8, cost: { money: 200 }, repairCost: { money: 30, food: 4, troops: 2 } },
      ],
      repairCost: { money: 50 },
    },
  }, {});
  assert.equal(leveled.cityDefense.levels[0].repairCost.money, 10);
  assert.equal(leveled.cityDefense.levels[0].repairCost.food, 1);
  assert.equal(leveled.cityDefense.levels[1].cost.money, 200);
  assert.equal(leveled.cityDefense.levels[1].repairCost.money, 30);
  assert.equal(leveled.cityDefense.levels[1].repairCost.food, 4);
  assert.equal(leveled.cityDefense.levels[1].repairCost.troops, 2);
  const again = normalizeConfig(leveled, {});
  assert.equal(again.cityDefense.levels[1].cost.money, 200);
  assert.equal(again.cityDefense.levels[1].repairCost.money, 30);
  assert.equal(again.cityDefense.levels[0].repairCost.money, 10);
  const padded = Array.from({ length: 12 }, (_, index) => ({ level: index + 1, absorb: 1 }));
  assert.equal(normalizeConfig({ cityDefense: { levels: padded } }, {}).cityDefense.levels.length, 10);
});

test('征召倒计时随游戏规则保存', () => {
  assert.equal(normalizeConfig({}, {}).vassalDecisionSeconds, 15);
  assert.equal(normalizeConfig({ vassalDecisionSeconds: 30 }, {}).vassalDecisionSeconds, 30);
  assert.equal(normalizeConfig({ vassalDecisionSeconds: 0 }, {}).vassalDecisionSeconds, 1);
  assert.equal(normalizeConfig({ vassalDecisionSeconds: 9999 }, {}).vassalDecisionSeconds, 600);
  assert.equal(normalizeConfig({}, { vassalDecisionSeconds: 8 }).vassalDecisionSeconds, 8);
  assert.equal(normalizeConfig({}, {}).conscriptMarchSeconds, 60);
  assert.equal(normalizeConfig({ conscriptMarchSeconds: 90 }, {}).conscriptMarchSeconds, 90);
  assert.equal(normalizeConfig({ conscriptMarchSeconds: 0 }, {}).conscriptMarchSeconds, 1);
  assert.equal(normalizeConfig({}, {}).conscriptCooldownSeconds, 30);
  assert.equal(normalizeConfig({}, {}).reliefRejectSeconds, 30);
  assert.equal(normalizeConfig({}, {}).reliefDispatchSeconds, 30);
  assert.equal(normalizeConfig({ reliefDispatchSeconds: 45 }, {}).reliefDispatchSeconds, 45);
  assert.equal(normalizeConfig({ reliefRejectSeconds: 0 }, {}).reliefRejectSeconds, 1);
  assert.equal(normalizeConfig({ reliefDispatchSeconds: 9999 }, {}).reliefDispatchSeconds, 600);
  assert.equal(normalizeConfig({}, {}).aidRejectSeconds, 30);
  assert.equal(normalizeConfig({}, {}).aidDispatchSeconds, 30);
  assert.equal(normalizeConfig({ aidDispatchSeconds: 45 }, {}).aidDispatchSeconds, 45);
  assert.equal(normalizeConfig({ aidRejectSeconds: 0 }, {}).aidRejectSeconds, 1);
  assert.equal(normalizeConfig({ aidDispatchSeconds: 9999 }, {}).aidDispatchSeconds, 600);
  assert.equal(normalizeConfig({ conscriptCooldownSeconds: 0 }, {}).conscriptCooldownSeconds, 0);
  assert.equal(normalizeConfig({ conscriptCooldownSeconds: 9999 }, {}).conscriptCooldownSeconds, 600);
});

test('行军速度按毫秒保存，旧的秒数乘 1000', () => {
  assert.equal(normalizeConfig({}, {}).marchMsPerTile, 1000);
  assert.equal(normalizeConfig({ marchMsPerTile: 250 }, {}).marchMsPerTile, 250);
  assert.equal(normalizeConfig({ marchSecondsPerTile: 2 }, {}).marchMsPerTile, 2000);
  assert.equal(normalizeConfig({ marchMsPerTile: 400, marchSecondsPerTile: 8 }, {}).marchMsPerTile, 400);
  assert.equal(normalizeConfig({ marchMsPerTile: 0 }, {}).marchMsPerTile, 1);
  assert.equal(normalizeConfig({}, { marchMsPerTile: 1500 }).marchMsPerTile, 1500);
});

test('己方城池移速加成随游戏规则保存，缺省为 0', () => {
  assert.equal(normalizeConfig({}, {}).ownCityMarchBonusPercent, 0);
  assert.equal(normalizeConfig({ ownCityMarchBonusPercent: 100 }, {}).ownCityMarchBonusPercent, 100);
  assert.equal(normalizeConfig({ ownCityMarchBonusPercent: -5 }, {}).ownCityMarchBonusPercent, 0);
  assert.equal(normalizeConfig({ ownCityMarchBonusPercent: 9999 }, {}).ownCityMarchBonusPercent, 300);
  assert.equal(normalizeConfig({}, { ownCityMarchBonusPercent: 40 }).ownCityMarchBonusPercent, 40);
});

test('城内移动速度单独保存，旧的城池加成折成毫秒', () => {
  assert.equal(normalizeConfig({}, {}).marchInsideMsPerTile, 1000);
  assert.equal(normalizeConfig({ marchInsideMsPerTile: 400 }, {}).marchInsideMsPerTile, 400);
  assert.equal(normalizeConfig({ marchMsPerTile: 1000, ownCityMarchBonusPercent: 100 }, {}).marchInsideMsPerTile, 500);
  assert.equal(normalizeConfig({ marchInsideMsPerTile: 0 }, {}).marchInsideMsPerTile, 1);
  assert.equal(normalizeConfig({}, { marchInsideMsPerTile: 800 }).marchInsideMsPerTile, 800);
});

test('分封领地奖励随游戏规则保存，缺省为 0', () => {
  const reward = normalizeConfig({
    enfeoffReward: { money: 20, food: 5, troops: 1, premium: 2, honor: 8 },
  }, {}).enfeoffReward;
  assert.equal(reward.money, 20);
  assert.equal(reward.food, 5);
  assert.equal(reward.troops, 1);
  assert.equal(reward.premium, 2);
  assert.equal(reward.honor, 8);
  assert.equal(normalizeConfig({}, {}).enfeoffReward.money, 0);
  assert.equal(normalizeConfig({ enfeoffReward: { honor: 99999 } }, {}).enfeoffReward.honor, 9999);
  assert.equal(normalizeConfig({}, { enfeoffReward: { money: 7, food: 0, troops: 0, premium: 0, honor: 0 } }).enfeoffReward.money, 7);
});

test('折损速度按毫秒保存，旧的秒数乘 1000', () => {
  assert.equal(normalizeConfig({}, {}).battleLossMs, 1000);
  assert.equal(normalizeConfig({ battleLossMs: 250 }, {}).battleLossMs, 250);
  assert.equal(normalizeConfig({ battleLossSeconds: 0.5 }, {}).battleLossMs, 500);
  assert.equal(normalizeConfig({ battleLossMs: 800, battleLossSeconds: 2 }, {}).battleLossMs, 800);
  assert.equal(normalizeConfig({ battleLossMs: 0 }, {}).battleLossMs, 1);
  assert.equal(normalizeConfig({ battleLossMs: 999999 }, {}).battleLossMs, 60000);
  assert.equal(normalizeConfig({}, { battleLossMs: 1500 }).battleLossMs, 1500);
  assert.deepEqual(normalizeConfig({}, {}).battleLossTiers, []);
  assert.deepEqual(
    normalizeConfig({
      battleLossTiers: [
        { troops: 500, percent: 150, multiplier: 2 },
        { troops: 20, percent: 200 },
        { troops: 20, percent: 300 },
        { troops: -1, percent: 50 },
      ],
    }, {}).battleLossTiers,
    [
      { troops: 0, percent: 50 },
      { troops: 20, percent: 300 },
      { troops: 500, percent: 150 },
    ],
  );
  assert.deepEqual(normalizeConfig({}, {}).battleDamageLevels, []);
  assert.deepEqual(
    normalizeConfig({
      battleDamageLevels: [
        { times: 5, multiplier: 8 },
        { times: 2 },
        { times: 2, multiplier: 4 },
        { times: 1, multiplier: 9 },
        { times: 100, multiplier: 3 },
        { times: 6, multiplier: '' },
        { times: 0.5, multiplier: 0.5 },
        { times: 1.5, multiplier: 2.5 },
        { times: 0, multiplier: 4 },
      ],
    }, {}).battleDamageLevels,
    [
      { times: 5, multiplier: 8 },
      { times: 2, multiplier: 2 },
      { times: 2, multiplier: 4 },
      { times: 1, multiplier: 9 },
      { times: 6, multiplier: 0 },
    ],
  );
});

test('招兵时间按毫秒保存，旧的游戏天数按一天多少秒换算', () => {
  assert.equal(normalizeConfig({}, {}).recruitCooldownMs, 10000);
  assert.equal(normalizeConfig({ recruitCooldownMs: 2500 }, {}).recruitCooldownMs, 2500);
  assert.equal(normalizeConfig({ recruitCooldownMs: 0 }, {}).recruitCooldownMs, 0);
  assert.equal(normalizeConfig({ recruitCooldownDays: 2, daySeconds: 10 }, {}).recruitCooldownMs, 20000);
  assert.equal(normalizeConfig({ recruitCooldownSeconds: 3, daySeconds: 10 }, {}).recruitCooldownMs, 3000);
  assert.equal(normalizeConfig({ recruitCooldownMs: 800, recruitCooldownDays: 9 }, {}).recruitCooldownMs, 800);
  assert.equal(normalizeConfig({}, { recruitCooldownMs: 1500 }).recruitCooldownMs, 1500);
});

test('运输冷却按毫秒保存，旧的游戏天数按一天多少秒换算', () => {
  assert.equal(normalizeConfig({}, {}).transportCooldownMs, 10000);
  assert.equal(normalizeConfig({ transportCooldownMs: 2500 }, {}).transportCooldownMs, 2500);
  assert.equal(normalizeConfig({ transportCooldownMs: 0 }, {}).transportCooldownMs, 0);
  assert.equal(normalizeConfig({ transportCooldownDays: 2, daySeconds: 10 }, {}).transportCooldownMs, 20000);
  assert.equal(normalizeConfig({ transportCooldownSeconds: 3, daySeconds: 10 }, {}).transportCooldownMs, 3000);
  assert.equal(normalizeConfig({ transportCooldownMs: 800, transportCooldownDays: 9 }, {}).transportCooldownMs, 800);
  assert.equal(normalizeConfig({}, { transportCooldownMs: 1500 }).transportCooldownMs, 1500);
});

test('关闭胜利倒计时的时限默认不关闭', () => {
  assert.equal(normalizeConfig({}, {}).victoryCountdownCutoffMs, 0);
  assert.equal(normalizeConfig({ victoryCountdownCutoffMs: 3_600_000 }, {}).victoryCountdownCutoffMs, 3_600_000);
  assert.equal(normalizeConfig({ victoryCountdownCutoffMs: 0 }, { victoryCountdownCutoffMs: 5000 }).victoryCountdownCutoffMs, 0);
  assert.equal(normalizeConfig({ victoryCountdownCutoffMs: -1 }, {}).victoryCountdownCutoffMs, 0);
  assert.equal(normalizeConfig({ victoryCountdownCutoffMs: 9_999_999_999 }, {}).victoryCountdownCutoffMs, 604_800_000);
  assert.equal(normalizeConfig({}, { victoryCountdownCutoffMs: 120_000 }).victoryCountdownCutoffMs, 120_000);
});

test('迁都冷却按毫秒保存', () => {
  assert.equal(normalizeConfig({}, {}).capitalMoveCooldownMs, 10000);
  assert.equal(normalizeConfig({ capitalMoveCooldownMs: 2500 }, {}).capitalMoveCooldownMs, 2500);
  assert.equal(normalizeConfig({ capitalMoveCooldownMs: 0 }, {}).capitalMoveCooldownMs, 0);
  assert.equal(normalizeConfig({}, { capitalMoveCooldownMs: 1500 }).capitalMoveCooldownMs, 1500);
});

test('抽卡消耗、繁衍天数、繁衍次数、成长天数随游戏规则保存', () => {
  const fresh = normalizeConfig({}, {});
  assert.equal(fresh.npcBreedDays, 3);
  assert.equal(fresh.npcGrowthDays, 5);
  assert.equal(fresh.npcBreedLimit, 1);
  assert.deepEqual(fresh.npcDrawCost, { money: 0, food: 0, troops: 0, honor: 0, premium: 0 });
  const next = normalizeConfig({
    npcBreedDays: 9,
    npcGrowthDays: 12,
    npcBreedLimit: 0,
    npcDrawCost: { money: 30, premium: 2 },
  }, {});
  assert.equal(next.npcBreedDays, 9);
  assert.equal(next.npcGrowthDays, 12);
  assert.equal(next.npcBreedLimit, 0);
  assert.equal(next.npcDrawCost.money, 30);
  assert.equal(next.npcDrawCost.premium, 2);
  assert.equal(next.npcDrawCost.food, 0);
  const kept = normalizeConfig({}, next);
  assert.equal(kept.npcBreedDays, 9);
  assert.equal(kept.npcBreedLimit, 0);
  assert.equal(kept.npcDrawCost.money, 30);
});
