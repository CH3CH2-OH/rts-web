import { api, send, state } from '../runtime.js';
import { replayNote } from '../replayFormat.js';
import { DEFAULT_CONFIG, normalizeConfig } from '../config-defaults.js';

export const httpClaims = [];
export function handleHttp() {
  return false;
}

const KINDS = Object.freeze({
  farm: { label: '农庄', bonus: 'foodBonusPercent' },
  market: { label: '市场', bonus: 'moneyBonusPercent' },
});

const CANCEL_LOSS = 20;

function kindOf(value) {
  return KINDS[value] ? value : '';
}

function estateRules(kind) {
  const key = kindOf(kind) || 'farm';
  const raw = typeof api.cfg === 'function' ? api.cfg() : {};
  const normalized = normalizeConfig({ [key]: raw && raw[key] }, {});
  return normalized[key] || DEFAULT_CONFIG[key];
}

function estateKey(x, y) {
  return `${Math.round(Number(x))},${Math.round(Number(y))}`;
}

function cityIndexAt(x, y) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  if (!map || !Array.isArray(map.grid)) return -1;
  const row = map.grid[y];
  if (!row) return -1;
  return api.tileIndexOfCode(api.tileCodeAt(row, x));
}

function cityAt(x, y) {
  const map = api.roomMap();
  const index = cityIndexAt(x, y);
  if (!map || index < 0) return null;
  return map.cities && map.cities[index] ? map.cities[index] : null;
}

function coreCell(city) {
  if (!city || !Number.isInteger(city.x) || !Number.isInteger(city.y)) return null;
  return { x: city.x, y: city.y };
}

function ownerUid(cityId) {
  const owner = state.cityOwners.get(String(cityId || ''));
  return owner === undefined || owner === null || owner === '' ? '' : owner;
}

function ownerPlayer(uid) {
  if (uid === undefined || uid === null || uid === '') return null;
  return state.players.get(uid) || state.players.get(Number(uid)) || state.players.get(String(uid)) || null;
}

function estateRepairState(row, now = Date.now()) {
  const wait = Math.max(0, Math.round(Number(estateRules(row && row.kind).repairCooldownMs) || 0));
  const at = Math.max(0, Math.round(Number(row && row.repairedAt) || 0));
  if (!at || wait <= 0) return { repairing: false, repairUntil: 0, repairCooldownMs: wait, now };
  return { repairing: true, repairUntil: at + wait, repairCooldownMs: wait, now };
}

/** 修复时间走完才把防御补满。0 毫秒的修复在付款时已经补满。 */
function settleEstateRepairs(now = Date.now()) {
  let changed = false;
  for (const row of [...state.estates.values()]) {
    const info = estateRepairState(row, now);
    if (!info.repairing || now < info.repairUntil) continue;
    const max = Math.max(0, Math.round(Number(estateRules(row.kind).defense) || 0));
    row.defenseLeft = max;
    delete row.repairedAt;
    changed = true;
  }
  return changed;
}

function repairCost(row) {
  const rules = estateRules(row && row.kind);
  const full = Math.max(0, Math.round(Number(rules.repairMoney) || 0));
  const max = Math.max(0, Math.round(Number(rules.defense) || 0));
  const left = Math.max(0, Math.min(max, Math.round(Number(row && row.defenseLeft) || 0)));
  const missing = Math.max(0, max - left);
  const money = max <= 0 || missing <= 0 || full <= 0 ? 0 : Math.ceil(full * missing / max);
  return { money, food: 0, troops: 0, honor: 0, premium: 0 };
}

function battleHere(x, y) {
  const key = estateKey(x, y);
  for (const battle of state.battles.values()) {
    if (battle && battle.estate && battle.estateKey === key) return battle;
  }
  return null;
}

function estateAt(x, y) {
  const row = state.estates.get(estateKey(x, y));
  if (!row || !kindOf(row.kind)) return null;
  const rules = estateRules(row.kind);
  const max = Math.max(0, Math.round(Number(rules.defense) || 0));
  const battle = battleHere(row.x, row.y);
  const owner = ownerUid(row.cityId);
  const player = ownerPlayer(owner);
  const repair = estateRepairState(row);
  return {
    kind: row.kind,
    cityId: String(row.cityId || ''),
    x: row.x,
    y: row.y,
    defenseLeft: Math.max(0, Math.round(Number(row.defenseLeft) || 0)),
    defenseMax: max,
    inBattle: !!battle,
    ownerUid: owner,
    ownerId: player ? player.id : '',
    repairMoney: repairCost({ ...row, defenseLeft: row.defenseLeft }).money,
    repairing: repair.repairing,
    repairUntil: repair.repairUntil,
    repairCooldownMs: repair.repairCooldownMs,
  };
}

