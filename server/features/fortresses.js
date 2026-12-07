import { api, send, state } from '../runtime.js';
import { DEFAULT_CONFIG, normalizeConfig } from '../config-defaults.js';

export const httpClaims = [];
export function handleHttp() {
  return false;
}

function fortressRules() {
  const raw = typeof api.cfg === 'function' ? api.cfg() : {};
  return (raw && raw.fortress) || normalizeConfig({}, {}).fortress || DEFAULT_CONFIG.fortress;
}

function fortressKey(x, y) {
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

function fortressRepairCost(row) {
  const full = Math.max(0, Math.round(Number(fortressRules().repairMoney) || 0));
  const max = Math.max(0, Math.round(Number(row && row.absorbMax) || 0));
  const left = Math.max(0, Math.min(max, Math.round(Number(row && row.absorbLeft) || 0)));
  const missing = Math.max(0, max - left);
  const money = max <= 0 || missing <= 0 || full <= 0 ? 0 : Math.ceil(full * missing / max);
  return { money, food: 0, troops: 0, honor: 0, premium: 0 };
}

function fortressAt(x, y) {
  const row = state.fortresses.get(fortressKey(x, y));
  if (!row) return null;
  const max = Math.max(0, Math.round(Number(fortressRules().absorb) || 0));
  const battle = [...state.battles.values()].find((item) => item && item.fortress && item.fortressKey === fortressKey(x, y));
  let absorbLeft = Math.max(0, Math.round(Number(row.absorbLeft) || 0));
  if (battle && typeof api.battleCountsAt === 'function') {
    absorbLeft = Math.max(0, Math.round(Number(api.battleCountsAt(battle, Date.now()).defenseLeft) || 0));
  }
  return {
    cityId: String(row.cityId || ''),
    x: row.x,
    y: row.y,
    absorbLeft,
    absorbMax: max,
    inBattle: !!battle,
    ownerUid: ownerUid(row.cityId),
    repairMoney: fortressRepairCost({ absorbLeft, absorbMax: max }).money,
  };
}

function fortressFriendly(march, owner) {
  if (!march || owner === undefined || owner === null || owner === '') return false;
  if (march.abandoned) return false;
  if (String(march.uid) === String(owner)) return true;
  return typeof api.factionRootUid === 'function'
    && api.factionRootUid(march.uid) === api.factionRootUid(owner);
}

function setFortressAbsorb(x, y, left) {
  const row = state.fortresses.get(fortressKey(x, y));
  if (!row) return;
  const max = Math.max(0, Math.round(Number(fortressRules().absorb) || 0));
  row.absorbLeft = Math.max(0, Math.min(max, Math.round(Number(left) || 0)));
}

function fortressSnapshot() {
  return [...state.fortresses.entries()];
}

function restoreFortresses(entries) {
  state.fortresses = new Map(Array.isArray(entries) ? entries : []);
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

const FORTRESS_CANCEL_LOSS = 20;

function fortressPublic() {
  const counts = new Map();
  return [...state.fortresses.values()].map((row) => {
    const pub = fortressAt(row.x, row.y);
    if (!pub) return null;
    const n = (counts.get(pub.cityId) || 0) + 1;
    counts.set(pub.cityId, n);
    return { ...pub, name: `堡垒${chineseOrdinal(n)}`, buildMoney: Math.max(0, Math.round(Number(row.buildMoney) || 0)) };
  }).filter(Boolean);
}

function reply(p, ok, action, text, cityId, x, y) {
  send(p.ws, { t: 'toast', text });
  send(p.ws, { t: 'fortress-result', ok, action, text, cityId, x, y });
}

function onFortressBuild(p, msg) {
  if (state.phase !== 'playing') return reply(p, false, 'build', '对局未在进行中', '', 0, 0);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  if (String(ownerUid(cityId)) !== String(p.uid)) return reply(p, false, 'build', '这不是你的城池', cityId, x, y);
  const city = cityAt(x, y);
  if (!city || String(city.id) !== cityId) return reply(p, false, 'build', '这一格不属于这座城', cityId, x, y);
  const core = coreCell(city);
  if (core && core.x === x && core.y === y) return reply(p, false, 'build', '核心格不能建造堡垒', cityId, x, y);
  if (state.fortresses.has(fortressKey(x, y))) return reply(p, false, 'build', '这一格已经有堡垒', cityId, x, y);
  const rules = fortressRules();
  const absorb = Math.max(0, Math.round(Number(rules.absorb) || 0));
  if (absorb <= 0) return reply(p, false, 'build', '本局不能建造堡垒', cityId, x, y);
  const cost = { money: Math.max(0, Math.round(Number(rules.buildMoney) || 0)), food: 0, troops: 0, honor: 0, premium: 0 };
  if (!api.canAffordCost(p.uid, cost)) return reply(p, false, 'build', '钱不够，不能建造堡垒', cityId, x, y);
  api.payCost(p.uid, cost);
  state.fortresses.set(fortressKey(x, y), { cityId, x, y, absorbLeft: absorb, buildMoney: cost.money });
  if (typeof api.engageFortressAt === 'function') api.engageFortressAt(x, y, Date.now());
  reply(p, true, 'build', `已在「${city.name || '城池'}」的 (${x},${y}) 建造堡垒，可抵消 ${absorb} 兵力`, cityId, x, y);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

function onFortressRepair(p, msg) {
  if (state.phase !== 'playing') return reply(p, false, 'repair', '对局未在进行中', '', 0, 0);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  const row = fortressAt(x, y);
  if (!row || row.cityId !== cityId) return reply(p, false, 'repair', '这座堡垒不存在', cityId, x, y);
  if (String(row.ownerUid) !== String(p.uid)) return reply(p, false, 'repair', '这不是你的城池', cityId, x, y);
  if (row.inBattle) return reply(p, false, 'repair', '这座堡垒正在交战，不能修复', cityId, x, y);
  if (row.absorbLeft >= row.absorbMax) return reply(p, false, 'repair', '堡垒是完好的，不用修复', cityId, x, y);
  const cost = fortressRepairCost(row);
  if (!api.canAffordCost(p.uid, cost)) return reply(p, false, 'repair', '钱不够，不能修复堡垒', cityId, x, y);
  api.payCost(p.uid, cost);
  setFortressAbsorb(x, y, row.absorbMax);
  reply(p, true, 'repair', `堡垒已修复，可抵消 ${row.absorbMax} 兵力`, cityId, x, y);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

function onFortressDemolish(p, msg) {
  if (state.phase !== 'playing') return reply(p, false, 'demolish', '对局未在进行中', '', 0, 0);
  const cityId = String(msg.cityId || '');
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  const row = fortressAt(x, y);
  if (!row || row.cityId !== cityId) return reply(p, false, 'demolish', '这座堡垒不存在', cityId, x, y);
  if (String(row.ownerUid) !== String(p.uid)) return reply(p, false, 'demolish', '这不是你的城池', cityId, x, y);
  if (row.inBattle) return reply(p, false, 'demolish', '这座堡垒正在交战，不能拆除', cityId, x, y);
  const stored = state.fortresses.get(fortressKey(x, y));
  const paid = Math.max(0, Math.round(Number(stored && stored.buildMoney) || Number(fortressRules().buildMoney) || 0));
  const back = Math.floor((paid * (100 - FORTRESS_CANCEL_LOSS)) / 100);
  const name = (fortressPublic().find((item) => item.x === x && item.y === y) || {}).name || '堡垒';
  state.fortresses.delete(fortressKey(x, y));
  if (back > 0 && typeof api.ensureRoundResources === 'function') {
    const purse = api.ensureRoundResources(p.uid);
    purse.money = Math.max(0, Math.round(Number(purse.money) || 0)) + back;
  }
  const lossText = FORTRESS_CANCEL_LOSS > 0 ? `（折损 ${FORTRESS_CANCEL_LOSS}%）` : '';
  reply(p, true, 'demolish', `已拆除${name}，返还 钱 ${back}${lossText}`, cityId, x, y);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
  if (typeof api.broadcastMarchState === 'function') api.broadcastMarchState();
  if (typeof api.saveRoundSnapshotNow === 'function') api.saveRoundSnapshotNow();
}

export const wsHandlers = {
  'fortress-build': onFortressBuild,
  'fortress-repair': onFortressRepair,
  'fortress-demolish': onFortressDemolish,
};

Object.assign(api, {
  fortressRules,
  fortressAt,
  fortressRepairCost,
  fortressFriendly,
  setFortressAbsorb,
  fortressSnapshot,
  restoreFortresses,
  fortressPublic,
});
