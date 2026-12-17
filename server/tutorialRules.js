import { citiesTouch } from './attackTarget.js';

function cityLevel(city) {
  return Math.max(1, Math.min(10, Number(city && city.level) || 1));
}

function nonNegInt(value) {
  return Number.isInteger(value) && value >= 0;
}

function levelOne(cities) {
  return cities.filter((city) => city && city.id && cityLevel(city) === 1);
}

export function tutorialLayout(input) {
  const map = input && input.map;
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  const at = input && input.cityIndexAt;
  if (!map || typeof at !== 'function') return null;
  const ones = levelOne(cities);
  for (const cityA of ones) {
    for (const cityN of cities) {
      if (!cityN || !cityN.id || cityN.id === cityA.id) continue;
      if (!citiesTouch(map, cityA, cityN, at)) continue;
      for (const cityB of ones) {
        if (cityB.id === cityA.id || cityB.id === cityN.id) continue;
        return { cityA: cityA.id, cityB: cityB.id, cityN: cityN.id };
      }
    }
  }
  return null;
}

function fieldOf(buildings) {
  return (Array.isArray(buildings) ? buildings : []).find((row) => (
    row && row.enabled !== false && row.id === 'field' && row.name === '田地'
  )) || null;
}

export function tutorialRuleError(input) {
  const sample = input || {};
  if (!tutorialLayout(sample)) return '需要两座不同的 1 级城，以及另一座和玩家主城共边的城';
  const lords = Array.isArray(sample.lords) ? sample.lords : [];
  if (lords.length < 2) return '至少两名主公';
  const field = fieldOf(sample.buildings);
  if (!field) return '建筑目录里没有田地';
  const costMoney = Number(field.costMoney);
  const costFood = Number(field.costFood);
  const costTroops = Number(field.costTroops) || 0;
  const costHonor = Number(field.costHonor) || 0;
  if (!nonNegInt(costMoney) || !nonNegInt(costFood) || costTroops > 0 || costHonor > 0) {
    return '田地的建造消耗只能是钱或粮';
  }
  const fixed = sample.fixed || {};
  const pay = fixed.recruitPayKind;
  if (pay !== 'money' && pay !== 'food') return '步兵费用只能是这座城的钱或粮';
  const price = Number(fixed.recruitPrice);
  if (!Number.isInteger(price) || price < 1) return '步兵费用只能是这座城的钱或粮';
  const moneyNeed = costMoney + (pay === 'money' ? price : 0);
  const foodNeed = costFood + (pay === 'food' ? price : 0);
  const startMoney = Number(fixed.startMoney) || 0;
  const startFood = Number(fixed.startFood) || 0;
  if (startMoney < moneyNeed || startFood < foodNeed) {
    return '主城开局的钱粮不够建造 1 座田地并招 1 个步兵';
  }
  if ((Number(fixed.cabinetMax) || 0) < 1) return '内阁人数上限至少 1';
  return '';
}

/** 出征记上一笔时，兵力已经离开城池，要把刚派出的数量加回去再和最大兵力比。 */
export function tutorialMarchCap(stock, reserved, qty, departed) {
  const available = Math.max(0, Math.floor(Number(stock) || 0) - Math.max(0, Math.floor(Number(reserved) || 0)));
  const sent = Math.max(0, Math.floor(Number(qty) || 0));
  return Math.max(0, available + (departed ? sent : 0));
}

function same(progress, step, ok, error) {
  return {
    ok,
    step,
    error,
    cityA: progress.cityA,
    cityN: progress.cityN,
    cityHigh: progress.cityHigh,
  };
}

export function tutorialAdvance(progress, action) {
  const current = progress || {};
  const step = current.step;
  const act = action || {};
  if (act.kind === 'skip') return same(current, 'done', true, '');
  const deny = same(current, step, false, '请按引导操作');
  if (step === 'farm' && act.kind === 'build' && act.cityId === current.cityA && act.buildingId === 'field') {
    return same(current, 'recruit', true, '');
  }
  if (
    step === 'recruit'
    && act.kind === 'recruit'
    && act.cityId === current.cityA
    && act.unitType === 'infantry'
    && act.qty === 1
    && act.continuous === false
  ) {
    return same(current, 'wait', true, '');
  }
  if (
    step === 'wait'
    && act.kind === 'troop'
    && act.cityId === current.cityA
    && act.unitType === 'infantry'
    && Number(act.done) >= 1
  ) {
    return same(current, 'march', true, '');
  }
  if (
    step === 'march'
    && act.kind === 'march'
    && act.fromCityId === current.cityA
    && act.targetCityId === current.cityN
    && act.unitType === 'infantry'
    && Number(act.qty) >= 1
    && Number(act.qty) === Number(act.maxQty)
  ) {
    return same(current, 'occupy', true, '');
  }
  if (step === 'occupy' && act.kind === 'capture' && act.cityId === current.cityN) {
    return same(current, 'captured', true, '');
  }
  if (step === 'captured' && act.kind === 'ack') return same(current, 'cabinet', true, '');
  if (step === 'cabinet' && act.kind === 'ack') return same(current, 'high', true, '');
  if (step === 'transport' && act.kind === 'saw') return same(current, 'high', true, '');
  if (
    step === 'high'
    && act.kind === 'march'
    && act.conscript === true
    && act.targetCityId
    && act.targetCityId === current.cityHigh
  ) {
    return same(current, 'own', true, '');
  }
  if (
    step === 'own'
    && act.kind === 'march'
    && act.conscript !== true
    && act.targetCityId
    && act.targetCityId === current.cityHigh
    && Number(act.qty) >= 1
  ) {
    return same(current, 'highOccupy', true, '');
  }
  if (
    (step === 'high' || step === 'own' || step === 'highOccupy')
    && act.kind === 'capture'
    && act.cityId === current.cityHigh
  ) {
    return same(current, 'finish', true, '');
  }
  if (step === 'finish' && act.kind === 'ack') return same(current, 'done', true, '');
  return deny;
}