function estateFriendly(march, owner) {
  if (!march || owner === undefined || owner === null || owner === '') return false;
  if (march.abandoned) return false;
  if (String(march.uid) === String(owner)) return true;
  return typeof api.factionRootUid === 'function'
    && api.factionRootUid(march.uid) === api.factionRootUid(owner);
}

/** 只有带着劫掠标记抵达的非己方部队才和建筑交战。路过的部队没有这个标记。 */
function estateShouldFight(march, row) {
  if (!march || !row) return false;
  if (String(march.plunderKey || '') !== estateKey(row.x, row.y)) return false;
  if (row.repairing || row.defenseLeft <= 0) return false;
  if (estateFriendly(march, row.ownerUid)) return false;
  return true;
}

function setEstateDefense(x, y, left) {
  const row = state.estates.get(estateKey(x, y));
  if (!row) return;
  const max = Math.max(0, Math.round(Number(estateRules(row.kind).defense) || 0));
  row.defenseLeft = Math.max(0, Math.min(max, Math.round(Number(left) || 0)));
}

function estateSnapshot() {
  return [...state.estates.entries()];
}

function restoreEstates(entries) {
  state.estates = new Map(Array.isArray(entries) ? entries : []);
}

function chineseOrdinal(value) {
  const digits = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];
  const n = Math.max(1, Math.round(Number(value) || 1));
  if (n <= 10) return ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n];
  if (n < 20) return `十${n === 10 ? '' : digits[n - 10]}`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${digits[tens]}十${ones ? digits[ones] : ''}`;
}

function estatePublic() {
  const counts = new Map();
  return [...state.estates.values()].map((row) => {
    const pub = estateAt(row.x, row.y);
    if (!pub) return null;
    const bucket = `${pub.cityId}:${pub.kind}`;
    const n = (counts.get(bucket) || 0) + 1;
    counts.set(bucket, n);
    const rules = estateRules(pub.kind);
    return {
      ...pub,
      name: `${KINDS[pub.kind].label}${chineseOrdinal(n)}`,
      buildMoney: Math.max(0, Math.round(Number(row.buildMoney) || 0)),
      bonusPercent: Math.max(0, Math.round(Number(rules[KINDS[pub.kind].bonus]) || 0)),
    };
  }).filter(Boolean);
}

/** 完好的农庄加成这座城的粮，完好的市场加成这座城的钱。损毁的不算。 */
function estateBonusOf(cityId) {
  const id = String(cityId || '');
  let foodPercent = 0;
  let moneyPercent = 0;
  let farmPercent = 0;
  let marketPercent = 0;
  let farms = 0;
  let markets = 0;
  for (const row of state.estates.values()) {
    if (!row || String(row.cityId) !== id) continue;
    if (Math.round(Number(row.defenseLeft) || 0) <= 0) continue;
    const rules = estateRules(row.kind);
    if (row.kind === 'farm') {
      const percent = Math.max(0, Math.round(Number(rules.foodBonusPercent) || 0));
      farms += 1;
      farmPercent = percent;
      foodPercent += percent;
    }
    if (row.kind === 'market') {
      const percent = Math.max(0, Math.round(Number(rules.moneyBonusPercent) || 0));
      markets += 1;
      marketPercent = percent;
      moneyPercent += percent;
    }
  }
  return {
    foodPercent,
    moneyPercent,
    farm: { percent: farmPercent, count: farms },
    market: { percent: marketPercent, count: markets },
  };
}

function shiftCityGoods(cityId, key, delta) {
  const id = String(cityId || '');
  const amount = Math.round(Number(delta) || 0);
  if (!id || !amount || (key !== 'money' && key !== 'food')) return 0;
  let stock = state.cityResources.get(id);
  if (!stock) {
    stock = { money: 0, food: 0, troops: 0 };
    state.cityResources.set(id, stock);
  }
  stock[key] = Math.round(Number(stock[key]) || 0) + amount;
  return amount;
}

/** 农庄扣粮，市场扣钱。从建筑所属城池扣除，允许扣成负数，再记入领奖部队出发的城。 */
function grantEstateReward(cityId, kind, fromCityId) {
  const id = String(cityId || '');
  const source = String(fromCityId || '');
  const rules = estateRules(kindOf(kind) || 'farm');
  const gift = rules.plunder || {};
  const money = Math.max(0, Math.round(Number(gift.money) || 0));
  const food = Math.max(0, Math.round(Number(gift.food) || 0));
  if (source) {
    if (money) shiftCityGoods(source, 'money', -money);
    if (food) shiftCityGoods(source, 'food', -food);
  }
  if (id && typeof api.addCityStock === 'function') {
    if (money) api.addCityStock(id, 'money', money);
    if (food) api.addCityStock(id, 'food', food);
  }
  return { money, food, cityId: id, fromCityId: source };
}

function reply(p, ok, action, text, cityId, x, y, kind) {
  send(p.ws, { t: 'toast', text });
  send(p.ws, { t: 'estate-result', ok, action, text, cityId, x, y, kind });
}

/** 建造、修复和拆除退款都走这座城自己的钱，不扣玩家总账。 */
function cityLedger(cityId) {
  const id = String(cityId || '');
  if (typeof api.cityStockOf === 'function') return api.cityStockOf(id);
  let stock = state.cityResources.get(id);
  if (!stock) {
    stock = { money: 0, food: 0, troops: 0 };
    if (id) state.cityResources.set(id, stock);
  }
  return stock;
}

function payCityMoney(cityId, amount) {
  const need = Math.max(0, Math.round(Number(amount) || 0));
  const stock = cityLedger(cityId);
  const have = Math.max(0, Math.floor(Number(stock.money) || 0));
  if (have < need) return false;
  stock.money = have - need;
  return true;
}

function refundCityMoney(cityId, amount) {
  const back = Math.max(0, Math.round(Number(amount) || 0));
  if (back <= 0 || !cityId) return;
  if (typeof api.addCityStock === 'function') {
    api.addCityStock(cityId, 'money', back);
    return;
  }
  const stock = cityLedger(cityId);
  stock.money = Math.max(0, Math.floor(Number(stock.money) || 0)) + back;
}

function cellTaken(x, y) {
  if (state.estates.has(estateKey(x, y))) return true;
  return typeof api.fortressAt === 'function' && !!api.fortressAt(x, y);
}

function onEstateBuild(p, msg) {
  const kind = kindOf(msg.kind);
  const label = kind ? KINDS[kind].label : '建筑';
  if (!kind) return reply(p, false, 'build', '不能建造这种建筑', '', 0, 0, '');
  if (state.phase !== 'playing') return reply(p, false, 'build', '对局未在进行中', '', 0, 0, kind);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  if (String(ownerUid(cityId)) !== String(p.uid)) return reply(p, false, 'build', '这不是你的城池', cityId, x, y, kind);
  const city = cityAt(x, y);
  if (!city || String(city.id) !== cityId) return reply(p, false, 'build', '这一格不属于这座城', cityId, x, y, kind);
  const core = coreCell(city);
  if (core && core.x === x && core.y === y) return reply(p, false, 'build', `核心格不能建造${label}`, cityId, x, y, kind);
  if (cellTaken(x, y)) return reply(p, false, 'build', '这一格已经有建筑', cityId, x, y, kind);
  const rules = estateRules(kind);
  const defense = Math.max(0, Math.round(Number(rules.defense) || 0));
  if (defense <= 0) return reply(p, false, 'build', `本局不能建造${label}`, cityId, x, y, kind);
  const cost = { money: Math.max(0, Math.round(Number(rules.buildMoney) || 0)), food: 0, troops: 0, honor: 0, premium: 0 };
  if (!payCityMoney(cityId, cost.money)) return reply(p, false, 'build', `这座城的钱不够，不能建造${label}`, cityId, x, y, kind);
  state.estates.set(estateKey(x, y), { kind, cityId, x, y, defenseLeft: defense, buildMoney: cost.money });
  replayNote(api.recordReplayAction, p, 'estate', { name: label }, { x, y });
  reply(p, true, 'build', `已在「${city.name || '城池'}」的 (${x},${y}) 建造${label}，防御 ${defense}`, cityId, x, y, kind);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

function onEstateRepair(p, msg) {
  const kind = kindOf(msg.kind);
  const label = kind ? KINDS[kind].label : '建筑';
  if (state.phase !== 'playing') return reply(p, false, 'repair', '对局未在进行中', '', 0, 0, kind);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  const row = estateAt(x, y);
  if (!row || row.cityId !== cityId || (kind && row.kind !== kind)) return reply(p, false, 'repair', `这座${label}不存在`, cityId, x, y, kind);
  if (String(row.ownerUid) !== String(p.uid)) return reply(p, false, 'repair', '这不是你的城池', cityId, x, y, row.kind);
  if (row.inBattle) return reply(p, false, 'repair', `这座${KINDS[row.kind].label}正在交战，不能修复`, cityId, x, y, row.kind);
  if (row.repairing) {
    const left = Math.max(1, Math.ceil((row.repairUntil - Date.now()) / 1000));
    return reply(p, false, 'repair', `这座${KINDS[row.kind].label}还在修复，还需 ${left} 秒`, cityId, x, y, row.kind);
  }
  if (row.defenseLeft >= row.defenseMax) return reply(p, false, 'repair', `${KINDS[row.kind].label}是完好的，不用修复`, cityId, x, y, row.kind);
  const cost = repairCost(row);
  if (!payCityMoney(cityId, cost.money)) return reply(p, false, 'repair', `这座城的钱不够，不能修复${KINDS[row.kind].label}`, cityId, x, y, row.kind);
  const wait = Math.max(0, Math.round(Number(row.repairCooldownMs) || 0));
  const stored = state.estates.get(estateKey(x, y));
  if (wait <= 0) {
    setEstateDefense(x, y, row.defenseMax);
    reply(p, true, 'repair', `${KINDS[row.kind].label}已修复，防御 ${row.defenseMax}`, cityId, x, y, row.kind);
  } else if (stored) {
    stored.repairedAt = Date.now();
    reply(p, true, 'repair', `${KINDS[row.kind].label}开始修复，时间结束后恢复防御`, cityId, x, y, row.kind);
  }
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

function onEstateDemolish(p, msg) {
  const kind = kindOf(msg.kind);
  const label = kind ? KINDS[kind].label : '建筑';
  if (state.phase !== 'playing') return reply(p, false, 'demolish', '对局未在进行中', '', 0, 0, kind);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  const row = estateAt(x, y);
  if (!row || row.cityId !== cityId || (kind && row.kind !== kind)) return reply(p, false, 'demolish', `这座${label}不存在`, cityId, x, y, kind);
  if (String(row.ownerUid) !== String(p.uid)) return reply(p, false, 'demolish', '这不是你的城池', cityId, x, y, row.kind);
  if (row.inBattle) return reply(p, false, 'demolish', `这座${KINDS[row.kind].label}正在交战，不能拆除`, cityId, x, y, row.kind);
  const stored = state.estates.get(estateKey(x, y));
  const paid = Math.max(0, Math.round(Number(stored && stored.buildMoney) || Number(estateRules(row.kind).buildMoney) || 0));
  const back = Math.floor((paid * (100 - CANCEL_LOSS)) / 100);
  const name = (estatePublic().find((item) => item.x === x && item.y === y) || {}).name || KINDS[row.kind].label;
  state.estates.delete(estateKey(x, y));
  refundCityMoney(cityId, back);
  const lossText = CANCEL_LOSS > 0 ? `（折损 ${CANCEL_LOSS}%）` : '';
  reply(p, true, 'demolish', `已拆除${name}，返还 钱 ${back}${lossText}`, cityId, x, y, row.kind);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

export const wsHandlers = {
  'estate-build': onEstateBuild,
  'estate-repair': onEstateRepair,
  'estate-demolish': onEstateDemolish,
};

Object.assign(api, {
  estateRules,
  estateAt,
  estateFriendly,
  estateShouldFight,
  setEstateDefense,
  estateSnapshot,
  restoreEstates,
  estatePublic,
  estateBonusOf,
  grantEstateReward,
  settleEstateRepairs,
});
