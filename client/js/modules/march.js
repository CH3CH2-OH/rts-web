/**
 * 攻打 / 出征
 * - 「攻打」按钮打开右侧「攻打面板」（与城池面板同尺寸），画布切攻击光标，再次点击收回
 * - 面板里点选目标城池或点地图选目标，选出兵城池 / 野外驻军并逐项填数量，确认后发给服务端
 * - 服务端算最短路径、行军速度并广播给所有对局玩家
 * - 本模块同时接收 march-state，供 view.js 绘制所有玩家的行军路线
 */

import { bridgeHopState, bridgeTouches, hopFromSchedule, hopsAgree, mergeBridgeWindows, scheduleBias } from '../bridgeMarch.js';
import { acceptHoverTip } from '../longPressTip.js';
import { toLayoutX, toLayoutY } from '../stageScale.js';
import { blocksMarch, cellAttrAt, slowsMarch, SLOW_MARCH_FACTOR } from '../cellAttrs.js';
import { net } from '../net.js';
import { garrisonSendRows, marchKindLabel } from '../unitKinds.js';
import { unitIconFile } from '../troopMarkers.js';
import { applyOwnMarchCommands, createInspectCell, renderTroopPanel, runOwnMarchCommand, syncInspectCell } from './troopPanel.js';
import { notifyPanelOpen, onPanelOpen, schedulePaint } from './panelBus.js';
import { isSlitOpen, syncSlit } from './panelMotion.js';
import {
  tileIndexOfCode,
  tileCodeAt,
  cityTileChar,
  attackState,
  getGameMap,
  inGameView,
  lobby,
  marchView,
  me,
  syncMarchClock,
  resetMarchClock,
  myResources,
  myDecoys,
  refs,
  relations,
  reinforcePick,
  retargetPick,
  roundRoster,
  myCities,
  roundClock,
  occupationShieldOf,
} from './state.js';
import { pushInGameToast } from './gameToast.js';
import { applyAvatar } from './avatar.js';
import { beginCityAid, buildAidButton, closeCityAidMenu, createReliefButton, prepareAidCancelButton } from './vassal.js';

export { beginCityAid, closeCityAidMenu };

let dialog = null;

/**
 * 攻打选中格的高亮闪烁。
 * pending：左键已选、尚未出征，取消攻打就清掉。
 * committed：已经出征，闪到这场城池交战结束（召回或出征被拒也会停）。
 */
const ATTACK_FLASH_CONFIRM_MS = 4000;
export const attackCellFlash = {
  pending: null,
  committed: [],
};

function occupationShieldNotice(city) {
  const row = occupationShieldOf(city && city.id);
  if (!row) return '';
  const dayMs = Math.max(1000, (Number(roundClock.daySeconds) || 10) * 1000);
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const left = Math.max(1, Math.ceil((Number(row.until) - now) / dayMs));
  return `「${(city && city.name) || '城池'}」处于占领保护，还需 ${left} 天才能攻打`;
}

function sameFactionPlayer(playerId) {
  const id = String(playerId || '');
  if (!id) return false;
  for (const member of factionPlayerIds()) {
    if (String(member) === id) return true;
  }
  return false;
}

/** 弃城派出的部队视为非己方，驻军也可以追击。 */
function abandonedMarch(march) {
  return !!(march && march.abandoned);
}

/** 只追非己方势力的行军、返程和驻军。同一势力的部队不能追，驻军也不能被攻击。 */
export function canChaseMarch(march) {
  if (!march) return false;
  if (!abandonedMarch(march) && me.id && String(march.playerId) === String(me.id)) return false;
  if (Math.max(0, Number(march.troops) || 0) <= 0) return false;
  if (march.status !== 'marching' && march.status !== 'returning' && march.status !== 'garrison') return false;
  if (march.status === 'garrison' && (march.battleId || march.seizeHold)) return false;
  if (abandonedMarch(march)) return true;
  return !sameFactionPlayer(march.playerId);
}

export function chaseBlockText(march) {
  if (!abandonedMarch(march) && sameFactionPlayer(march && march.playerId)) {
    return march.status === 'garrison' ? '不能追击同一势力的驻军' : '不能追击同一势力的部队';
  }
  return '这支部队当前不能追击';
}

function friendlyGarrisonOnCell(x, y) {
  for (const march of marchView.marches || []) {
    if (!march || march.status !== 'garrison' || march.battleId || march.seizeHold) continue;
    const cell = march.target || march.from;
    if (!cell || Number(cell.x) !== x || Number(cell.y) !== y) continue;
    if (march.abandoned) return false;
    if (sameFactionPlayer(march.playerId)) return true;
  }
  return false;
}

function isOwnMarch(march) {
  if (!march) return false;
  if (march.abandoned) return false;
  if (march.isOwn === true) return true;
  if (me.id && String(march.playerId) === String(me.id)) return true;
  if (me.uid && march.uid != null && String(march.uid) === String(me.uid)) return true;
  return false;
}

function attackMarchStillOut(march, item) {
  if (!isOwnMarch(march) || march.role !== 'attack') return false;
  if (march.status === 'returning' || march.status === 'garrison') return false;
  if (item.cityId && String(march.targetCityId || '') === item.cityId) return true;
  const target = march.target;
  return !!(target && target.x === item.x && target.y === item.y);
}

function cityBattleForFlash(battle, item) {
  if (!battle || battle.field || !item.cityId) return false;
  return String(battle.cityId || '') === item.cityId;
}

function ownCityBattle(battle, item, marches) {
  if (!cityBattleForFlash(battle, item)) return false;
  const attackerId = battle.attacker && battle.attacker.id;
  if (me.id && attackerId && String(attackerId) === String(me.id)) return true;
  return marches.some(
    (march) => isOwnMarch(march) && march.battleId && march.battleId === battle.id,
  );
}

/** 按当前行军 / 交战快照决定哪些已出征的格子还要闪 */
export function syncAttackCellFlash(now = Date.now()) {
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
  attackCellFlash.committed = attackCellFlash.committed.filter((item) => {
    const stillOut = marches.some((march) => attackMarchStillOut(march, item));
    const fighting = battles.some((battle) => ownCityBattle(battle, item, marches));
    if (stillOut) item.sawMarch = true;
    if (fighting) item.sawBattle = true;
    if (item.sawBattle && !fighting) return false;
    if (item.sawMarch && !stillOut && !fighting) return false;
    if (!item.sawMarch && !fighting && now - item.bornAt > ATTACK_FLASH_CONFIRM_MS) return false;
    return true;
  });
}

export function attackFlashCells() {
  syncAttackCellFlash(Date.now());
  const cells = [];
  const seen = new Set();
  const add = (cell) => {
    if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) return;
    const key = `${cell.x},${cell.y}`;
    if (seen.has(key)) return;
    seen.add(key);
    cells.push({ x: cell.x, y: cell.y });
  };
  add(attackCellFlash.pending);
  for (const item of attackCellFlash.committed) add(item);
  return cells;
}

function setAttackPickFlash(cell) {
  attackCellFlash.pending = cell && Number.isInteger(cell.x) && Number.isInteger(cell.y)
    ? { x: cell.x, y: cell.y }
    : null;
}

function clearAttackPickFlash() {
  attackCellFlash.pending = null;
}

function commitAttackCellFlash(cell, cityId) {
  attackCellFlash.pending = null;
  if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) return;
  attackCellFlash.committed.push({
    x: cell.x,
    y: cell.y,
    cityId: String(cityId || ''),
    sawMarch: false,
    sawBattle: false,
    bornAt: Date.now(),
  });
}

function resetAttackCellFlash() {
  attackCellFlash.pending = null;
  attackCellFlash.committed = [];
}

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function mixRoute(hash, value) {
  return Math.imul(hash ^ (value | 0), 16777619);
}

function mixRouteText(hash, text) {
  const source = String(text || '');
  let next = mixRoute(hash, source.length);
  for (let i = 0; i < source.length; i += 1) next = mixRoute(next, source.charCodeAt(i));
  return next;
}

function mixRoutePath(hash, path) {
  const cells = Array.isArray(path) ? path : [];
  let next = mixRoute(hash, cells.length);
  for (let i = 0; i < cells.length; i += 1) {
    const cell = cells[i];
    next = mixRoute(next, cell && cell.x);
    next = mixRoute(next, cell && cell.y);
  }
  return next;
}

/** 路线、状态、颜色没变时不加重画版本。 */
function marchRouteSignature(rows) {
  let hash = 2166136261;
  const list = Array.isArray(rows) ? rows : [];
  hash = mixRoute(hash, list.length);
  for (let i = 0; i < list.length; i += 1) {
    const march = list[i];
    if (!march) continue;
    hash = mixRouteText(hash, march.id);
    hash = mixRoute(hash, numberOrZero(march.troops) > 0 ? 1 : 0);
    hash = mixRouteText(hash, march.status);
    hash = mixRouteText(hash, march.role);
    hash = mixRouteText(hash, march.color);
    hash = mixRoutePath(hash, march.path);
    hash = mixRoutePath(hash, march.returnPath);
    hash = mixRoutePath(hash, march.trail);
  }
  return hash;
}

function marchScheduleKey(march) {
  const path = march && march.status === 'returning' && Array.isArray(march.returnPath) && march.returnPath.length
    ? march.returnPath
    : (march && march.path);
  const steps = march && Array.isArray(march.stepMs) ? march.stepMs : [];
  return [
    march && march.status,
    Number(march && march.startAt) || 0,
    Number(march && march.arriveAt) || 0,
    Array.isArray(path) ? path.length : 0,
    steps.length,
  ].join('|');
}

function replaceMarchSnapshot(rows) {
  const previous = new Map((marchView.marches || []).map((march) => [march && march.id, march]));
  const next = liveMarches(rows);
  for (const march of next) {
    const prior = previous.get(march.id);
    if (!prior || marchScheduleKey(prior) !== marchScheduleKey(march)) continue;
    march.timeBias = Number(prior.timeBias) || 0;
  }
  const signature = marchRouteSignature(next);
  if (signature !== marchView.routeSignature) {
    marchView.routeSignature = signature;
    marchView.routeVersion += 1;
  }
  marchView.marches = next;
}

/**
 * 只保留仍有兵、并且已经可以出现在地图上的部队。
 * 城破后等待设置留守的部队先不进地图和部队列表；设置完成后剩余兵力返程，那时再出现。
 * 服务端历史上可能残留兵力为 0 的部队记录（粮耗裁兵只置 0 未删除）。
 */
function liveMarches(rows) {
  return (Array.isArray(rows) ? rows : []).filter(
    (row) => row && numberOrZero(row.troops) > 0 && row.seizeHold !== true,
  );
}

function cityAtCell(map, x, y) {
  if (!map || !Array.isArray(map.grid)) return null;
  const row = map.grid[y];
  if (!row) return null;
  const index = tileIndexOfCode(tileCodeAt(row, x));
  if (index < 0) return null;
  return map.cities[index] || null;
}

function playerCitiesOf(player) {
  if (!player) return [];
  return Array.isArray(player.cities) && player.cities.length
    ? player.cities
    : player.city
      ? [player.city]
      : [];
}

function ownerOfCity(cityId) {
  return roundRoster.players.find((p) => playerCitiesOf(p).some((city) => city.id === cityId)) || null;
}

/**
 * 攻打模式下鼠标所在格的高亮：
 * own = 己方势力核心（红），core = 接壤可攻打的核心（绿），
 * far = 不接壤的核心（灰），shield = 占领保护中的核心（不能选为攻打目标），
 * empty = 空格（黄）。
 */
export function attackHoverKind(x, y) {
  const map = getGameMap();
  const city = cityAtCell(map, x, y);
  const isCore = !!(
    city
    && Number.isInteger(city.x)
    && Number.isInteger(city.y)
    && city.x === x
    && city.y === y
  );
  if (!isCore) return city ? 'empty' : 'off';
  const owner = ownerOfCity(city.id);
  if (owner && factionPlayerIds().has(owner.id)) return cityInBattle(city.id) ? 'relief' : 'own';
  if (ownFactionAttacking(city)) return 'assist';
  if (occupationShieldOf(city.id)) return 'shield';
  if (!attackTargetTouches(map, city)) return 'far';
  return 'core';
}

/** 同一势力（宗主链顶端相同）的所有本局玩家 id；含宗主、各级附庸与平级附庸 */
function factionPlayerIds() {
  const parent = new Map();
  for (const row of relations.list || []) {
    if (row && row.vassalId && row.lordId) parent.set(row.vassalId, row.lordId);
  }
  const rootOf = (id) => {
    let cursor = id;
    const seen = new Set();
    while (cursor && parent.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = parent.get(cursor);
    }
    return cursor;
  };
  const myRoot = rootOf(me.id);
  const ids = new Set([myRoot]);
  for (const p of roundRoster.players) {
    if (rootOf(p.id) === myRoot) ids.add(p.id);
  }
  return ids;
}

/** 自己拥有的城池；实际扣兵只从这些城池出发 */
function ownCities() {
  const self = roundRoster.players.find((p) => p.id === me.id);
  return self ? playerCitiesOf(self) : [];
}

/** 同势力所有城池。附庸属于领主的势力，前线按这些城判断是否接壤 */
function factionCities() {
  const ids = factionPlayerIds();
  const out = [];
  for (const p of roundRoster.players) {
    if (ids.has(p.id)) out.push(...playerCitiesOf(p));
  }
  return out;
}

/** 与服务端 hexNeighbors 同规则（odd-r 偏移），只用于本地预判 */
function hexNeighbors(x, y, width, height) {
  const even = y % 2 === 0;
  const dirs = even
    ? [[1, 0], [-1, 0], [0, -1], [-1, -1], [0, 1], [-1, 1]]
    : [[1, 0], [-1, 0], [0, -1], [1, -1], [0, 1], [1, 1]];
  const out = [];
  for (const [dx, dy] of dirs) {
    const nx = x + dx;
    const ny = y + dy;
    if (nx >= 0 && nx < width && ny >= 0 && ny < height) out.push({ x: nx, y: ny });
  }
  return out;
}

/** 两座城的领地是否六边形相邻。攻打目标只看这个，不看能不能跨海走到。 */
function citiesAdjacent(map, cityA, cityB) {
  if (!map || !cityA || !cityB || cityA.id === cityB.id) return false;
  const indexA = (map.cities || []).findIndex((c) => c && c.id === cityA.id);
  const indexB = (map.cities || []).findIndex((c) => c && c.id === cityB.id);
  if (indexA < 0 || indexB < 0) return false;
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      if (tileIndexOfCode(tileCodeAt(map.grid[y], x)) !== indexA) continue;
      for (const n of hexNeighbors(x, y, map.width, map.height)) {
        if (tileIndexOfCode(tileCodeAt(map.grid[n.y], n.x)) === indexB) return true;
      }
    }
  }
  return false;
}

/** 攻打目标的前线：本势力全部城池，含领主、自己和同势力附庸 */
function attackFrontCities() {
  return factionCities();
}

function attackTargetTouches(map, city) {
  return attackFrontCities().some((front) => citiesAdjacent(map, front, city));
}

/** 城名已经带「城」就不再加。 */
function cityStationName(name) {
  const text = String(name || '').trim() || '城池';
  return text.endsWith('城') ? text : `${text}城`;
}

function stationCityLabel(name) {
  const text = String(name || '').trim();
  return text || '—';
}

function defenderArmyTitle(cityName) {
  return `${cityStationName(cityName)}守军`;
}

function namedArmyTitle(march, cityName) {
  const named = String(march && march.name || '').trim();
  if (named) return named;
  return defenderArmyTitle(cityName);
}

function marchFactionKey(march) {
  const id = String((march && march.playerId) || '');
  if (!id) return '';
  const player = (roundRoster.players || []).find((row) => row && String(row.id) === id);
  if (player && player.factionRootId !== undefined && player.factionRootId !== null && String(player.factionRootId) !== '') {
    return `f:${player.factionRootId}`;
  }
  const parent = new Map();
  for (const row of relations.list || []) {
    if (row && row.vassalId && row.lordId) parent.set(String(row.vassalId), String(row.lordId));
  }
  let cursor = id;
  const seen = new Set();
  while (parent.has(cursor) && !seen.has(cursor)) {
    seen.add(cursor);
    cursor = parent.get(cursor);
  }
  return `f:${cursor}`;
}

function marchClockNow() {
  if (marchView.serverNow && marchView.receivedAt) {
    return marchView.serverNow + (Date.now() - marchView.receivedAt);
  }
  return Date.now();
}

/** 部队当前所在格。优先用服务器记下的格子；旧快照没有格子时才按路程进度估算。 */
function marchStandCell(march) {
  if (!march) return null;
  if (march.cell && Number.isInteger(march.cell.x) && Number.isInteger(march.cell.y)) return march.cell;
  if (march.status === 'garrison') return march.target || march.from || null;
  const path = march.status === 'returning'
    ? (Array.isArray(march.returnPath) && march.returnPath.length
      ? march.returnPath
      : [...(Array.isArray(march.path) ? march.path : [])].reverse())
    : (Array.isArray(march.path) ? march.path : []);
  if (path.length <= 1) return path[0] || march.from || march.target || null;
  const steps = Array.isArray(march.stepMs) && march.stepMs.length === path.length - 1 ? march.stepMs : null;
  const startAt = Number(march.startAt) || 0;
  const arriveAt = Number(march.arriveAt) || startAt;
  const now = marchClockNow();
  const windows = mergeBridgeWindows(march.bridgeHolds, marchView.bridges);
  const map = getGameMap();
  if (windows.length && bridgeTouches(path, windows, (cell) => {
    const city = cell && map ? cityAtCell(map, cell.x, cell.y) : null;
    return city && city.id ? String(city.id) : '';
  }, marchFactionKey(march))) {
    const sim = bridgeHopState(path, steps, startAt, now, windows, (cell) => {
      const city = cell && map ? cityAtCell(map, cell.x, cell.y) : null;
      return city && city.id ? String(city.id) : '';
    }, marchFactionKey(march));
    return path[sim.done ? path.length - 1 : sim.index] || path[0];
  }
  const t = Math.max(0, Math.min(1, (now - startAt) / Math.max(1, arriveAt - startAt)));
  let index = Math.min(path.length - 1, Math.floor(t * (path.length - 1)));
  if (steps) {
    const total = steps.reduce((sum, ms) => sum + Math.max(1, Number(ms) || 1), 0);
    let remain = t * total;
    index = 0;
    for (let i = 0; i < steps.length; i += 1) {
      const ms = Math.max(1, Number(steps[i]) || 1);
      if (remain <= ms || i === steps.length - 1) {
        index = remain >= ms ? Math.min(path.length - 1, i + 1) : i;
        break;
      }
      remain -= ms;
    }
  }
  return path[index] || path[0];
}

export function stationNameOf(march, fallback) {
  const map = getGameMap();
  const cell = marchStandCell(march);
  const city = cell && map ? cityAtCell(map, cell.x, cell.y) : null;
  if (march && march.conscripting) return stationCityLabel(city && city.name);
  return stationCityLabel((city && city.name) || fallback || (march && march.homeCityName) || '');
}

/** 城池核心格（与服务端 cityCore 同口径） */
function cityCoreOf(city) {
  if (!city) return null;
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return { x: city.x, y: city.y };
  const map = getGameMap();
  if (!map || !Array.isArray(map.cities) || !Array.isArray(map.grid)) return null;
  const index = map.cities.findIndex((item) => item && item.id === city.id);
  const code = cityTileChar(index);
  if (!code) return null;
  for (let y = 0; y < map.height; y += 1) {
    const row = map.grid[y];
    if (!row) continue;
    for (let x = 0; x < map.width; x += 1) {
      if (tileCodeAt(row, x) === code) return { x, y };
    }
  }
  return null;
}

function cellExistsOnMap(map, x, y) {
  if (!map || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  const row = map.grid && map.grid[y];
  if (typeof row !== 'string' || x * 2 + 2 > row.length) return false;
  const code = tileCodeAt(row, x);
  if (code === '..' || code === '.') return true;
  return tileIndexOfCode(code) >= 0;
}

function marchableCellOnMap(map, x, y) {
  if (!cellExistsOnMap(map, x, y)) return false;
  return tileIndexOfCode(tileCodeAt(map.grid[y], x)) >= 0;
}

function coreBlockOnMap(map) {
  const blocked = new Uint8Array(map.width * map.height);
  const cities = Array.isArray(map.cities) ? map.cities : [];
  for (let i = 0; i < cities.length; i += 1) {
    const core = cityCoreOf(cities[i]);
    if (!core) continue;
    if (core.x < 0 || core.y < 0 || core.x >= map.width || core.y >= map.height) continue;
    blocked[core.y * map.width + core.x] = 1;
  }
  return blocked;
}

function insideMsPerTile() {
  const cfg = lobby.config || {};
  const n = Math.round(Number(cfg.marchInsideMsPerTile));
  if (Number.isFinite(n) && n > 0) return Math.min(60000, Math.max(1, n));
  const outside = stepMsPerTile();
  return outside > 0 ? outside : 1;
}

/** 城内速度覆盖的城：自己的主城、副城，自己内阁成员的主城、副城，以及自己作为内阁时领主的主城、副城。 */
function insideSpeedCityIds() {
  const ids = new Set();
  const addCities = (player) => {
    for (const city of playerCitiesOf(player)) {
      if (city && city.id) ids.add(String(city.id));
    }
  };
  addCities(roundRoster.players.find((item) => item && item.id === me.id));
  for (const row of relations.list || []) {
    if (!row || row.cabinet !== true) continue;
    if (String(row.lordId) === String(me.id)) {
      addCities(roundRoster.players.find((item) => item && String(item.id) === String(row.vassalId)));
    } else if (String(row.vassalId) === String(me.id)) {
      addCities(roundRoster.players.find((item) => item && String(item.id) === String(row.lordId)));
    }
  }
  return ids;
}

function insideSpeedFastMask(map) {
  const fast = new Uint8Array(map.width * map.height);
  const ids = insideSpeedCityIds();
  if (!ids.size) return fast;
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      const city = cityAtCell(map, x, y);
      if (city && ids.has(String(city.id))) fast[y * map.width + x] = 1;
    }
  }
  return fast;
}

function routeHeapPush(heap, item) {
  heap.push(item);
  let node = heap.length - 1;
  while (node > 0) {
    const parent = (node - 1) >> 1;
    const a = heap[node];
    const b = heap[parent];
    if (!(a.c < b.c || (a.c === b.c && a.h < b.h))) break;
    heap[node] = b;
    heap[parent] = a;
    node = parent;
  }
}

function routeHeapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (!heap.length) return top;
  heap[0] = last;
  let node = 0;
  for (;;) {
    const left = node * 2 + 1;
    const right = left + 1;
    let best = node;
    const before = (a, b) => a.c < b.c || (a.c === b.c && a.h < b.h);
    if (left < heap.length && before(heap[left], heap[best])) best = left;
    if (right < heap.length && before(heap[right], heap[best])) best = right;
    if (best === node) break;
    const swap = heap[node];
    heap[node] = heap[best];
    heap[best] = swap;
    node = best;
  }
  return top;
}

/**
 * 与服务端最短耗时路线同口径。自己的城、内阁成员的城，以及内阁成员所在领主的城里用城内速度。
 * 面板只用这个估算格数和天数，真正路线仍由服务端计算。
 */
function mapRoutePlan(map, from, to) {
  if (!map || !from || !to || !Array.isArray(map.grid)) return null;
  const { width, height } = map;
  if (!marchableCellOnMap(map, from.x, from.y) || !marchableCellOnMap(map, to.x, to.y)) return null;
  const startIdx = from.y * width + from.x;
  const goalIdx = to.y * width + to.x;
  if (startIdx === goalIdx) return { steps: 0, ms: 0 };
  const outside = Math.max(1, stepMsPerTile() || 1);
  const inside = Math.max(1, insideMsPerTile());
  const fast = insideSpeedFastMask(map);
  const blocked = coreBlockOnMap(map);
  if (map.cellAttrs) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (blocksMarch(cellAttrAt(map.cellAttrs, x, y))) blocked[y * width + x] = 1;
      }
    }
  }
  const dist = new Float64Array(width * height);
  const hops = new Int32Array(width * height);
  dist.fill(Number.POSITIVE_INFINITY);
  hops.fill(0x7fffffff);
  dist[startIdx] = 0;
  hops[startIdx] = 0;
  const heap = [];
  routeHeapPush(heap, { c: 0, h: 0, i: startIdx });
  while (heap.length) {
    const item = routeHeapPop(heap);
    const cur = item.i;
    if (item.c > dist[cur] || (item.c === dist[cur] && item.h > hops[cur])) continue;
    if (cur === goalIdx) break;
    const cx = cur % width;
    const cy = Math.floor(cur / width);
    const slow = slowsMarch(cellAttrAt(map.cellAttrs, cx, cy)) ? SLOW_MARCH_FACTOR : 1;
    const step = (fast[cur] ? inside : outside) * slow;
    for (const n of hexNeighbors(cx, cy, width, height)) {
      if (!marchableCellOnMap(map, n.x, n.y)) continue;
      const idx = n.y * width + n.x;
      if (idx !== goalIdx && blocked[idx]) continue;
      const nextCost = dist[cur] + step;
      const nextHops = hops[cur] + 1;
      if (nextCost > dist[idx] || (nextCost === dist[idx] && nextHops >= hops[idx])) continue;
      dist[idx] = nextCost;
      hops[idx] = nextHops;
      routeHeapPush(heap, { c: nextCost, h: nextHops, i: idx });
    }
  }
  if (!Number.isFinite(dist[goalIdx])) return null;
  return { steps: hops[goalIdx], ms: dist[goalIdx] };
}

/** 单城库存兵力；game-start / resources 都会下发每城的 resources */
function cityTroopsOf(city) {
  if (!city) return 0;
  const stock = city.resources && typeof city.resources === 'object' ? city.resources : null;
  const raw = stock ? stock.troops : city.troops;
  return Math.max(0, Math.floor(numberOrZero(raw)));
}

function cityKindCounts(origin) {
  const stock = origin && origin.resources && typeof origin.resources === 'object' ? origin.resources : {};
  const typed = stock.infantry !== undefined || stock.archer !== undefined || stock.cavalry !== undefined;
  if (!typed) return { infantry: cityTroopsOf(origin), archer: 0, cavalry: 0 };
  return {
    infantry: Math.max(0, Math.floor(numberOrZero(stock.infantry))),
    archer: Math.max(0, Math.floor(numberOrZero(stock.archer))),
    cavalry: Math.max(0, Math.floor(numberOrZero(stock.cavalry))),
  };
}

function cityKindSources(origin) {
  const reserved = conscriptReservedOf(origin.id);
  const decoys = cityDecoyFields(origin);
  const rows = [];
  for (const row of garrisonSendRows(cityKindCounts(origin))) {
    let troops = row.troops;
    if (row.unitType === 'infantry') troops = Math.max(0, troops - reserved);
    const withDecoy = row.unitType === 'infantry' ? decoys : { showDecoy: false, decoyPool: 0 };
    if (troops <= 0 && !(withDecoy.decoyPool > 0)) continue;
    rows.push({
      type: 'city',
      cityId: origin.id,
      unitType: row.unitType,
      name: `${defenderArmyTitle(origin.name)}·${row.label}`,
      stationName: stationCityLabel(origin.name),
      troopKind: row.label,
      conscripting: row.unitType === 'infantry' && reserved > 0 && troops <= 0,
      isMain: origin.isMain === true,
      ...withDecoy,
      troops,
      reserved: row.unitType === 'infantry' ? reserved : 0,
    });
  }
  return rows;
}

/** 已就绪、尚未出发的征召兵力。自己再出征时要留出来。 */
const conscriptReserve = new Map();
function clearOwnConscriptFlags() {
  for (const march of marchView.marches || []) {
    if (!march) continue;
    const own = march.isOwn === true || String(march.playerId) === String(me.id);
    if (own) march.conscripting = false;
  }
}

function conscriptReservedOf(cityId) {
  return Math.max(0, Math.round(conscriptReserve.get(String(cityId || '')) || 0));
}

/** 这座城守军里现在还能再派出的，以及出不了的。交战中整城不能出；已就绪的征召兵留在城里，也不能再出。 */
export function cityStockTroopSplit(city) {
  const stock = cityTroopsOf(city);
  const reserved = conscriptReservedOf(city && city.id);
  const occupied = (marchView.battles || []).some(
    (battle) => battle && battle.cityId && String(battle.cityId) === String(city && city.id),
  );
  const available = occupied ? 0 : Math.max(0, stock - reserved);
  return { available, unavailable: Math.max(0, stock - available) };
}

/** 野外部队还能再派出算可用。行军、交战、返程、征调和城破待处置都不能再出。 */
export function fieldTroopAvailable(march) {
  if (!march || march.abandoned || march.conscripting || march.forLord === true) return false;
  return march.status === 'garrison' && !march.battleId && !march.seizeHold;
}

/** 总库存兵数的颜色：有可出的城池兵为 ready，有兵但都出不了为 spent。 */
export function cityTroopTone() {
  const occupied = new Set(
    (marchView.battles || []).filter((battle) => battle && battle.cityId).map((battle) => String(battle.cityId)),
  );
  let stock = 0;
  let usable = 0;
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const have = cityTroopsOf(origin);
    stock += have;
    const free = Math.max(0, have - conscriptReservedOf(origin.id));
    if (free >= 1 && !occupied.has(String(origin.id))) usable += free;
  }
  if (usable > 0) return 'ready';
  if (stock > 0) return 'spent';
  return '';
}

function notifyTroopTone() {
  window.dispatchEvent(new Event('rts:troop-tone'));
}

function setConscriptReserve(cities) {
  conscriptReserve.clear();
  for (const row of Array.isArray(cities) ? cities : []) {
    const cityId = String(row && row.cityId || '');
    const troops = Math.max(0, Math.round(numberOrZero(row && row.troops)));
    if (cityId && troops > 0) conscriptReserve.set(cityId, troops);
  }
  if (attackPanelState.open) renderAttackSources(false);
  notifyTroopTone();
}

function parkedDecoyArmy(march, cell) {
  if (!march || march.status !== 'garrison') return false;
  const decoy = march.decoyArmy === true || /-疑军$/.test(String(march.name || ''));
  if (!decoy) return false;
  return !cell || isCityCoreCellClient(cell);
}

function parkedDecoyCount(city) {
  const id = String(city && city.id || '');
  if (!id) return 0;
  let total = 0;
  for (const march of marchView.marches || []) {
    if (!isOwnMarch(march) || march.decoyArmy !== true) continue;
    if (march.status !== 'garrison' || march.battleId) continue;
    if (String(march.targetCityId || '') !== id) continue;
    total += Math.max(0, Math.round(numberOrZero(march.troops)));
  }
  return total;
}

function cityDecoyFields(origin) {
  let decoyPool = parkedDecoyCount(origin);
  if (decoyPool < 1 && origin && origin.isMain === true) {
    decoyPool = Math.max(0, Math.round(Number(myDecoys.count) || 0));
  }
  return {
    showDecoy: decoyPool > 0,
    decoyPool,
  };
}
function collectMarchSources(map, city, hit, marching) {
  const list = [];
  if (!map) return list;
  const occupied = new Set(
    marchView.battles.filter((b) => b && b.cityId).map((b) => String(b.cityId)),
  );
  const factionTouches = attackTargetTouches(map, city);
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const rows = cityKindSources(origin);
    if (!rows.length) continue;
    if (occupied.has(String(origin.id))) continue;
    if (!marching && !factionTouches) continue;
    const core = cityCoreOf(origin);
    if (!core) continue;
    const plan = mapRoutePlan(map, core, hit);
    if (!plan || plan.steps < 1) continue;
    for (const row of rows) list.push({ ...row, steps: plan.steps, ms: plan.ms });
  }
  if (!marching) {
    for (const march of marchView.marches) {
      if (!march || march.isOwn !== true || march.status !== 'garrison' || march.battleId) continue;
      const cell = march.target || march.from;
      if (!cell) continue;
      const onCore = isCityCoreCellClient(cell);
      const decoyArmy = march.decoyArmy === true;
      if (parkedDecoyArmy(march, cell)) continue;
      const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
      if (troops <= 0) continue;
      const homeCity = cityAtCell(map, (march.home || cell).x, (march.home || cell).y);
      const plan = onCore && !decoyArmy ? { steps: 0, ms: 0 } : mapRoutePlan(map, cell, hit);
      if ((!onCore || decoyArmy) && (!plan || plan.steps < 1)) continue;
      const home = cityAtCell(map, cell.x, cell.y);
      list.push({
        type: 'garrison',
        marchId: march.id,
        name: namedArmyTitle(march, home && home.name),
        stationName: stationNameOf({ ...march, conscripting: !!(march && march.conscripting) }, home && home.name),
        troopKind: decoyArmy ? '疑军' : marchKindLabel(march.unitType),
        unitType: decoyArmy ? '' : (march.unitType || 'infantry'),
        decoyArmy,
        decoyTroops: Math.max(0, Math.round(Number(march.decoyTroops) || 0)),
        conscripting: !!(march && march.conscripting),
        hidden: march.hidden === true,
        troops,
        steps: plan.steps,
        ms: plan.ms,
      });
    }
  }
  return list;
}

/** 还没选目标时，己方标签页列出自己全部城池兵和野外驻军。 */
function collectOwnedMarchSources() {
  const list = [];
  const map = getGameMap();
  const occupied = new Set(
    (marchView.battles || []).filter((battle) => battle && battle.cityId).map((battle) => String(battle.cityId)),
  );
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const rows = cityKindSources(origin);
    if (!rows.length) continue;
    for (const row of rows) {
      list.push({
        ...row,
        steps: 0,
        ms: 0,
        blocked: occupied.has(String(origin.id)),
      });
    }
  }
  for (const march of marchView.marches || []) {
    if (!march || march.isOwn !== true || march.status !== 'garrison') continue;
    const cell = march.target || march.from;
    if (!cell) continue;
    if (parkedDecoyArmy(march, cell)) continue;
    const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
    if (troops <= 0) continue;
    const home = cityAtCell(map, cell.x, cell.y);
    const held = !!(march.battleId || march.seizeHold);
    list.push({
      type: 'garrison',
      marchId: march.id,
      name: namedArmyTitle(march, home && home.name),
      stationName: stationNameOf({ ...march, conscripting: !!(march && march.conscripting) }, home && home.name),
      troopKind: march.decoyArmy === true ? '疑军' : marchKindLabel(march.unitType),
      unitType: march.decoyArmy === true ? '' : (march.unitType || 'infantry'),
      decoyArmy: march.decoyArmy === true,
      decoyTroops: Math.max(0, Math.round(Number(march.decoyTroops) || 0)),
      conscripting: !!(march && march.conscripting),
      hidden: march.hidden === true,
      troops,
      steps: 0,
      ms: 0,
      blocked: held,
      awayText: held ? '交战中，不能再派出' : '',
    });
  }
  for (const march of marchView.marches || []) {
    if (!march || march.isOwn !== true || march.status === 'garrison') continue;
    if (march.role !== 'attack' && march.role !== 'chase' && march.role !== 'support' && march.role !== 'move') continue;
    if (march.status !== 'marching' && march.status !== 'fighting' && march.status !== 'returning') continue;
    const cell = march.from || march.home;
    if (!cell) continue;
    const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
    if (troops <= 0) continue;
    const fromCity = cityAtCell(map, cell.x, cell.y);
    const homeName = march.homeCityName || (fromCity && fromCity.name) || '';
    const awayText = march.status === 'returning'
      ? '返程中，不能再派出'
      : march.status === 'fighting'
        ? '交战中，不能再派出'
        : march.role === 'chase'
          ? '追击中，不能再派出'
          : march.role === 'support'
            ? '驰援中，不能再派出'
            : march.role === 'move'
              ? '行军中，不能再派出'
              : '攻城中，不能再派出';
    list.push({
      type: 'garrison',
      marchId: march.id,
      name: namedArmyTitle(march, homeName),
      stationName: stationNameOf({ ...march, conscripting: !!(march && march.conscripting) }, homeName),
      troopKind: marchKindLabel(march.unitType),
      unitType: march.unitType || 'infantry',
      decoyTroops: Math.max(0, Math.round(Number(march.decoyTroops) || 0)),
      conscripting: !!(march && march.conscripting),
      hidden: march.hidden === true,
      troops,
      steps: 0,
      ms: 0,
      blocked: true,
      away: true,
      awayText,
    });
  }
  return list;
}

/**
 * 征调面板（附庸侧）用：列出自己能出兵的城池 —— 有兵、未交战、能按城内城外速度走到宗主指定城池的核心。
 * 征调不要求与目标接壤，只要路线可达（与服务端 resolveVassalOrder 的口径一致）。
 */
export function collectMobilizeSources(city) {
  const map = getGameMap();
  const core = city ? cityCoreOf(city) : null;
  if (!map || !core) return [];
  const occupied = new Set(
    marchView.battles.filter((b) => b && b.cityId).map((b) => String(b.cityId)),
  );
  const list = [];
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const troops = cityTroopsOf(origin);
    const decoys = cityDecoyFields(origin);
    if (troops <= 0 && decoys.decoyPool < 1) continue;
    if (occupied.has(String(origin.id))) continue;
    const from = cityCoreOf(origin);
    if (!from) continue;
    const plan = mapRoutePlan(map, from, core);
    if (!plan || plan.steps < 1) continue;
    list.push({
      type: 'city',
      cityId: origin.id,
      name: origin.name || '城池',
      isMain: origin.isMain === true,
      ...decoys,
      troops,
      steps: plan.steps,
      ms: plan.ms,
    });
  }
  list.sort((a, b) => a.ms - b.ms || a.steps - b.steps);
  return list;
}

/** 轻提示：进入局内 toast 叠放，新的在下，旧的上移。 */
export function showNotice(text) {
  pushInGameToast(text);
}

export function setAttackMode(open) {
  cancelReinforcePick();
  const next = Boolean(open) && inGameView();
  const wasActive = attackState.active;
  attackState.active = next;
  if (!next) {
    attackState.target = null;
    clearAttackPickFlash();
  }
  const btn = refs.gameOps && refs.gameOps.querySelector('[data-action="attack"]');
  if (btn) btn.classList.toggle('active', next);
  if (!next) attackPanelState.picking = false;
  if (refs.canvas) {
    refs.canvas.dataset.attack = next ? '1' : '0';
    refs.canvas.style.cursor = attackTargetPicking() ? 'crosshair' : '';
  }
  if (next) {
    // 面板互斥：先通知其它面板收起，再显示攻打面板
    if (!wasActive) notifyPanelOpen('attack');
    setAttackPanelVisible(true);
    renderAttackPanel(true);
  } else {
    closeAttackDialog();
    setAttackPanelVisible(false);
  }
  // 退出攻打模式时把操作区提示清空，避免残留「攻打模式：…」；变更驻扎点会自己写提示
  if (!next && refs.opsHint && !(retargetPick && retargetPick.active)) refs.opsHint.textContent = '';
  window.dispatchEvent(new Event('rts:redraw'));
}

export function cancelAttackMode() {
  setAttackMode(false);
}

/* ---------------------- 变更驻扎点：在地图上点格 ---------------------- */

function onRetargetPickKey(event) {
  if (event.key === 'Escape') {
    cancelRetargetPick();
    showNotice('已取消变更驻扎点');
  }
}

/** 进入「点地图选驻扎点」模式：与攻打模式互斥 */
export function startRetargetPick(march) {
  if (!inGameView() || !march) return;
  cancelReinforcePick();
  setAttackMode(false);
  notifyPanelOpen('retarget');
  retargetPick.active = true;
  retargetPick.marchId = String(march.id || '');
  if (refs.canvas) {
    refs.canvas.dataset.retarget = '1';
    refs.canvas.style.cursor = 'crosshair';
  }
  if (refs.opsHint) refs.opsHint.textContent = '变更驻扎点：点击地图上的非核心格子（Esc 取消）';
  document.addEventListener('keydown', onRetargetPickKey);
  window.dispatchEvent(new Event('rts:redraw'));
  showNotice('请点击地图上的空格子改驻扎点（Esc 取消）');
}

export function cancelRetargetPick() {
  if (!retargetPick.active) return;
  retargetPick.active = false;
  retargetPick.marchId = '';
  if (refs.canvas) {
    refs.canvas.dataset.retarget = '0';
    refs.canvas.style.cursor = '';
  }
  if (refs.opsHint) refs.opsHint.textContent = '';
  document.removeEventListener('keydown', onRetargetPickKey);
  window.dispatchEvent(new Event('rts:redraw'));
}

/**
 * view.js 点击画布时调用；返回 true 表示这次点击被「变更驻扎点」吃掉了。
 * 点城池核心格 → 按变更目标到该城（转攻城）处理；点领地空格 → 改派过去驻扎。
 */
export function handleRetargetPickClick(hit) {
  if (!retargetPick.active) return false;
  const id = retargetPick.marchId;
  cancelRetargetPick();
  if (!hit) {
    showNotice('请点击地图内的格子');
    return true;
  }
  const map = getGameMap();
  if (!map) return true;
  const city = cityAtCell(map, hit.x, hit.y);
  const isCore =
    city
    && Number.isInteger(city.x)
    && Number.isInteger(city.y)
    && city.x === hit.x
    && city.y === hit.y;
  if (isCore) {
    const owner = ownerOfCity(city.id);
    const shield = occupationShieldNotice(city);
    if (shield && (!owner || owner.id !== me.id)) {
      showNotice(shield);
      return true;
    }
    const factionIds = factionPlayerIds();
    if (owner && factionIds.has(owner.id)) {
      showNotice(owner.id === me.id ? '不能把己方城池设为新目标' : '不能攻打同一势力的城池');
      return true;
    }
    net.send({ t: 'retarget-march', id, cityId: city.id });
    showNotice(`部队改派攻打「${city.name}」`);
    return true;
  }
  if (!city) {
    showNotice('非城池格子不能驻军');
    return true;
  }
  if (blocksMarch(cellAttrAt(map.cellAttrs, hit.x, hit.y))) {
    showNotice('禁行军的格子不能驻军');
    return true;
  }
  net.send({ t: 'retarget-cell', id, x: hit.x, y: hit.y });
  showNotice(`驻扎点改为 (${hit.x}, ${hit.y})「${city.name}」领地`);
  return true;
}

function onReinforcePickKey(event) {
  if (event.key === 'Escape') {
    cancelReinforcePick();
    showNotice('已取消驰援');
  }
}

/** 进入「点城池核心驰援」模式：与攻打、变更驻扎点互斥 */
export function startReinforcePick(march) {
  if (!inGameView() || !march) return;
  cancelRetargetPick();
  setAttackMode(false);
  notifyPanelOpen('reinforce');
  reinforcePick.active = true;
  reinforcePick.marchId = String(march.id || '');
  if (refs.canvas) {
    refs.canvas.dataset.reinforce = '1';
    refs.canvas.style.cursor = 'crosshair';
  }
  if (refs.opsHint) refs.opsHint.textContent = '驰援：点击本势力正在交战的城池核心（Esc 取消）';
  document.addEventListener('keydown', onReinforcePickKey);
  window.dispatchEvent(new Event('rts:redraw'));
  showNotice('请点击本势力正在交战的城池核心（Esc 取消）');
}

export function cancelReinforcePick() {
  if (!reinforcePick.active) return;
  reinforcePick.active = false;
  reinforcePick.marchId = '';
  if (refs.canvas) {
    refs.canvas.dataset.reinforce = '0';
    if (!attackState.active && !retargetPick.active) refs.canvas.style.cursor = '';
  }
  if (refs.opsHint && !retargetPick.active && !attackState.active) refs.opsHint.textContent = '';
  document.removeEventListener('keydown', onReinforcePickKey);
  window.dispatchEvent(new Event('rts:redraw'));
}

function cityInBattle(cityId) {
  return (marchView.battles || []).some(
    (battle) => battle && !battle.field && String(battle.cityId || '') === String(cityId),
  );
}

function cityBattleRow(cityId) {
  const id = String(cityId || '');
  return (marchView.battles || []).find((battle) => battle && !battle.field && String(battle.cityId || '') === id) || null;
}

/** 己方势力正在攻打这座非己方城。 */
function ownFactionAttacking(city) {
  const battle = cityBattleRow(city && city.id);
  if (!battle) return false;
  const owner = ownerOfCity(city.id);
  const ids = factionPlayerIds();
  if (owner && ids.has(owner.id)) return false;
  const side = [battle.attacker && battle.attacker.id];
  for (const row of battle.attackerPlayers || []) side.push(row && row.id);
  return side.some((id) => id && ids.has(id));
}

/**
 * 点本势力正在交战的城池核心，把选中的部队派去驰援。
 * 返回 true 表示这次点击被驰援模式吃掉了。
 */
export function handleReinforcePickClick(hit) {
  if (!reinforcePick.active) return false;
  const id = reinforcePick.marchId;
  if (!hit) {
    showNotice('请点击地图内的格子');
    return true;
  }
  const city = cityAtCell(getGameMap(), hit.x, hit.y);
  const isCore =
    city
    && Number.isInteger(city.x)
    && Number.isInteger(city.y)
    && city.x === hit.x
    && city.y === hit.y;
  if (!city || !isCore) {
    showNotice('驰援请点本势力正在交战的城池核心');
    return true;
  }
  const owner = ownerOfCity(city.id);
  if (!owner || !factionPlayerIds().has(owner.id)) {
    showNotice('只能驰援本势力的城池');
    return true;
  }
  if (!cityInBattle(city.id)) {
    showNotice(`「${city.name}」没有交战，不用驰援`);
    return true;
  }
  cancelReinforcePick();
  net.send({ t: 'reinforce-march', id, cityId: city.id });
  showNotice(`部队驰援「${city.name}」`);
  return true;
}

export function toggleAttackMode() {
  if (!inGameView()) return;
  if (attackState.active) {
    setAttackMode(false);
    return;
  }
  setAttackMode(true);
  if (refs.opsHint) {
    refs.opsHint.textContent = attackPanelState.picking
      ? '攻打：悬停非己方核心为出征，悬停空格子为驻军'
      : '攻打：点「选择目标」后在地图上点城池';
  }
}

function closeAttackDialog() {
  if (dialog) dialog.remove();
  dialog = null;
}

/**
 * 鼠标右键取消：攻打模式或「设置出兵数量 / 行军驻扎」弹窗开着时，
 * 右键一下直接退出并关掉弹窗，不提交任何出兵请求。
 */
function onAttackContextMenu(event) {
  if (!attackState.active && !dialog) return;
  // 输入框里的右键留给系统菜单（复制 / 粘贴），不当作取消
  const target = event.target;
  if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]')) return;
  event.preventDefault();
  event.stopPropagation();
  const wasAttack = attackState.active;
  closeAttackDialog();
  setAttackMode(false);
  showNotice(wasAttack ? '已取消攻打' : '已取消出兵');
}

function isCityCoreCellClient(cell) {
  const map = getGameMap();
  if (!map || !cell) return false;
  const index = map.cities.findIndex((city) => {
    const core = city.core || city;
    return core.x === cell.x && core.y === cell.y;
  });
  return index >= 0;
}

/* ---------------------- 攻打面板（与城池面板同尺寸的右侧面板） ---------------------- */

const attackPanelState = {
  open: false,
  // 出兵来源标签页：'own' 己方 | 'vassal' 附庸 | 'cabinet' 内阁
  tab: 'own',
  // 点过「选择目标」后，地图点击才写入目标。已有目标时地图仍可改选。
  picking: false,
  // { hit:{x,y}, city, owner, mode:'attack'|'move' }
  target: null,
  // [{ src, checkbox, input, minus, plus, row }]
  rows: [],
  pickedKey: '',
  page: 0,
  groupPage: { vassal: 0, cabinet: 0, other: 0 },
  // 征调状态：{ [vassalId]: { status:'pending'|'obeyed'|'defied', targetCityName, decideSeconds } }
  vassalOrderStatus: {},
  // 归属玩家正在选择要交出的征召部队。claimMode 为 true 时就绪后立刻移交控制。
  conscriptClaim: null,
  // 地图点自己的部队标记后，在己方页高亮对应格子。
  focusMarchId: '',
  // 点「查看」后，对应标签页改成这名玩家的部队列表。
  viewPlayerId: { vassal: '', cabinet: '', other: '' },
  viewPlayerName: { vassal: '', cabinet: '', other: '' },
  // 部队列表里当前选中的一支，城池守军用 city-stock:城池 id。
  viewTroopId: { vassal: '', cabinet: '', other: '' },
};

function stepMsPerTile() {
  const cfg = lobby.config || {};
  if (cfg.marchMsPerTile !== undefined && cfg.marchMsPerTile !== null && cfg.marchMsPerTile !== '') {
    return Math.max(0, Math.round(Number(cfg.marchMsPerTile) || 0));
  }
  return Math.max(0, Math.round(Number(cfg.marchSecondsPerTile) || 0) * 1000);
}

function setAttackPanelError(text) {
  if (!refs.apError) return;
  refs.apError.textContent = text || '';
  refs.apError.classList.toggle('hidden', !text);
}

/** 显示 / 隐藏攻打面板；隐藏时一并清掉已选目标和行状态 */
function setAttackPanelVisible(visible) {
  if (!refs.attackPanel) return;
  const wasOpen = isSlitOpen(refs.attackPanel);
  attackPanelState.open = visible;
  if (!visible) resetPlayerTroopViews();
  syncSlit(refs.attackPanel, visible, () => {
    if (visible) return;
    attackPanelState.target = null;
    attackPanelState.rows = [];
    setAttackPanelError('');
  });
  if (!visible && !wasOpen) {
    attackPanelState.target = null;
    attackPanelState.rows = [];
    setAttackPanelError('');
  }
}

function cityDisplayName(city) {
  return (city && city.name) || '城池';
}

/** 攻打面板目标名：核心格用城池名，领地空格用「城名郊区」 */
function attackTargetLabel(city, isCore) {
  const name = cityDisplayName(city);
  return isCore ? name : `${name}郊区`;
}

function paintTargetCard(box, nameEl, metaEl, name, meta, empty) {
  if (nameEl) nameEl.textContent = name;
  if (metaEl) metaEl.textContent = meta;
  if (box) box.classList.toggle('is-empty', empty);
}

function ownerLine(owner) {
  return `归属：${(owner && owner.name) || '中立'}`;
}

const GARRISON_FORBIDDEN_TEXT = '该位置禁止驻军';

function moveCellBlocksGarrison(t) {
  if (!t || t.mode !== 'move' || !t.hit) return false;
  const map = getGameMap();
  if (!map) return false;
  return blocksMarch(cellAttrAt(map.cellAttrs, t.hit.x, t.hit.y));
}

function setAttackBlockHelp(reason) {
  if (refs.apTargetHelp) refs.apTargetHelp.classList.toggle('hidden', !reason);
  if (refs.apTargetHelpTip) refs.apTargetHelpTip.textContent = reason || '';
}

function paintSelectedTone(hasTarget, blocked) {
  const box = refs.apTargetBox;
  if (!box) return;
  box.classList.toggle('is-empty', !hasTarget);
  box.classList.toggle('is-attackable', hasTarget && !blocked);
  box.classList.toggle('is-blocked', hasTarget && blocked);
}

function renderHoverTargetBox() {
  paintTargetCard(refs.apHoverBox, refs.apHoverName, refs.apHoverMeta, '', '', true);
}

function renderAttackTargetBox() {
  const t = attackPanelState.target;
  if (!t) {
    if (refs.apTargetName) refs.apTargetName.textContent = '';
    if (refs.apTargetMeta) {
      refs.apTargetMeta.textContent = '';
      refs.apTargetMeta.classList.remove('is-warn');
    }
    paintSelectedTone(false, false);
    setAttackBlockHelp('');
    return;
  }
  if (t.mode === 'plunder') {
    const label = t.estate && t.estate.kind === 'market' ? '市场' : '农庄';
    const block = selectedAttackBlock(t);
    if (refs.apTargetName) refs.apTargetName.textContent = (t.estate && t.estate.name) || label;
    if (refs.apTargetMeta) {
      const cityName = t.city && t.city.name ? t.city.name : '城池';
      refs.apTargetMeta.textContent = `${cityName} (${t.hit.x}, ${t.hit.y})`;
      refs.apTargetMeta.classList.remove('is-warn');
    }
    paintSelectedTone(true, !!block);
    setAttackBlockHelp(block);
    return;
  }
  if (t.mode === 'chase') {
    const live = (marchView.marches || []).find((march) => march && t.march && String(march.id) === String(t.march.id));
    if (live) t.march = live;
    const march = t.march;
    const block = selectedAttackBlock(t);
    if (refs.apTargetName) refs.apTargetName.textContent = march ? `${march.playerName || '对方'} 的部队` : '部队';
    if (refs.apTargetMeta) {
      refs.apTargetMeta.textContent = march ? chaseTargetWhere(march) : '';
      refs.apTargetMeta.classList.remove('is-warn');
    }
    paintSelectedTone(!!march, !!block);
    setAttackBlockHelp(block);
    return;
  }
  const block = selectedAttackBlock(t);
  const owner = t.owner || (t.city && ownerOfCity(t.city.id));
  const garrisonForbidden = block === GARRISON_FORBIDDEN_TEXT;
  if (refs.apTargetName) {
    refs.apTargetName.textContent = t.city
      ? attackTargetLabel(t.city, t.mode !== 'move')
      : `空地 (${t.hit.x}, ${t.hit.y})`;
  }
  if (refs.apTargetMeta) {
    refs.apTargetMeta.textContent = garrisonForbidden ? GARRISON_FORBIDDEN_TEXT : ownerLine(owner);
    refs.apTargetMeta.classList.toggle('is-warn', garrisonForbidden);
  }
  paintSelectedTone(true, !!block);
  setAttackBlockHelp(garrisonForbidden ? '' : block);
}

function attackCoreBlockReason(city, owner) {
  if (!city) return '';
  const map = getGameMap();
  const factionIds = factionPlayerIds();
  if (owner && factionIds.has(owner.id)) {
    if (!cityInBattle(city.id)) {
      return owner.id === me.id ? '不能攻打自己的城池' : '不能攻打同一势力的城池';
    }
    if (!attackTargetTouches(map, city)) return `「${city.name}」与你的势力都不接壤，无法驰援`;
    return '';
  }
  if (ownFactionAttacking(city)) {
    if (!attackTargetTouches(map, city)) return `「${city.name}」与你的势力都不接壤，无法助战`;
    return '';
  }
  const shield = shieldedAttackText(city);
  if (shield) return shield;
  if (!attackTargetTouches(map, city)) {
    return `「${city.name}」与你的势力都不接壤：不能攻打核心，只能驻军到它的空格子`;
  }
  return '';
}

/** 已选的是攻打目标、并且当前不能出征时，返回要显示的原因。 */
function selectedAttackBlock(t) {
  if (t && t.mode === 'plunder') {
    if ((Number(t.estate && t.estate.defenseLeft) || 0) <= 0) return '这座建筑已经损毁';
    if (t.owner && factionPlayerIds().has(t.owner.id)) return '不能劫掠己方建筑';
    return '';
  }
  if (t && t.mode === 'chase') {
    const march = t.march;
    if (!march) return '这支部队已经不在';
    if (!canChaseMarch(march)) return chaseBlockText(march);
    if (alreadyChasing(march.id)) return '你已经派出部队追击这支部队了';
    return '';
  }
  if (moveCellBlocksGarrison(t)) return GARRISON_FORBIDDEN_TEXT;
  if (!t || !t.city || t.mode === 'move' || t.mode === 'relief' || t.mode === 'assist') return '';
  return attackCoreBlockReason(t.city, t.owner || ownerOfCity(t.city.id));
}

/** 占领保护中、且不属于己方势力的城池核心，不能作为攻打目标 */
function shieldedAttackText(city) {
  if (!city) return '';
  const owner = ownerOfCity(city.id);
  if (owner && factionPlayerIds().has(owner.id)) return '';
  return occupationShieldNotice(city);
}

/** 已选攻打目标进入占领保护时仍留在已选目标上，由卡片显示原因。 */
function dropShieldedAttackTarget() {
  const t = attackPanelState.target;
  if (!t || t.mode !== 'attack' || !t.city) return false;
  return !!shieldedAttackText(t.city);
}

/** 悬停只刷新「当前目标」卡片，不改已选目标，也不改出征按钮。 */
export function previewAttackTarget(x, y) {
  if (!attackState.active || !Number.isInteger(x) || !Number.isInteger(y)) {
    renderHoverTargetBox();
    return;
  }
  const city = cityAtCell(getGameMap(), x, y);
  if (!city) {
    paintTargetCard(refs.apHoverBox, refs.apHoverName, refs.apHoverMeta, '', '', true);
    return;
  }
  const isCore = Number.isInteger(city.x) && Number.isInteger(city.y) && city.x === x && city.y === y;
  paintTargetCard(
    refs.apHoverBox,
    refs.apHoverName,
    refs.apHoverMeta,
    attackTargetLabel(city, isCore),
    ownerLine(ownerOfCity(city.id)),
    false,
  );
}

/* 出兵来源标签页：己方（城池 / 野外驻军）、附庸（征调）、内阁（征调） */

const ATTACK_TAB_PANES = {
  own: { tab: 'apTabOwn', pane: 'apOwnPane' },
  vassal: { tab: 'apTabVassal', pane: 'apVassalPane' },
  cabinet: { tab: 'apTabCabinet', pane: 'apCabinetPane' },
  other: { tab: 'apTabOther', pane: 'apOtherPane' },
};

function normalizeAttackTab(tab) {
  if (tab === 'vassal' || tab === 'cabinet' || tab === 'other') return tab;
  return 'own';
}

/** 标签页视觉状态：每一页只显示自己的列表和出征按钮 */
function myLordRelation() {
  return (relations.list || []).find((row) => row && String(row.vassalId) === String(me.id)) || null;
}

/** 自己名下还有附庸或内阁时，仍用领主的附庸页、内阁页。 */
function memberAttackView() {
  const lord = myLordRelation();
  if (!lord) return false;
  const directs = (relations.list || []).some((row) => row && String(row.lordId) === String(me.id));
  return !directs;
}

/** 附庸和内阁没有自己的附庸页、内阁页。标签改成领主和成员，只查看不征调。 */
function syncAttackRoleTabs() {
  const member = memberAttackView();
  const lord = member ? myLordRelation() : null;
  if (refs.apTabVassal) refs.apTabVassal.textContent = member ? '领主' : '附庸';
  if (refs.apTabCabinet) refs.apTabCabinet.textContent = member ? '成员' : '内阁';
  if (refs.apVassalHint) {
    refs.apVassalHint.textContent = member
      ? '领主显示在最上方。点「查看」进入该玩家的部队。'
      : '点「查看」进入该附庸的全部部队。领命后在己方页选择守军或驻军。';
  }
  if (refs.apCabinetHint) {
    refs.apCabinetHint.textContent = member
      ? (lord && lord.cabinet === true
        ? '同一领主下的全部内阁。点「查看」进入该玩家的部队。'
        : '同一领主下的全部附庸。点「查看」进入该玩家的部队。')
      : '点「查看」进入该内阁的全部部队。领命后在己方页选择守军或驻军。';
  }
}

export function refreshAttackRoleTabs() {
  syncAttackRoleTabs();
  if (!attackPanelState.open) return;
  if (attackPanelState.tab === 'vassal' || attackPanelState.tab === 'cabinet') {
    renderAttackGroup(attackPanelState.tab);
  }
}

function syncAttackTabUI() {
  syncAttackRoleTabs();
  const tab = normalizeAttackTab(attackPanelState.tab);
  attackPanelState.tab = tab;
  for (const [key, item] of Object.entries(ATTACK_TAB_PANES)) {
    const active = key === tab;
    const tabBtn = refs[item.tab];
    if (tabBtn) {
      tabBtn.classList.toggle('is-active', active);
      tabBtn.setAttribute('aria-selected', String(active));
    }
    const pane = refs[item.pane];
    if (pane) pane.classList.toggle('hidden', !active);
  }
}

function setAttackPanelTab(tab) {
  attackPanelState.tab = normalizeAttackTab(tab);
  syncAttackTabUI();
  if (attackPanelState.tab === 'own') updateAttackPanelTotal();
  else renderAttackGroup(attackPanelState.tab);
  updateAttackConfirmButton();
}

/** 地图点部队标记时打开攻打面板，并切到能看到这支部队的标签。 */
export function openAttackPanelTab(tab, extra) {
  if (!inGameView()) return;
  const next = normalizeAttackTab(tab);
  if (extra && extra.marchId) attackPanelState.focusMarchId = String(extra.marchId);
  if (extra && extra.viewMarch && (next === 'vassal' || next === 'cabinet' || next === 'other')) {
    const march = extra.viewMarch;
    attackPanelState.viewPlayerId[next] = String(march.playerId || '');
    attackPanelState.viewPlayerName[next] = march.playerName || '';
    attackPanelState.viewTroopId[next] = String(march.id || '');
  }
  attackPanelState.tab = next;
  if (!attackState.active || !attackPanelState.open) setAttackMode(true);
  setAttackPanelTab(next);
  if (next === 'own' && attackPanelState.focusMarchId) renderAttackSources(false);
}

/**
 * 可征调的附庸：宗主列表里 lordId 是自己、且还有兵力的附庸玩家。
 * 显示总兵力（其名下所有城池库存的合计）与征调按钮。
 */
function vassalIsCabinet(vassalId, status) {
  const row = (relations.list || []).find((item) => item
    && String(item.lordId) === String(me.id)
    && String(item.vassalId) === String(vassalId));
  if (row) return row.cabinet === true;
  return !!(status && status.cabinet);
}

function attackPlayerSummary(playerId, name) {
  const player = roundRoster.players.find((item) => item && item.id === playerId);
  const cities = playerCitiesOf(player);
  const cityTroops = cities.reduce((sum, city) => sum + cityTroopsOf(city), 0);
  const garrisonTroops = (marchView.marches || []).reduce((sum, march) => {
    if (!march || String(march.playerId) !== String(playerId)) return sum;
    if (march.status !== 'garrison' || march.battleId || march.seizeHold || march.forLord === true) return sum;
    return sum + Math.max(0, Math.floor(Number(march.troops) || 0));
  }, 0);
  const counted = cityTroops + garrisonTroops;
  return {
    vassalId: playerId,
    name: name || (player && player.name) || playerId,
    online: !player || player.online !== false,
    cityCount: cities.length,
    troops: counted > 0 || cities.length ? counted : 0,
    cityTroops,
    garrisonTroops,
    viewOnly: true,
  };
}

function memberGroupRows(kind, lord) {
  if (!lord) return [];
  if (kind !== 'cabinet') {
    if (!lord.lordId) return [];
    const row = attackPlayerSummary(lord.lordId, lord.lordName);
    row.roleText = '领主';
    return [row];
  }
  const cabinet = lord.cabinet === true;
  return (relations.list || [])
    .filter((row) => row
      && String(row.lordId) === String(lord.lordId)
      && (cabinet ? row.cabinet === true : row.cabinet !== true))
    .map((row) => {
      const summary = attackPlayerSummary(row.vassalId, row.vassalName);
      summary.roleText = cabinet ? '内阁' : '附庸';
      summary.online = row.online !== false;
      if (String(row.vassalId) === String(me.id)) summary.name = `${summary.name}（我）`;
      return summary;
    })
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
}

function otherPlayerRows() {
  const skip = new Set();
  if (me.id) skip.add(String(me.id));
  for (const row of groupRows('vassal')) skip.add(String(row.vassalId || ''));
  for (const row of groupRows('cabinet')) skip.add(String(row.vassalId || ''));
  const rows = [];
  for (const player of roundRoster.players) {
    if (!player || player.outOfRound || !player.id || skip.has(String(player.id))) continue;
    rows.push(attackPlayerSummary(player.id, player.name));
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  return rows;
}

function groupRows(kind) {
  if (kind === 'other') return otherPlayerRows();
  const lord = myLordRelation();
  if (memberAttackView()) return memberGroupRows(kind, lord);
  const wantCabinet = kind === 'cabinet';
  const list = (relations.list || []).filter((row) => row
    && String(row.lordId) === String(me.id)
    && (wantCabinet ? row.cabinet === true : row.cabinet !== true));
  const rows = [];
  for (const row of list) {
    const player = roundRoster.players.find((item) => item && item.id === row.vassalId);
    const cities = playerCitiesOf(player);
    const cityTroops = cities.reduce((sum, city) => sum + cityTroopsOf(city), 0);
    const garrisonTroops = (marchView.marches || []).reduce((sum, march) => {
      if (!march || String(march.playerId) !== String(row.vassalId)) return sum;
      if (march.status !== 'garrison' || march.battleId || march.seizeHold || march.forLord === true) return sum;
      return sum + Math.max(0, Math.floor(Number(march.troops) || 0));
    }, 0);
    const counted = cityTroops + garrisonTroops;
    const troops = counted > 0 || cities.length ? counted : Math.max(0, Math.round(numberOrZero(row.troops)));
    rows.push({
      vassalId: row.vassalId,
      name: row.vassalName || (player && player.name) || row.vassalId,
      online: row.online !== false,
      cityCount: cities.length,
      troops,
      cityTroops,
      garrisonTroops,
      roleText: wantCabinet ? '内阁' : '附庸',
    });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  return rows;
}

function attackRosterPlayer(playerId) {
  const id = String(playerId || '');
  if (!id) return null;
  return roundRoster.players.find((item) => item && String(item.id) === id)
    || (lobby.players || []).find((item) => item && String(item.id) === id)
    || null;
}

/** 玩家选的主公名。没有选过时为空。 */
function attackSovereignName(player) {
  if (!player) return '';
  if (player.lord && player.lord.name) return player.lord.name;
  return player.lordName || '';
}

function paintAttackAvatar(nameEl, row) {
  const main = nameEl && nameEl.closest('.ap-vassal-main');
  const avatar = main && main.querySelector('.ap-vassal-avatar');
  if (!avatar) return;
  const player = attackRosterPlayer(row.vassalId);
  const nickname = String((player && player.name) || row.name || '').replace(/（我）$/, '');
  applyAvatar(avatar, {
    id: row.vassalId,
    name: nickname,
    avatar: (player && player.avatar) || '',
    color: (player && player.color) || '',
    badgeColor: player && player.badgeColor,
  });
}

function paintAttackVassal(row, name, meta, btn) {
  name.textContent = row.name;
  const sovereign = attackSovereignName(attackRosterPlayer(row.vassalId));
  meta.textContent = sovereign || '未选主公';
  paintAttackAvatar(name, row);
  if (!btn) return;
  btn.dataset.vassalId = String(row.vassalId || '');
  if (row.viewOnly) {
    btn.hidden = true;
    const actions = btn.parentElement;
    const cancel = actions && actions.querySelector('.ap-vassal-cancel');
    if (cancel) cancel.hidden = true;
    return;
  }
  const currentTargetId = attackPanelState.target && attackPanelState.target.mode === 'attack'
    ? String(attackPanelState.target.city.id)
    : '';
  const rawState = attackPanelState.vassalOrderStatus[row.vassalId] || null;
  const cooldownLeft = rawState && rawState.status === 'cooldown' ? conscriptSecondsLeft(rawState.cooldownUntil) : 0;
  const state = cooldownLeft > 0 ? null : (rawState && rawState.targetCityId === currentTargetId ? rawState : null);
  if (state && (state.status === 'ready' || state.status === 'obeyed')) {
    const pledged = Math.max(0, Math.round(Number(state.troops) || 0));
    meta.textContent = `${meta.textContent} · 征召兵力 ${pledged}`;
  }
  btn.disabled = false;
  btn.title = '';
  const actions = btn.parentElement;
  const cancel = actions && actions.querySelector('.ap-vassal-cancel');
  const pledged = state && (state.status === 'ready' || state.status === 'obeyed');
  if (cancel) {
    cancel.hidden = !pledged;
    cancel.disabled = !pledged;
    cancel.dataset.conscriptCancel = String(row.vassalId || '');
  }
  if (cooldownLeft > 0) {
    btn.textContent = '冷却中';
    btn.disabled = true;
    btn.title = `还需 ${cooldownLeft} 秒才能再次征召`;
  } else if (state && state.status === 'pending') {
    btn.textContent = '待回应';
    btn.disabled = true;
    btn.title = `等待 ${row.name} 在 ${state.decideSeconds || 15} 秒内领命或抗命`;
  } else if (state && state.status === 'preparing') {
    const left = conscriptSecondsLeft(state.decideBy);
    btn.textContent = left > 0 ? `筹备中 ${left}s` : '筹备中';
    btn.disabled = true;
    btn.title = `${row.name} 已领命，正在设置出兵数量${left > 0 ? `，剩余 ${left} 秒` : ''}`;
  } else if (state && (state.status === 'ready' || state.status === 'obeyed')) {
    const pledged = Math.max(0, Math.round(Number(state.troops) || 0));
    btn.textContent = '就绪';
    btn.disabled = true;
    btn.title = `已就绪，征召兵力 ${pledged}。请在倒计时内点出征${state.targetCityName ? `「${state.targetCityName}」` : ''}`;
  } else if (state && state.status === 'defied') {
    btn.textContent = '抗命';
    btn.disabled = true;
    btn.title = '该附庸已抗命，本次不派兵';
  } else {
    btn.textContent = '征调';
    btn.disabled = row.troops <= 0 || !row.vassalId;
    if (btn.disabled) btn.title = '该玩家当前没有可征召的守军或驻军';
  }
}

function groupPageOf(kind, count) {
  const pages = Math.max(1, Math.ceil(count / ATTACK_SOURCE_PAGE));
  let page = attackPanelState.groupPage[kind] || 0;
  if (page > pages - 1) page = pages - 1;
  if (page < 0) page = 0;
  attackPanelState.groupPage[kind] = page;
  return page;
}

function syncGroupPager(kind, count) {
  const pager = kind === 'cabinet' ? refs.apCabinetPager : kind === 'other' ? refs.apOtherPager : refs.apVassalPager;
  if (!pager) return;
  const pages = Math.max(1, Math.ceil(count / ATTACK_SOURCE_PAGE));
  const page = groupPageOf(kind, count);
  pager.classList.remove('hidden');
  const label = pager.querySelector('[data-ap-page="label"]');
  const prev = pager.querySelector('[data-ap-page="prev"]');
  const next = pager.querySelector('[data-ap-page="next"]');
  if (label) label.textContent = `${page + 1} / ${pages}`;
  if (prev) prev.disabled = page <= 0;
  if (next) next.disabled = page >= pages - 1;
}

function groupChrome(kind) {
  if (kind === 'other') {
    return {
      pane: refs.apOtherPane,
      detail: refs.apOtherDetail,
      name: refs.apOtherDetailName,
      view: refs.apOtherView,
    };
  }
  if (kind === 'cabinet') {
    return {
      pane: refs.apCabinetPane,
      detail: refs.apCabinetDetail,
      name: refs.apCabinetDetailName,
      view: refs.apCabinetView,
    };
  }
  return {
    pane: refs.apVassalPane,
    detail: refs.apVassalDetail,
    name: refs.apVassalDetailName,
    view: refs.apVassalView,
  };
}

function viewedPlayerName(kind) {
  const saved = String(attackPanelState.viewPlayerName[kind] || '').trim();
  if (saved) return saved;
  const id = String(attackPanelState.viewPlayerId[kind] || '');
  const row = groupRows(kind).find((item) => String(item.vassalId) === id);
  if (row && row.name) return row.name;
  const player = roundRoster.players.find((item) => item && String(item.id) === id);
  return (player && player.name) || '玩家';
}

function marchesOfPlayer(playerId) {
  const id = String(playerId || '');
  if (!id) return [];
  return (marchView.marches || []).filter((march) => march
    && String(march.playerId) === id
    && !march.abandoned
    && Math.floor(Number(march.troops) || 0) > 0);
}

/** 玩家名下的全部部队：各城守军，再加上行军、驻军、交战中的部队。 */
function ownedTroopsOfPlayer(playerId) {
  const player = roundRoster.players.find((item) => item && String(item.id) === String(playerId));
  const cities = playerCitiesOf(player).flatMap((city) => {
    const troops = cityTroopsOf(city);
    if (troops < 1) return [];
    const named = city.name || '城池';
    return [{
      id: `city-stock:${city.id}`,
      cityStock: true,
      name: `${named}守军`,
      playerId,
      status: 'garrison',
      troops,
      homeCityName: named,
      from: Number.isInteger(city.x) && Number.isInteger(city.y) ? { x: city.x, y: city.y } : null,
    }];
  });
  return cities.concat(marchesOfPlayer(playerId));
}

function highlightOwnedTroop(march) {
  const cityStock = String(march && march.id || '');
  const cityId = march && march.cityStock ? cityStock.slice('city-stock:'.length) : '';
  window.dispatchEvent(new CustomEvent('rts:highlight-source', {
    detail: cityId ? { cityId } : { marchId: march && march.id },
  }));
}

function renderOwnedTroopList(kind) {
  const list = groupChrome(kind).view;
  if (!list) return;
  const playerId = String(attackPanelState.viewPlayerId[kind] || '');
  const shown = playerId ? ownedTroopsOfPlayer(playerId) : [];
  const selected = String(attackPanelState.viewTroopId[kind] || '');
  const cellMode = (march) => (kind === 'other' && !march.cityStock ? 'chase' : '');
  const existing = [...list.querySelectorAll(':scope > .ap-source-row')];
  const sameRows = shown.length > 0
    && existing.length === shown.length
    && shown.every((march, index) => existing[index].dataset.marchId === String(march.id || ''));
  if (sameRows) {
    shown.forEach((march, index) => {
      const li = existing[index];
      const troopId = String(march.id || '');
      li.classList.toggle('is-picked', !!troopId && troopId === selected);
      syncInspectCell(li, march, cellMode(march));
    });
    return;
  }
  if (!shown.length) {
    const empty = list.querySelector(':scope > .pp-empty');
    if (empty && list.children.length === 1 && empty.textContent === '该玩家没有可查看的部队') return;
    list.textContent = '';
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '该玩家没有可查看的部队';
    list.append(li);
    return;
  }
  list.textContent = '';
  for (const march of shown) {
    const li = createInspectCell(march, kind === 'other' && !march.cityStock ? 'chase' : '');
    const troopId = String(march.id || '');
    if (troopId && troopId === selected) li.classList.add('is-picked');
    li.title = march.cityStock ? '点击高亮地图上的这座城' : '点击高亮地图上的这支部队';
    li.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('button, input')) return;
      attackPanelState.viewTroopId[kind] = troopId;
      for (const item of list.querySelectorAll('.ap-source-row')) {
        item.classList.toggle('is-picked', item === li);
      }
      highlightOwnedTroop(march);
    });
    list.append(li);
  }
}

function openPlayerTroops(kind, playerId, playerName) {
  attackPanelState.viewPlayerId[kind] = String(playerId || '');
  attackPanelState.viewPlayerName[kind] = playerName || '';
  attackPanelState.viewTroopId[kind] = '';
  renderAttackGroup(kind);
}

function resetPlayerTroopViews() {
  for (const kind of ['vassal', 'cabinet', 'other']) {
    attackPanelState.viewPlayerId[kind] = '';
    attackPanelState.viewPlayerName[kind] = '';
    attackPanelState.viewTroopId[kind] = '';
  }
}

function closePlayerTroops(kind) {
  attackPanelState.viewPlayerId[kind] = '';
  attackPanelState.viewPlayerName[kind] = '';
  attackPanelState.viewTroopId[kind] = '';
  renderAttackGroup(kind);
}

function appendMemberActions(actions, row, kind) {
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ap-vassal-cancel';
  cancel.textContent = '取消';
  prepareAidCancelButton(cancel, row.vassalId);
  cancel.addEventListener('click', () => {
    if (cancel.disabled) return;
    net.send({ t: 'aid-cancel', targetId: row.vassalId });
  });
  const aid = buildAidButton(row.vassalId);
  aid.classList.add('ap-vassal-relief');
  actions.append(cancel, aid, createPlayerViewButton(row, kind));
}

function createPlayerViewButton(row, kind) {
  const view = document.createElement('button');
  view.type = 'button';
  view.className = 'ap-member-view';
  view.textContent = '查看';
  view.title = '查看这名玩家的全部部队';
  view.addEventListener('pointerdown', (event) => {
    event.preventDefault();
    event.stopPropagation();
    openPlayerTroops(kind, row.vassalId, row.name);
  });
  return view;
}

function renderAttackGroup(kind) {
  const chrome = groupChrome(kind);
  const viewing = String(attackPanelState.viewPlayerId[kind] || '');
  if (chrome.detail) chrome.detail.classList.toggle('hidden', !viewing);
  if (chrome.pane) chrome.pane.classList.toggle('is-viewing-player', !!viewing);
  if (viewing) {
    if (chrome.view && chrome.view.querySelector('button:active')) return;
    if (chrome.name) chrome.name.textContent = viewedPlayerName(kind);
    renderOwnedTroopList(kind);
    return;
  }
  const list = kind === 'cabinet' ? refs.apCabinetList : kind === 'other' ? refs.apOtherList : refs.apVassalList;
  if (!list) return;
  const rows = groupRows(kind);
  if (list.querySelector('button:active')) return;
  const page = groupPageOf(kind, rows.length);
  const visible = rows.slice(page * ATTACK_SOURCE_PAGE, page * ATTACK_SOURCE_PAGE + ATTACK_SOURCE_PAGE);
  const existing = [...list.querySelectorAll('.ap-vassal-row')];
  const sameRows = existing.length === visible.length && visible.length && existing.every((li, index) => {
    const row = visible[index];
    return li.dataset.vassalId === String(row.vassalId || '')
      && (li.dataset.viewOnly === '1') === !!row.viewOnly;
  });
  if (sameRows) {
    existing.forEach((li, index) => {
      const name = li.querySelector('.ap-vassal-name');
      const meta = li.querySelector('.ap-vassal-meta');
      const btn = li.querySelector('.ap-vassal-call');
      if (visible[index].viewOnly) {
        if (name && meta) paintAttackVassal(visible[index], name, meta, null);
      } else if (name && meta && btn) paintAttackVassal(visible[index], name, meta, btn);
    });
    syncGroupPager(kind, rows.length);
    return;
  }
  if (!rows.length) {
    const member = memberAttackView();
    const lord = member ? myLordRelation() : null;
    const text = kind === 'other'
      ? '暂无其他玩家'
      : kind === 'cabinet'
      ? (member
        ? (lord && lord.cabinet === true ? '没有内阁成员' : '没有附庸')
        : '还没有内阁。在势力面板把附庸设为内阁')
      : (member ? '没有领主' : '暂无附庸：攻城胜利后可把守方收为附庸');
    const existingEmpty = list.querySelector('.pp-empty');
    if (existingEmpty && list.children.length === 1 && existingEmpty.textContent === text) {
      syncGroupPager(kind, 0);
      return;
    }
    list.textContent = '';
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = text;
    list.append(li);
    syncGroupPager(kind, 0);
    return;
  }
  list.textContent = '';
  for (const row of visible) {
    const li = document.createElement('li');
    li.className = 'ap-vassal-row';
    li.dataset.vassalId = String(row.vassalId || '');
    if (row.viewOnly) li.dataset.viewOnly = '1';

    const main = document.createElement('div');
    main.className = 'ap-vassal-main';
    const avatar = document.createElement('img');
    avatar.className = 'ap-vassal-avatar';
    avatar.alt = '';
    avatar.draggable = false;
    const copy = document.createElement('div');
    copy.className = 'ap-vassal-copy';
    const name = document.createElement('strong');
    name.className = 'ap-vassal-name';
    const meta = document.createElement('span');
    meta.className = 'ap-vassal-meta';
    copy.append(name, meta);
    main.append(avatar, copy);

    const actions = document.createElement('div');
    actions.className = 'ap-vassal-actions';
    if (row.viewOnly) {
      paintAttackVassal(row, name, meta, null);
      if (kind === 'other') actions.append(createPlayerViewButton(row, kind));
      else appendMemberActions(actions, row, kind);
      li.append(main, actions);
      list.append(li);
      continue;
    }
    const relief = createReliefButton(row);
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ap-vassal-cancel';
    cancel.textContent = '取消';
    cancel.hidden = true;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ap-vassal-call';
    paintAttackVassal(row, name, meta, btn);
    actions.append(relief, cancel, btn, createPlayerViewButton(row, kind));

    li.append(main, actions);
    list.append(li);
  }
  syncGroupPager(kind, rows.length);
}

function renderAttackVassals() {
  if (attackPanelState.tab === 'cabinet' || attackPanelState.tab === 'vassal' || attackPanelState.tab === 'other') {
    renderAttackGroup(attackPanelState.tab);
  }
}

/** 非己方页由部队面板的定时刷新调用，避免两处同时改同一列表。 */
export function renderOtherAttackList() {
  if (attackPanelState.tab !== 'other') return;
  renderAttackGroup('other');
}

/** 点「征调」：把当前攻打目标交给该附庸，由对方在征调面板里选择出兵城池与数量 */
function callVassal(vassalId) {
  const t = attackPanelState.target;
  if (!t) {
    showNotice('请先在地图上点选要攻打的城池，再征调附庸');
    return;
  }
  if (t.mode !== 'attack') {
    showNotice('征调只能用于攻打城池核心；驻军、驰援和助战请用「己方」标签页');
    return;
  }
  if (shieldedAttackText(t.city) || selectedAttackBlock(t)) {
    renderAttackTargetBox();
    updateAttackConfirmButton();
    return;
  }
  net.send({ t: 'vassal-mobilize', vassalId, cityId: t.city.id });
}

function attackSourceKey(src) {
  return src.type === 'garrison' ? `garrison:${src.marchId}` : `city:${src.cityId}`;
}

function conscriptMatchesGroup(vassalId, row, kind) {
  if (kind !== 'vassal' && kind !== 'cabinet') return true;
  const cabinet = vassalIsCabinet(vassalId, row);
  return kind === 'cabinet' ? cabinet : !cabinet;
}

/** 当前目标上、指定标签页已领命或已就绪的征召。ready 用于倒计时。 */
function pledgedConscriptForTarget(cityId, kind) {
  const id = String(cityId || '');
  if (!id) return null;
  let ready = null;
  let any = false;
  for (const [vassalId, row] of Object.entries(attackPanelState.vassalOrderStatus)) {
    if (!row || (row.status !== 'ready' && row.status !== 'obeyed')) continue;
    if (String(row.targetCityId || '') !== id) continue;
    if (!conscriptMatchesGroup(vassalId, row, kind)) continue;
    any = true;
    if (row.status !== 'ready') continue;
    const marchBy = Number(row.marchBy) || 0;
    if (marchBy <= Date.now()) continue;
    if (!ready || marchBy < ready.marchBy) ready = row;
  }
  return any ? { ready } : null;
}

function readyConscriptForTarget(cityId, kind) {
  const pledged = pledgedConscriptForTarget(cityId, kind);
  return pledged && pledged.ready ? pledged.ready : null;
}

function conscriptSecondsLeft(until) {
  return Math.max(0, Math.ceil((Number(until) - Date.now()) / 1000));
}

/** 出征按钮看已选目标。空格子写成「驻军」。没有选中时保持「出征」并不可用。 */
function attackConfirmLabel() {
  const t = attackPanelState.target;
  if (!t) return '出征';
  if (t.mode === 'plunder') return '劫掠';
  if (t.mode === 'chase') return '追击';
  if (t.mode === 'move') return '驻军';
  if (t.mode === 'relief') return '驰援';
  if (t.mode === 'assist') return '助战';
  return '出征';
}

function paintAttackConfirmButton(btn, enabled, countdown, labelOverride) {
  if (!btn) return;
  const label = labelOverride || attackConfirmLabel();
  btn.disabled = !enabled;
  btn.textContent = countdown > 0 && label === '出征' ? `出征 ${countdown}s` : label;
}

function garrisonSendsWhole(src) {
  return !!(src && src.type === 'garrison' && src.decoyArmy !== true);
}

function chosenAttackSources() {
  const chosen = [];
  let total = 0;
  for (const row of attackPanelState.rows) {
    if (!sourceCanSend(row.src)) continue;
    if (garrisonSendsWhole(row.src)) {
      if (!row.checkbox.checked) continue;
      chosen.push({ type: 'garrison', marchId: row.src.marchId, troops: row.src.troops, unitType: row.src.unitType || 'infantry' });
      total += row.src.troops;
      continue;
    }
    const value = Math.round(numberOrZero(row.input.value));
    if (row.src.type === 'garrison') {
      if (!Number.isFinite(value) || value < 1) continue;
      if (value > row.src.troops) {
        return { error: `「${row.src.name}」出兵数量需在 1 到 ${row.src.troops} 之间。`, row };
      }
      chosen.push({ type: 'garrison', marchId: row.src.marchId, troops: value, unitType: row.src.unitType || 'infantry' });
      total += value;
      continue;
    }
    const cap = Math.max(0, Math.round(Number(row.src.decoyPool) || 0));
    const decoyCount = row.decoyInput && row.src.showDecoy
      ? Math.round(numberOrZero(row.decoyInput.value))
      : 0;
    if (row.src.showDecoy && (!Number.isFinite(decoyCount) || decoyCount < 0 || decoyCount > cap)) {
      return { error: `疑军只有 ${cap}，派出数量需在 0 到 ${cap} 之间。`, row };
    }
    if ((!Number.isFinite(value) || value < 1) && decoyCount < 1) continue;
    if (!Number.isFinite(value) || value < 0 || value > row.src.troops) {
      return { error: `「${row.src.name}」出兵数量需在 0 到 ${row.src.troops} 之间。`, row };
    }
    chosen.push({
      type: 'city',
      cityId: row.src.cityId,
      unitType: row.src.unitType || 'infantry',
      troops: Math.max(0, value),
      decoyCount: Math.max(0, decoyCount),
    });
    total += Math.max(0, value) + Math.max(0, decoyCount);
  }
  return { chosen, total };
}

function submitConscriptClaim() {
  const claim = attackPanelState.conscriptClaim;
  if (!claim || claim.sending) return;
  const left = conscriptSecondsLeft(claim.decideBy);
  if (left <= 0) {
    attackPanelState.conscriptClaim = null;
    setAttackPanelError('征召已超时');
    updateAttackConfirmButton();
    return;
  }
  const picked = chosenAttackSources();
  if (picked.error) {
    setAttackPanelError(picked.error);
    if (picked.row) {
      revealAttackSource(picked.row);
      if (picked.row.input) {
        picked.row.input.focus();
        picked.row.input.select();
      }
    }
    return;
  }
  if (!picked.total) {
    setAttackPanelError('请先勾选要征召的部队。');
    return;
  }
  claim.sending = true;
  setAttackPanelError('');
  net.send({
    t: 'vassal-order-reply',
    orderId: claim.orderId,
    action: claim.claimMode ? 'claim' : 'ready',
    sources: picked.chosen,
    troops: picked.total,
  });
}

export function openConscriptClaim(order) {
  if (!order || !order.orderId) return;
  const decideBy = Number(order.decideBy) || 0;
  if (decideBy && decideBy <= Date.now()) {
    showNotice('这次征召已经超时');
    return;
  }
  attackPanelState.conscriptClaim = {
    orderId: String(order.orderId),
    decideBy,
    lordName: order.lordName || '宗主',
    claimMode: order.claimMode === true,
    sending: false,
  };
  if (!inGameView()) {
    showNotice(`${order.lordName || '宗主'} 征召你的部队。进入对局后，在攻打面板点就绪。`);
    return;
  }
  setAttackPanelTab('own');
  setAttackMode(true);
  setAttackPanelError('');
  showNotice(`${order.lordName || '宗主'} 征召你的部队。勾选要交出的部队后点就绪。`);
  updateAttackConfirmButton();
}

function updateAttackConfirmButton() {
  const claim = attackPanelState.conscriptClaim;
  if (claim && conscriptSecondsLeft(claim.decideBy) <= 0) {
    attackPanelState.conscriptClaim = null;
    showNotice('征召已超时');
  }
  const btn = refs.apActionBtn;
  const activeClaim = attackPanelState.conscriptClaim;
  const t = attackPanelState.target;
  const selected = !!t && !selectedAttackBlock(t);
  renderAttackTargetBox();
  if (!btn) return;
  if (!t) {
    btn.disabled = false;
    btn.textContent = attackPanelState.picking ? '取消攻打' : '选择目标';
    return;
  }
  const tab = normalizeAttackTab(attackPanelState.tab);
  if (tab === 'other') {
    paintAttackConfirmButton(btn, false, 0);
    return;
  }
  if (tab === 'own' && activeClaim) {
    paintAttackConfirmButton(
      btn,
      attackOwnSelectedTroops() > 0,
      0,
      `就绪 ${conscriptSecondsLeft(activeClaim.decideBy)}s`,
    );
    return;
  }
  if (tab === 'vassal' || tab === 'cabinet') {
    if (memberAttackView()) {
      paintAttackConfirmButton(btn, false, 0);
      return;
    }
    const cityId = t.mode === 'attack' && t.city ? t.city.id : '';
    const pledged = cityId ? pledgedConscriptForTarget(cityId, tab) : null;
    const ready = pledged && pledged.ready;
    paintAttackConfirmButton(
      btn,
      !!(selected && pledged && t.mode !== 'chase'),
      ready ? conscriptSecondsLeft(ready.marchBy) : 0,
    );
    return;
  }
  paintAttackConfirmButton(btn, selected && attackOwnSelectedTroops() > 0, 0);
}

function onAttackActionClick() {
  if (!attackPanelState.target) {
    attackPanelState.picking = !attackPanelState.picking;
    if (refs.canvas) refs.canvas.style.cursor = attackTargetPicking() ? 'crosshair' : '';
    if (refs.opsHint) {
      refs.opsHint.textContent = attackPanelState.picking
        ? '攻打：悬停非己方核心为出征，悬停空格子为驻军'
        : '攻打：点「选择目标」后在地图上点城池';
    }
    updateAttackConfirmButton();
    window.dispatchEvent(new Event('rts:redraw'));
    return;
  }
  const tab = normalizeAttackTab(attackPanelState.tab);
  if (tab === 'vassal' || tab === 'cabinet') submitGroupMarch(tab);
  else if (tab === 'own') submitAttackPanel();
}

/** 地图点击可以写入攻打目标：正在选目标，或已经选中一座城。 */
export function attackTargetPicking() {
  return !!(attackState.active && (attackPanelState.picking || attackPanelState.target));
}

/** 城池信息标签上的按钮：自己的城被攻打时左上角是求援，同势力其他城被攻打或己方正在攻打的城是助战，其余非己方城是攻打。 */
export function cityMapActionLabel(city) {
  if (!city) return '';
  const owner = ownerOfCity(city.id);
  if (owner && String(owner.id) === String(me.id) && cityInBattle(city.id)) return '求援';
  if (owner && factionPlayerIds().has(owner.id)) return cityInBattle(city.id) ? '助战' : '';
  if (ownFactionAttacking(city)) return '助战';
  return '攻打';
}

/** 攻打或助战被挡住时的原因。求援不走这里。 */
export function cityMapActionBlock(city) {
  if (!city) return '无法攻打';
  if (!ownCities().length) return '你还没有城池，无法出征';
  return attackCoreBlockReason(city, ownerOfCity(city.id)) || '';
}

/** 城池信息上的攻打、助战现在就能发出。求援单独判断，不算可攻打。 */
export function cityMapActionReady(city) {
  const label = cityMapActionLabel(city);
  if (label !== '攻打' && label !== '助战') return false;
  return !cityMapActionBlock(city);
}

/** 从城池信息标签进入攻打，并把这座城写成已选目标。 */
export function beginCityMapAction(city) {
  if (!inGameView() || !city || !Number.isInteger(city.x) || !Number.isInteger(city.y)) return;
  if (!cityMapActionReady(city)) return;
  attackPanelState.picking = true;
  if (!attackState.active) setAttackMode(true);
  else if (refs.canvas) refs.canvas.style.cursor = 'crosshair';
  setAttackPanelTab('own');
  handleAttackClick({ x: city.x, y: city.y });
  if (refs.opsHint) refs.opsHint.textContent = '攻打：悬停非己方核心为出征，悬停空格子为驻军';
}

function attackOwnSelectedTroops() {
  let selected = 0;
  for (const row of attackPanelState.rows) {
    if (!sourceCanSend(row.src)) continue;
    if (garrisonSendsWhole(row.src)) {
      if (row.checkbox.checked) selected += row.src.troops;
      continue;
    }
    const value = Math.max(0, Math.round(numberOrZero(row.input.value)));
    const cap = Math.max(0, Math.round(Number(row.src.decoyPool) || 0));
    const decoyCount = row.decoyInput && row.src.showDecoy
      ? Math.max(0, Math.min(cap, Math.round(numberOrZero(row.decoyInput.value))))
      : 0;
    if (value < 1 && decoyCount < 1) continue;
    selected += value + decoyCount;
  }
  return selected;
}

function updateAttackPanelTotal() {
  updateAttackConfirmButton();
}

function sourceStartCell(src) {
  if (!src) return null;
  if (src.type === 'garrison') {
    const march = (marchView.marches || []).find((item) => item && String(item.id) === String(src.marchId));
    if (!march) return null;
    if (src.away) return march.from || march.home || null;
    return (march.target || march.from) || null;
  }
  const city = ownCities().find((item) => item && item.id === src.cityId);
  return cityCoreOf(city);
}

/** 当前这一天有多长。对局时钟优先，还没同步时用本局规则。 */
function currentDayMs() {
  const clock = Number(roundClock.daySeconds);
  const configured = Number(lobby.config && lobby.config.daySeconds);
  const seconds = clock > 0 ? clock : configured;
  return Math.max(1000, (Number.isFinite(seconds) && seconds > 0 ? seconds : 10) * 1000);
}

/** 当前这一天还剩多少毫秒。时钟越过整日时按一天长度取余，避免卡在结算前。 */
function dayRemainMs() {
  const dayMs = currentDayMs();
  const startedAt = Number(roundClock.dayStartedAt) || 0;
  if (!startedAt) return dayMs;
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const elapsed = now - startedAt;
  if (!Number.isFinite(elapsed) || elapsed <= 0) return dayMs;
  return dayMs - (elapsed % dayMs);
}

/**
 * 路程颜色按到达时刻相对当前这一天：
 * 今天剩余时间内能到为绿色，要跨到下一天为原色，下一天也到不了为红色。
 */
function routeTone(ms) {
  const travel = Math.max(0, Number(ms) || 0);
  const dayMs = currentDayMs();
  const remain = dayRemainMs();
  if (travel <= remain) return 'ready';
  if (travel <= remain + dayMs) return '';
  return 'spent';
}

function routeDayParts(src) {
  const target = attackPanelState.target;
  if (!target || !target.hit) return null;
  const originId = src.type === 'city'
    ? src.cityId
    : (() => {
      const march = (marchView.marches || []).find((item) => item && String(item.id) === String(src.marchId));
      const home = march && (march.home || march.from);
      const city = home ? cityAtCell(getGameMap(), home.x, home.y) : null;
      return city && city.id;
    })();
  const plan = mapRoutePlan(getGameMap(), sourceStartCell(src), target.hit);
  if (!plan) return { value: '—', unit: '', ms: null, tone: '' };
  const dayMs = currentDayMs();
  const days = plan.ms / dayMs;
  const rounded = Math.round((Number.isFinite(days) ? days : 0) * 10) / 10;
  const value = rounded > 0 && !Number.isInteger(rounded) ? rounded.toFixed(1) : String(Math.max(0, rounded));
  return { value, unit: '天', ms: plan.ms, tone: routeTone(plan.ms) };
}

function refreshAttackRouteColors() {
  const list = refs.apSources;
  if (!list) return;
  for (const num of list.querySelectorAll('.ap-source-num[data-route-ms]')) {
    const tone = routeTone(Number(num.dataset.routeMs));
    num.classList.toggle('is-ready', tone === 'ready');
    num.classList.toggle('is-spent', tone === 'spent');
  }
}

function sourceBlockReason(src) {
  if (sourceCanSend(src)) return '';
  if (src && src.awayText) return src.awayText;
  if (src && src.blocked) return '交战中，不能派出守军';
  if (src && src.reserved) return `已征召 ${src.reserved}，不能再出征`;
  if (!src || src.troops < 1) return '没有可出的兵';
  return '当前不能派出';
}

function attackSourceDetail(src) {
  const troops = Math.max(0, Math.round(Number(src && src.troops) || 0));
  const separate = !!(src && src.type === 'city' && src.showDecoy);
  const marked = separate ? Number(src.decoyPool) || 0 : Number(src && src.decoyTroops) || 0;
  const decoys = separate
    ? Math.max(0, Math.round(marked))
    : Math.max(0, Math.min(troops, Math.round(marked)));
  return {
    troops,
    decoys,
    decoysSeparate: separate,
    route: routeDayParts(src),
    extra: sourceBlockReason(src),
  };
}

function battleOfMarch(march) {
  const id = String(march && march.battleId || '');
  if (!id) return null;
  return (marchView.battles || []).find((battle) => battle && String(battle.id) === id) || null;
}

/** 正在守方城池交战里的部队，而不是攻城或野外交战。 */
function marchDefendingCity(march) {
  if (!march || march.supportSide === 'attacker') return false;
  const battle = battleOfMarch(march);
  if (march.supportSide === 'defender') return !battle || battle.field !== true;
  if (!battle || battle.field === true || !battle.cityId) return false;
  const attackerUid = battle.attacker && battle.attacker.uid;
  const attackerId = battle.attacker && battle.attacker.id;
  if (attackerUid != null && String(attackerUid) !== '' && String(attackerUid) === String(march.uid)) return false;
  if (attackerId && String(attackerId) === String(march.playerId)) return false;
  const defenderUid = battle.defender && battle.defender.uid;
  const defenderId = battle.defender && battle.defender.id;
  if (defenderUid != null && String(defenderUid) !== '' && String(defenderUid) === String(march.uid)) return true;
  if (defenderId && String(defenderId) === String(march.playerId)) return true;
  return false;
}

/** 被征调的部队：兵还算原主的，指挥权在征调方。 */
function conscriptOwned(march) {
  if (!march) return false;
  if (march.conscripting || march.forLord === true) return true;
  return !!(march.claimUid && String(march.claimUid) !== String(march.uid));
}

/** 攻打面板部队格子的状态：空闲中为绿，其余为红。征调没结束前一律是征调中。 */
export function attackTroopStatus(march) {
  if (march && march.cityStock) return { text: '守军', tone: 'ready' };
  if (conscriptOwned(march)) return { text: '征调中', tone: 'spent' };
  if (march && march.status === 'returning') return { text: '返程中', tone: 'spent' };
  const fighting = !!(march && (march.status === 'fighting' || march.battleId));
  if (fighting && marchDefendingCity(march)) return { text: '守城中', tone: 'spent' };
  if (fighting) return { text: '交战中', tone: 'spent' };
  if (march && march.role === 'support' && march.supportSide !== 'attacker') return { text: '驰援中', tone: 'spent' };
  if (march && march.status !== 'garrison' && (march.status === 'marching' || march.status === 'returning' || march.role === 'chase')) {
    return { text: '行军中', tone: 'spent' };
  }
  return { text: '空闲中', tone: 'ready' };
}

function attackSourceStatus(src) {
  if (src && src.type === 'garrison') {
    const march = marchOfAttackSource(src);
    if (march) return attackTroopStatus(march);
    if (src.conscripting) return { text: '征调中', tone: 'spent' };
    return { text: '空闲中', tone: 'ready' };
  }
  if (src && src.blocked) return { text: '守城中', tone: 'spent' };
  if (src && src.conscripting) return { text: '征调中', tone: 'spent' };
  return { text: '空闲中', tone: 'ready' };
}

function attackSourceCardKey(src, detail) {
  const status = attackSourceStatus(src);
  const route = detail.route ? `${detail.route.value}${detail.route.unit}` : '—';
  return [
    status.text,
    status.tone,
    detail.troops,
    detail.decoys || 0,
    detail.decoysSeparate ? 'sep' : '',
    route,
    detail.route && detail.route.tone || '',
    src && src.stationName || '—',
    conscriptLocked(src) ? '1' : '0',
    detail.extra || '',
  ].join('\u0001');
}

function sourceStatCard(label, value, valueClass, routeMs) {
  const card = document.createElement('span');
  card.className = 'ap-source-card';
  const title = document.createElement('em');
  title.textContent = label;
  const num = document.createElement('b');
  num.className = 'ap-source-num';
  if (valueClass) num.classList.add(valueClass);
  if (label === '路程' && Number.isFinite(routeMs)) num.dataset.routeMs = String(Math.round(routeMs));
  if (label === '驻地') num.classList.add('is-wrap');
  num.textContent = value;
  card.append(title, num);
  return card;
}

/** 驻地名字超出卡片宽度时换行并缩小字号，高度仍限制在卡片内。 */
function fitStationValue(el) {
  if (!el || el.clientWidth <= 0) return;
  const sizes = [13, 11, 10, 9];
  const current = Number.parseInt(el.style.fontSize, 10);
  if (sizes.includes(current) && el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return;
  for (let i = 0; i < sizes.length; i += 1) {
    el.style.fontSize = `${sizes[i]}px`;
    el.style.whiteSpace = i === 0 ? 'nowrap' : 'normal';
    if (el.scrollWidth <= el.clientWidth + 1 && el.scrollHeight <= el.clientHeight + 1) return;
  }
}

function fitStationValues() {
  const list = refs.apSources;
  if (!list) return;
  for (const el of list.querySelectorAll('.ap-source-num.is-wrap')) fitStationValue(el);
}

/** 已经处在征调里、又不是正在勾选要交出的部队时，这支部队不能再被使用。 */
function conscriptLocked(src) {
  return !!(src && src.conscripting) && !attackPanelState.conscriptClaim;
}

function sourceReturning(src) {
  const march = marchOfAttackSource(src);
  return !!(march && march.status === 'returning');
}

/** 交战中、行军中、驰援中、守城中仍用正常颜色。返程中、征调中同样不置灰。其余不能出征的来源继续置灰。 */
function sourceKeepsColor(src) {
  const text = attackSourceStatus(src).text;
  return text === '交战中' || text === '行军中' || text === '驰援中' || text === '守城中' || text === '返程中' || text === '征调中';
}

/** 返程中、守城中、征调中不能勾选出征。守城结束且城池未被攻破后，状态不再是守城中，勾选框会重新出现。宗主征召时，征调中的部队仍要能勾选后点就绪。 */
function sourceHidesCheck(src) {
  if (sourceReturning(src) || conscriptLocked(src)) return true;
  const text = attackSourceStatus(src).text;
  if (text === '守城中') return true;
  return text === '征调中' && !attackPanelState.conscriptClaim;
}

function decoyHeldInCity(src) {
  if (!src || src.type !== 'garrison' || src.decoyArmy !== true) return false;
  const march = marchOfAttackSource(src);
  if (march && march.status !== 'garrison') return false;
  const cell = march ? (march.target || march.from) : null;
  if (!cell) return true;
  return isCityCoreCellClient(cell);
}

function fillTroopCount(num, troops, decoys, separate) {
  const total = Math.max(0, Math.round(Number(troops) || 0));
  const raw = Math.max(0, Math.round(Number(decoys) || 0));
  const decoy = separate ? raw : Math.min(total, raw);
  const real = separate ? total : total - decoy;
  num.classList.remove('is-ready', 'is-spent');
  num.replaceChildren();
  num.append(document.createTextNode(String(real)));
  if (decoy <= 0) return;
  const mark = document.createElement('span');
  mark.className = 'ap-decoy-num';
  mark.textContent = `,${decoy}`;
  num.append(mark);
}

function syncSourceOperate(operate, src) {
  const text = attackSourceStatus(src).text;
  const city = !!(src && src.type === 'city');
  const heldDecoy = decoyHeldInCity(src);
  const locked = city || heldDecoy || conscriptLocked(src) || text === '征调中' || text === '守城中';
  const returning = sourceReturning(src);
  operate.disabled = locked || returning;
  operate.title = city
    ? '城池守军不能操作'
    : heldDecoy
      ? '城内疑军和守军一样，用数量派出'
      : returning
      ? '返程中的部队不能操作'
      : text === '守城中'
        ? '守城中不能操作'
        : (locked ? '征调期间不能操作这支部队' : '打开这支部队的驻军、变更目标和召回');
}

function sourceHasDecoys() {
  return false;
}

function sourceCanSend(src) {
  if (sourceHidesCheck(src)) return false;
  if (!src || src.blocked === true) return false;
  if (src.troops >= 1) return true;
  return !!(src.showDecoy && src.decoyPool > 0);
}

function makeDecoyToggle(checked) {
  const label = document.createElement('label');
  label.className = 'ap-decoy-toggle';
  const box = document.createElement('input');
  box.type = 'checkbox';
  box.className = 'ap-decoy-check';
  box.checked = checked === true;
  const text = document.createElement('span');
  text.textContent = `一并加入疑兵 ${myDecoys.count}`;
  label.append(box, text);
  label.addEventListener('click', (event) => event.stopPropagation());
  return { label, box };
}

function syncDecoyToggle(entry, savedChecked) {
  const show = sourceHasDecoys(entry.src);
  entry.row.classList.toggle('has-decoy', show);
  if (!show) {
    if (entry.decoyLabel) entry.decoyLabel.remove();
    entry.decoyLabel = null;
    entry.decoy = null;
    return;
  }
  if (!entry.decoy) {
    const made = makeDecoyToggle(savedChecked === true);
    entry.decoy = made.box;
    entry.decoyLabel = made.label;
    entry.row.append(made.label);
    made.box.addEventListener('change', () => updateAttackPanelTotal());
  } else {
    const text = entry.decoyLabel && entry.decoyLabel.querySelector('span');
    if (text) text.textContent = `一并加入疑兵 ${myDecoys.count}`;
  }
}

/** 打开面板时为 0；刷新时保留玩家敲的数字，并夹在 0 和可用兵力之间。 */
function attackSourceAmount(src, saved) {
  if (!sourceCanSend(src)) return '0';
  if (!saved) return '0';
  const raw = String(saved.value ?? '');
  if (raw.trim() === '') return '0';
  const n = Math.round(numberOrZero(raw));
  return String(Math.max(0, Math.min(src.troops, n)));
}

const STEALTH_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 12s3.6-6 9-6 9 6 9 6-3.6 6-9 6-9-6-9-6Z"/><path d="M4.5 5.5 19.5 18.5"/></svg>';
const SLOW_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6.5 12 12.5 18 6.5"/><path d="M6 13 12 19 18 13"/></svg>';
const BERSERK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2.5c.8 3.2 3.4 4.6 3.6 8.1.2 2.6-1.6 5.4-3.6 5.4s-3.8-2.8-3.6-5.4C8.6 7.1 11.2 5.7 12 2.5Z"/><path d="M9.2 16.8c.6 2.4 1.6 3.7 2.8 4.7 1.2-1 2.2-2.3 2.8-4.7"/></svg>';
const BERSERK_TIP = '【破釜沉舟】 造成双倍伤害，但不能作为援军或加入混战';

function bridgeSlowTip(percent) {
  return `【据水断桥】影响，部队移动速度减少${percent}%`;
}

/** 这支部队当前所在城正被非本势力的据水断桥覆盖时，返回减速百分比。 */
function sourceSlowPercent(src) {
  if (!src) return 0;
  const now = marchClockNow();
  let cityId = '';
  let faction = '';
  if (src.type === 'city') {
    cityId = String(src.cityId || '');
    faction = marchFactionKey({ playerId: me.id });
  } else {
    const march = marchOfAttackSource(src);
    if (!march) return 0;
    const cell = marchStandCell(march);
    const city = cell ? cityAtCell(getGameMap(), cell.x, cell.y) : null;
    cityId = city && city.id ? String(city.id) : '';
    faction = marchFactionKey(march);
  }
  if (!cityId) return 0;
  let percent = 0;
  for (const row of marchView.bridges || []) {
    if (!row || String(row.cityId) !== cityId) continue;
    const from = Number(row.from) || 0;
    const until = Number(row.until) || 0;
    if (now < from || now >= until) continue;
    const key = row.factionKey || (
      row.factionRootId !== undefined && row.factionRootId !== null && String(row.factionRootId) !== ''
        ? `f:${row.factionRootId}`
        : ''
    );
    if (key && key === faction) continue;
    const rate = Math.round(Number(row.slowPercent));
    const next = Number.isFinite(rate) && rate > 0 ? Math.min(100, rate) : 100;
    if (next > percent) percent = next;
  }
  return percent;
}

function placeStealthTip(mark, tip) {
  const rect = mark.getBoundingClientRect();
  tip.style.position = 'fixed';
  tip.style.left = `${toLayoutX(Math.max(8, rect.left))}px`;
  tip.style.top = `${toLayoutY(rect.bottom + 6)}px`;
  tip.style.right = 'auto';
  tip.style.zIndex = '40';
}

function nameMark(name, className) {
  let node = name.nextElementSibling;
  while (node && node.classList && (node.classList.contains('ap-unit-icon') || node.classList.contains('ap-stealth-icon') || node.classList.contains('ap-slow-icon') || node.classList.contains('ap-berserk-icon'))) {
    if (node.classList.contains(className)) return node;
    node = node.nextElementSibling;
  }
  return null;
}

function myTroopIcon() {
  const self = (roundRoster.players || []).find((row) => row && String(row.id) === String(me.id));
  return self && typeof self.troopIcon === 'string' ? self.troopIcon : '';
}

/** 状态图标排在兵种图标后面。 */
function afterTroopName(name) {
  const next = name && name.nextElementSibling;
  if (next && next.classList && next.classList.contains('ap-unit-icon')) return next;
  return name;
}

/** 已经派出的部队，名字后面标上这支部队的兵种图标。 */
function paintUnitKindIcon(name, src) {
  if (!name) return;
  const show = !!(src && src.marchId && src.unitType);
  let icon = name.nextElementSibling;
  const exists = !!(icon && icon.classList && icon.classList.contains('ap-unit-icon'));
  if (!show) {
    if (exists) icon.remove();
    return;
  }
  const kind = ['infantry', 'archer', 'cavalry'].includes(src.unitType) ? src.unitType : 'infantry';
  const label = src.decoyArmy ? '疑军' : (src.troopKind || marchKindLabel(kind));
  const file = unitIconFile(kind, myTroopIcon());
  if (!exists) {
    icon = document.createElement('img');
    icon.className = 'ap-unit-icon';
    name.after(icon);
  }
  const url = `/assets/troops/${file}`;
  if (icon.getAttribute('src') !== url) icon.src = url;
  icon.alt = label;
  icon.title = label;
}

function bindNameTip(mark, tip) {
  const place = () => placeStealthTip(mark, tip);
  mark.addEventListener('mouseenter', () => {
    if (!acceptHoverTip(mark)) return;
    place();
  });
  mark.addEventListener('focus', place);
}

/** 隐身部队在名称后面加图标。悬停时说明当前谁能看见。 */
function stealthAudienceTip() {
  const lord = myLordRelation();
  if (lord && lord.cabinet !== true) return '状态：隐身，只对你和领主可见';
  return '状态：隐身，只对你、领主和内阁可见';
}

function paintSourceName(name, text, hidden, slowPercent = 0, berserk = false) {
  if (!name) return;
  const label = text || '';
  if (name.textContent !== label) name.textContent = label;
  const stealth = nameMark(name, 'ap-stealth-icon');
  if (hidden && !stealth) {
    const mark = document.createElement('span');
    mark.className = 'ap-stealth-icon';
    mark.tabIndex = 0;
    const tipText = stealthAudienceTip();
    mark.setAttribute('aria-label', tipText);
    mark.innerHTML = STEALTH_ICON;
    const tip = document.createElement('span');
    tip.className = 'pp-help-tip ap-stealth-tip';
    tip.setAttribute('role', 'tooltip');
    tip.textContent = tipText;
    mark.append(tip);
    bindNameTip(mark, tip);
    const slow = nameMark(name, 'ap-slow-icon');
    if (slow) slow.after(mark);
    else afterTroopName(name).after(mark);
  } else if (!hidden && stealth) stealth.remove();
  paintSourceSlow(name, slowPercent);
  paintSourceBerserk(name, berserk);
}

/** 据水断桥作用中的部队，名称后面加减速标识。离开城池或技能结束后去掉。 */
function paintSourceSlow(name, slowPercent) {
  if (!name) return;
  const rate = Math.round(Number(slowPercent) || 0);
  const mark = nameMark(name, 'ap-slow-icon');
  if (rate <= 0) {
    if (mark) mark.remove();
    return;
  }
  const text = bridgeSlowTip(rate);
  if (mark) {
    if (mark.getAttribute('aria-label') !== text) mark.setAttribute('aria-label', text);
    const tip = mark.querySelector('.ap-slow-tip');
    if (tip && tip.textContent !== text) tip.textContent = text;
    return;
  }
  const made = document.createElement('span');
  made.className = 'ap-slow-icon';
  made.tabIndex = 0;
  made.setAttribute('aria-label', text);
  made.innerHTML = SLOW_ICON;
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip ap-slow-tip';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = text;
  made.append(tip);
  bindNameTip(made, tip);
  afterTroopName(name).after(made);
}

function sourceBerserk(src) {
  if (!src || src.type === 'city' || src.troopKind === '守军' || !src.marchId) return false;
  const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
  const march = marches.find((row) => row && String(row.id) === String(src.marchId));
  return (Number(march && march.berserkUntil) || 0) > marchClockNow();
}

/** 外派部队名称右侧的狂暴标志。守军不加。技能结束后去掉。 */
function paintSourceBerserk(name, active) {
  if (!name) return;
  const mark = nameMark(name, 'ap-berserk-icon');
  if (!active) {
    if (mark) mark.remove();
    return;
  }
  if (mark) return;
  const made = document.createElement('span');
  made.className = 'ap-berserk-icon';
  made.tabIndex = 0;
  made.setAttribute('aria-label', BERSERK_TIP);
  made.innerHTML = BERSERK_ICON;
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip ap-berserk-tip';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = BERSERK_TIP;
  made.append(tip);
  bindNameTip(made, tip);
  afterTroopName(name).after(made);
}

/** 破釜沉舟开始或结束时，己方标签页上的狂暴标志跟着变。 */
export function syncAttackBerserkMarks() {
  if (!attackPanelState.open || normalizeAttackTab(attackPanelState.tab) !== 'own') return;
  for (const entry of attackPanelState.rows) {
    const name = entry.row.querySelector('.ap-source-name');
    paintSourceBerserk(name, sourceBerserk(entry.src));
  }
}

/** 部队走进或离开据水断桥的城时，己方标签页上的减速标识要跟着变。 */
export function syncAttackSlowMarks() {
  if (!attackPanelState.open || normalizeAttackTab(attackPanelState.tab) !== 'own') return;
  for (const entry of attackPanelState.rows) {
    const name = entry.row.querySelector('.ap-source-name');
    paintSourceSlow(name, sourceSlowPercent(entry.src));
  }
}

function paintAttackSourceText(row, src) {
  const name = row.querySelector('.ap-source-name');
  paintUnitKindIcon(name, src);
  paintSourceName(name, src.name || '', src.hidden === true, sourceSlowPercent(src), sourceBerserk(src));
  const detail = attackSourceDetail(src);
  const station = row.querySelector('.ap-source-station');
  const stock = row.querySelector('.ap-source-stock');
  const extra = row.querySelector('.ap-source-extra');
  if (station) {
    if (station.textContent) station.textContent = '';
    station.classList.add('hidden');
  }
  let rebuilt = false;
  if (stock) {
    const statusText = attackSourceStatus(src).text;
    if (src.type === 'city' || sourceReturning(src) || statusText === '征调中' || statusText === '守城中' || conscriptLocked(src)) stock.dataset.mode = '';
    if (stock.dataset.mode === 'ops') paintAttackSourceOps(stock, src);
    else rebuilt = paintAttackSourceCards(stock, src, detail);
  }
  const why = row.querySelector('.ap-source-why');
  const whyTip = row.querySelector('.ap-source-why-tip');
  if (why) why.classList.toggle('hidden', !detail.extra);
  if (whyTip) whyTip.textContent = detail.extra || '';
  if (extra) extra.classList.add('hidden');
  return rebuilt;
}

function sourceStatNumber(stock, label) {
  for (const card of stock.querySelectorAll(':scope > .ap-source-card')) {
    const title = card.querySelector('em');
    if (title && title.textContent === label) return card.querySelector('b');
  }
  return null;
}

function paintStatNumber(num, value, valueClass) {
  const text = String(value);
  const changed = num.textContent !== text;
  if (changed) num.textContent = text;
  num.classList.toggle('is-ready', valueClass === 'is-ready');
  num.classList.toggle('is-spent', valueClass === 'is-spent');
  return changed;
}

function paintAttackSourceCards(stock, src, detail) {
  const key = attackSourceCardKey(src, detail);
  if (stock.dataset.card === key && stock.querySelector('.ap-source-card')) return false;
  const status = attackSourceStatus(src);
  const route = detail.route;
  const routeText = route ? `${route.value}${route.unit}` : '—';
  const routeClass = route && route.tone === 'ready' ? 'is-ready' : (route && route.tone === 'spent' ? 'is-spent' : '');
  const statusNum = sourceStatNumber(stock, '状态');
  const troopsNum = sourceStatNumber(stock, '数量');
  const routeNum = sourceStatNumber(stock, '路程');
  const stationNum = sourceStatNumber(stock, '驻地');
  if (statusNum && troopsNum && routeNum && stationNum && stock.querySelector(':scope > .ap-source-op')) {
    paintStatNumber(statusNum, status.text, status.tone === 'ready' ? 'is-ready' : 'is-spent');
    fillTroopCount(troopsNum, detail.troops, detail.decoys, detail.decoysSeparate);
    paintStatNumber(routeNum, routeText, routeClass);
    const stationChanged = paintStatNumber(stationNum, src.stationName || '—', '');
    if (route && Number.isFinite(route.ms)) routeNum.dataset.routeMs = String(Math.round(route.ms));
    else delete routeNum.dataset.routeMs;
    const operate = stock.querySelector(':scope > .ap-source-op');
    if (operate) syncSourceOperate(operate, src);
    stock.dataset.card = key;
    return stationChanged;
  }
  stock.dataset.card = key;
  stock.replaceChildren();
  const operate = document.createElement('button');
  operate.type = 'button';
  operate.className = 'ap-source-op';
  operate.textContent = '操作';
  syncSourceOperate(operate, src);
  operate.addEventListener('click', (event) => {
    event.stopPropagation();
    event.preventDefault();
    if (operate.disabled) return;
    stock.dataset.mode = 'ops';
    paintAttackSourceOps(stock, src);
  });
  stock.append(
    sourceStatCard('状态', status.text, status.tone === 'ready' ? 'is-ready' : 'is-spent'),
    sourceStatCard('数量', String(detail.troops)),
    sourceStatCard('路程', routeText, routeClass, route && route.ms),
    sourceStatCard('驻地', src.stationName || '—'),
    operate,
  );
  const countNum = sourceStatNumber(stock, '数量');
  if (countNum) fillTroopCount(countNum, detail.troops, detail.decoys, detail.decoysSeparate);
  return true;
}

function paintAttackSourceOps(stock, src) {
  let station = stock.querySelector('[data-march-cmd="station"]');
  let retarget = stock.querySelector('[data-march-cmd="retarget"]');
  let recall = stock.querySelector('[data-march-cmd="recall"]');
  let back = stock.querySelector('[data-march-cmd="back"]');
  if (!station || !retarget || !recall || !back) {
    stock.replaceChildren();
    station = attackSourceCommand('station', '驻军');
    retarget = attackSourceCommand('retarget', '变更目标');
    recall = attackSourceCommand('recall', '召回');
    back = attackSourceCommand('back', '返回');
    const run = (kind, button, event) => {
      event.stopPropagation();
      event.preventDefault();
      if (kind === 'back') {
        stock.dataset.mode = '';
        const row = stock.closest('.ap-source-row');
        const entry = attackPanelState.rows.find((item) => item.row === row);
        if (entry) paintAttackSourceText(entry.row, entry.src);
        return;
      }
      const row = stock.closest('.ap-source-row');
      const entry = attackPanelState.rows.find((item) => item.row === row);
      const march = marchOfAttackSource(entry ? entry.src : src);
      if (!march || button.disabled) return;
      runOwnMarchCommand(kind, march, button);
    };
    station.addEventListener('click', (event) => run('station', station, event));
    retarget.addEventListener('click', (event) => run('retarget', retarget, event));
    recall.addEventListener('click', (event) => run('recall', recall, event));
    back.addEventListener('click', (event) => run('back', back, event));
    stock.append(station, retarget, recall, back);
  }
  applyOwnMarchCommands({ station, retarget, recall }, marchOfAttackSource(src));
}

function marchOfAttackSource(src) {
  if (!src || src.type !== 'garrison' || !src.marchId) return null;
  return (marchView.marches || []).find((march) => march && String(march.id) === String(src.marchId)) || null;
}

function attackSourceCommand(kind, label) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'ap-source-op';
  button.dataset.marchCmd = kind;
  button.textContent = label;
  return button;
}

function syncAttackSourceAmount(entry) {
  const canSend = sourceCanSend(entry.src);
  const locked = conscriptLocked(entry.src);
  const hideCheck = sourceHidesCheck(entry.src);
  const garrison = garrisonSendsWhole(entry.src);
  if (entry.side) entry.side.classList.toggle('hidden', locked || (hideCheck && garrison));
  if (entry.stepper) entry.stepper.classList.toggle('hidden', locked || garrison);
  if (entry.checkbox) entry.checkbox.classList.toggle('hidden', hideCheck);
  entry.row.classList.toggle('is-garrison', garrison);
  entry.checkbox.disabled = !canSend || hideCheck;
  entry.row.classList.toggle('off', !sourceKeepsColor(entry.src) && !canSend);
  if (hideCheck) entry.checkbox.checked = false;
  if (garrison) {
    if (!canSend) entry.checkbox.checked = false;
    return;
  }
  const value = canSend ? Math.max(0, Math.min(entry.src.troops, Math.round(numberOrZero(entry.input.value)))) : 0;
  const cap = Math.max(0, Math.round(Number(entry.src.decoyPool) || 0));
  let decoyValue = 0;
  if (entry.decoyInput) {
    decoyValue = canSend ? Math.max(0, Math.min(cap, Math.round(numberOrZero(entry.decoyInput.value)))) : 0;
    entry.decoyInput.max = String(cap);
    entry.decoyInput.value = String(decoyValue);
    entry.decoyInput.disabled = !canSend || cap < 1;
  }
  entry.input.value = String(value);
  entry.checkbox.checked = canSend && (value > 0 || decoyValue > 0);
  entry.input.disabled = !canSend;
  if (entry.minus) entry.minus.disabled = !canSend || value <= 0;
  if (entry.plus) entry.plus.disabled = !canSend || value >= entry.src.troops;
}

function bindAttackSourceInput(entry) {
  const { row, checkbox, input, minus, plus } = entry;
  const step = (delta) => {
    if (!sourceCanSend(entry.src)) return;
    const current = Math.round(numberOrZero(input.value));
    input.value = String(current + delta);
    syncAttackSourceAmount(entry);
    updateAttackPanelTotal();
  };
  checkbox.addEventListener('change', () => {
    if (garrisonSendsWhole(entry.src)) {
      if (!sourceCanSend(entry.src)) entry.checkbox.checked = false;
      updateAttackPanelTotal();
      return;
    }
    if (!sourceCanSend(entry.src)) {
      syncAttackSourceAmount(entry);
      updateAttackPanelTotal();
      return;
    }
    input.value = checkbox.checked ? String(entry.src.troops) : '0';
    syncAttackSourceAmount(entry);
    updateAttackPanelTotal();
  });
  if (minus) minus.addEventListener('click', () => step(-1));
  if (plus) plus.addEventListener('click', () => step(1));
  if (entry.input) {
    entry.input.addEventListener('input', () => {
      syncAttackSourceAmount(entry);
      updateAttackPanelTotal();
    });
  }
  if (entry.decoyInput) {
    entry.decoyInput.addEventListener('input', () => {
      syncAttackSourceAmount(entry);
      updateAttackPanelTotal();
    });
    entry.decoyInput.addEventListener('keydown', (event) => {
      event.stopPropagation();
      if (event.key === 'Enter') {
        event.preventDefault();
        submitAttackPanel();
      }
    });
    entry.decoyInput.addEventListener('wheel', (event) => event.preventDefault(), { passive: false });
  }
  input.addEventListener('keydown', (event) => {
    event.stopPropagation();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      submitAttackPanel();
    }
  });
  input.addEventListener('wheel', (event) => event.preventDefault(), { passive: false });
  row.addEventListener('click', (event) => {
    if (event.target instanceof Element && event.target.closest('button, input')) return;
    attackPanelState.pickedKey = attackSourceKey(entry.src);
    for (const item of attackPanelState.rows) {
      item.row.classList.toggle('is-picked', item === entry);
    }
    window.dispatchEvent(new CustomEvent('rts:highlight-source', {
      detail: entry.src.type === 'garrison'
        ? { marchId: entry.src.marchId }
        : { cityId: entry.src.cityId },
    }));
  });
}

/** 来源没变时只改可用兵数和说明，不拆掉正在输入的数字框。 */
function updateAttackSourceRows(sources) {
  const editing = document.activeElement;
  let rebuilt = false;
  for (let i = 0; i < sources.length; i += 1) {
    const src = sources[i];
    const entry = attackPanelState.rows[i];
    const canSend = sourceCanSend(src);
    const typing = editing === entry.input;
    const typingDecoy = editing === entry.decoyInput;
    entry.src = src;
    syncDecoyToggle(entry);
    if (paintAttackSourceText(entry.row, src)) rebuilt = true;
    entry.input.max = String(Math.max(0, src.troops));
    if (entry.decoyInput) entry.decoyInput.max = String(Math.max(0, Math.round(Number(src.decoyPool) || 0)));
    if (!typing) {
      entry.input.value = attackSourceAmount(src, { value: entry.input.value });
    }
    if (!typing && !typingDecoy) syncAttackSourceAmount(entry);
    else if (!canSend) syncAttackSourceAmount(entry);
  }
  updateAttackPanelTotal();
  if (rebuilt) requestAnimationFrame(fitStationValues);
}

const ATTACK_SOURCE_PAGE = 5;

function attackSourcePageCount() {
  return Math.max(1, Math.ceil(attackPanelState.rows.length / ATTACK_SOURCE_PAGE));
}

function syncAttackSourcePager() {
  const pager = refs.apSourcePager;
  if (!pager) return;
  const pages = attackSourcePageCount();
  pager.classList.remove('hidden');
  if (attackPanelState.page > pages - 1) attackPanelState.page = pages - 1;
  if (attackPanelState.page < 0) attackPanelState.page = 0;
  const label = pager.querySelector('[data-ap-page="label"]');
  const prev = pager.querySelector('[data-ap-page="prev"]');
  const next = pager.querySelector('[data-ap-page="next"]');
  if (label) label.textContent = `${attackPanelState.page + 1} / ${pages}`;
  if (prev) prev.disabled = attackPanelState.page <= 0;
  if (next) next.disabled = attackPanelState.page >= pages - 1;
}

/** 列表里只放当前页的 5 条。其它页的输入框仍留在内存里，翻页时再挂回来。 */
function showAttackSourcePage() {
  if (!refs.apSources) return;
  const pages = attackSourcePageCount();
  if (attackPanelState.page > pages - 1) attackPanelState.page = pages - 1;
  if (attackPanelState.page < 0) attackPanelState.page = 0;
  const start = attackPanelState.page * ATTACK_SOURCE_PAGE;
  refs.apSources.textContent = '';
  for (const entry of attackPanelState.rows.slice(start, start + ATTACK_SOURCE_PAGE)) {
    refs.apSources.append(entry.row);
  }
  syncAttackSourcePager();
  requestAnimationFrame(fitStationValues);
}

function revealAttackSource(entry) {
  const index = attackPanelState.rows.indexOf(entry);
  if (index < 0) return;
  attackPanelState.page = Math.floor(index / ATTACK_SOURCE_PAGE);
  showAttackSourcePage();
}

/** 出兵来源行：勾选 + 名称 + 可用/格数/秒数 + 数量输入 */
function applyOwnSourceFocus(sources) {
  const id = attackPanelState.focusMarchId;
  if (!id) return false;
  attackPanelState.focusMarchId = '';
  const key = `garrison:${id}`;
  const index = sources.findIndex((src) => attackSourceKey(src) === key);
  if (index < 0) return false;
  attackPanelState.pickedKey = key;
  attackPanelState.page = Math.floor(index / ATTACK_SOURCE_PAGE);
  return true;
}

function scrollPickedSource() {
  const list = refs.apSources;
  const row = list && list.querySelector('.ap-source-row.is-picked');
  if (!row || !list) return;
  const top = row.offsetTop;
  const bottom = top + row.offsetHeight;
  if (top < list.scrollTop) list.scrollTop = top;
  else if (bottom > list.scrollTop + list.clientHeight) list.scrollTop = bottom - list.clientHeight;
}

function renderAttackSources(reset) {
  if (!refs.apSources) return;
  const keep = new Map();
  const editing = document.activeElement;
  let focusKey = '';
  let focusStart = null;
  let focusEnd = null;
  let focusDecoy = false;
  if (reset) {
    attackPanelState.pickedKey = '';
    attackPanelState.page = 0;
  }
  if (!reset) {
    for (const row of attackPanelState.rows) {
      keep.set(attackSourceKey(row.src), {
        checked: row.checkbox.checked,
        value: row.input.value,
        decoyCount: row.decoyInput ? row.decoyInput.value : '',
      });
      if (editing === row.input || editing === row.decoyInput) {
        focusKey = attackSourceKey(row.src);
        focusStart = editing.selectionStart;
        focusEnd = editing.selectionEnd;
        focusDecoy = editing === row.decoyInput;
      }
    }
  }

  const sources = collectOwnedMarchSources();
  const focused = applyOwnSourceFocus(sources);
  const sameSources = !reset
    && attackPanelState.rows.length === sources.length
    && sources.every((src, index) => {
      const entry = attackPanelState.rows[index];
      return attackSourceKey(entry.src) === attackSourceKey(src) && !!entry.decoyInput === !!src.showDecoy;
    });
  if (sameSources) {
    updateAttackSourceRows(sources);
    if (focused) {
      for (const entry of attackPanelState.rows) {
        entry.row.classList.toggle('is-picked', attackSourceKey(entry.src) === attackPanelState.pickedKey);
      }
      showAttackSourcePage();
      scrollPickedSource();
    }
    return;
  }
  if (!sources.length) {
    attackPanelState.rows = [];
    attackPanelState.page = 0;
    refs.apSources.textContent = '';
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '暂无兵力来源';
    refs.apSources.append(li);
    syncAttackSourcePager();
    updateAttackPanelTotal();
    return;
  }

  attackPanelState.rows = [];
  let focusInput = null;
  let focusIndex = -1;
  for (const src of sources) {
    const row = document.createElement('li');
    row.className = 'ap-source-row';
    if (src.type === 'city' && src.unitType === 'infantry') row.dataset.tutorialTroop = 'infantry';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ap-source-check';
    const titleRow = document.createElement('div');
    titleRow.className = 'ap-source-title';
    const name = document.createElement('span');
    name.className = 'ap-source-name';
    name.textContent = src.name || '';
    let decoyInput = null;
    if (src.showDecoy) {
      decoyInput = document.createElement('input');
      decoyInput.type = 'number';
      decoyInput.className = 'ap-decoy-amount';
      decoyInput.inputMode = 'numeric';
      decoyInput.min = '0';
      decoyInput.max = String(Math.max(0, src.decoyPool));
      decoyInput.step = '1';
      decoyInput.title = '派出的疑军数量';
      decoyInput.setAttribute('aria-label', '疑军数量');
      decoyInput.value = '0';
    }
    const why = document.createElement('span');
    why.className = 'pp-help ap-source-why hidden';
    const whyBtn = document.createElement('button');
    whyBtn.type = 'button';
    whyBtn.className = 'pp-help-btn';
    whyBtn.textContent = '!';
    whyBtn.setAttribute('aria-label', '不可用原因');
    const whyTip = document.createElement('span');
    whyTip.className = 'pp-help-tip ap-source-why-tip';
    whyTip.setAttribute('role', 'tooltip');
    why.append(whyBtn, whyTip);
    why.addEventListener('click', (event) => event.stopPropagation());
    why.addEventListener('mouseenter', () => {
      if (!acceptHoverTip(why)) return;
      const rect = whyBtn.getBoundingClientRect();
      whyTip.style.position = 'fixed';
      whyTip.style.left = `${toLayoutX(Math.max(8, rect.left))}px`;
      whyTip.style.top = `${toLayoutY(rect.bottom + 6)}px`;
      whyTip.style.right = 'auto';
      whyTip.style.zIndex = '40';
    });
    const side = document.createElement('div');
    side.className = 'ap-source-side';
    titleRow.append(name, why, side);

    const stepper = document.createElement('div');
    stepper.className = 'ap-stepper';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'ap-step';
    minus.textContent = '-';
    minus.setAttribute('aria-label', '减少出兵');
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.className = 'ap-source-amount';
    amount.inputMode = 'numeric';
    amount.min = '0';
    amount.max = String(Math.max(0, src.troops));
    amount.step = '1';
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'ap-step';
    plus.textContent = '+';
    plus.setAttribute('aria-label', '增加出兵');
    stepper.append(minus, amount, plus);

    const key = attackSourceKey(src);
    const saved = keep.get(key);
    amount.value = attackSourceAmount(src, saved);
    if (decoyInput) {
      const cap = Math.max(0, Math.round(Number(src.decoyPool) || 0));
      const savedCount = saved && saved.decoyCount;
      const picked = savedCount == null || savedCount === '' ? 0 : Math.round(numberOrZero(savedCount));
      decoyInput.value = String(Math.max(0, Math.min(cap, picked)));
    }

    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    const station = document.createElement('span');
    station.className = 'ap-source-station';
    const stock = document.createElement('span');
    stock.className = 'ap-source-stock';
    const extra = document.createElement('span');
    extra.className = 'ap-source-extra';
    meta.append(station, stock, extra);

    side.append(stepper, checkbox);
    if (decoyInput) side.insertBefore(decoyInput, stepper);
    const copy = document.createElement('div');
    copy.className = 'ap-source-copy';
    copy.append(titleRow, meta);
    row.append(copy);
    if (key === attackPanelState.pickedKey) row.classList.add('is-picked');
    const entry = { src, checkbox, input: amount, decoyInput, minus, plus, stepper, side, row };
    attackPanelState.rows.push(entry);
    syncDecoyToggle(entry, saved && saved.decoy === true);
    paintAttackSourceText(row, src);
    syncAttackSourceAmount(entry);
    bindAttackSourceInput(entry);
    if (key === focusKey) {
      focusInput = focusDecoy && decoyInput ? decoyInput : amount;
      focusIndex = attackPanelState.rows.length - 1;
    }
  }

  if (focusIndex >= 0) attackPanelState.page = Math.floor(focusIndex / ATTACK_SOURCE_PAGE);
  showAttackSourcePage();
  if (focused) scrollPickedSource();

  if (focusInput) {
    focusInput.focus();
    if (focusStart != null && focusEnd != null) {
      try { focusInput.setSelectionRange(focusStart, focusEnd); } catch { /* 某些数字框不支持选区 */ }
    }
  }
  updateAttackPanelTotal();
}

function renderAttackPanel(resetSources = false) {
  if (!attackPanelState.open) return;
  if (dropShieldedAttackTarget(false)) resetSources = true;
  renderAttackTargetBox();
  renderAttackSources(resetSources);
  syncAttackTabUI();
  if (attackPanelState.tab !== 'own') renderAttackGroup(attackPanelState.tab);
  setAttackPanelError('');
}

function attackTargetCityId(target) {
  if (!target || target.mode !== 'attack' || !target.city) return '';
  return String(target.city.id);
}

/** 选定攻打目标：mode='attack' 打城池核心，mode='move' 行军到领地空格 */
function setAttackTarget(hit, city, owner, mode) {
  const next = { hit: { x: hit.x, y: hit.y }, city, owner, mode };
  const prevId = attackTargetCityId(attackPanelState.target);
  const nextId = attackTargetCityId(next);
  if (prevId !== nextId) net.send({ t: 'conscript-target-change', cityId: nextId });
  attackPanelState.target = next;
  setAttackPickFlash(hit);
  if (refs.canvas && attackTargetPicking()) refs.canvas.style.cursor = 'crosshair';
  if (!attackState.active) {
    setAttackMode(true);
  } else if (!attackPanelState.open) {
    setAttackPanelVisible(true);
    renderAttackPanel(true);
  } else {
    renderAttackPanel(false);
  }
}

function submitAttackPanel() {
  if (attackPanelState.conscriptClaim) {
    submitConscriptClaim();
    return;
  }
  const blocked = selectedAttackBlock(attackPanelState.target);
  if (blocked) {
    renderAttackTargetBox();
    updateAttackConfirmButton();
    return;
  }
  const t = attackPanelState.target;
  if (!t) return;
  if (t.mode === 'chase') {
    submitChaseFromAttack(t.march);
    return;
  }
  const picked = chosenAttackSources();
  if (picked.error) {
    setAttackPanelError(picked.error);
    revealAttackSource(picked.row);
    picked.row.input.focus();
    picked.row.input.select();
    return;
  }
  const chosen = picked.chosen;
  const total = picked.total;
  if (total <= 0) {
    setAttackPanelError('出征总兵数为 0，不能出征。');
    return;
  }
  if (t.mode === 'move') {
    net.send({ t: 'march-to', x: t.hit.x, y: t.hit.y, troops: total, sources: chosen });
    clearAttackPickFlash();
  } else if (t.mode === 'plunder') {
    net.send({
      t: 'estate-plunder',
      x: t.hit.x,
      y: t.hit.y,
      kind: t.estate && t.estate.kind,
      troops: total,
      sources: chosen,
    });
    clearAttackPickFlash();
  } else {
    net.send({ t: 'attack', x: t.hit.x, y: t.hit.y, cityId: t.city.id, troops: total, sources: chosen });
    commitAttackCellFlash(t.hit, t.city.id);
  }
}

/** 附庸 / 内阁标签页的出征：只发出这一页已经领命或就绪的征召，不带己方兵力 */
function submitGroupMarch(kind) {
  const blocked = selectedAttackBlock(attackPanelState.target);
  if (blocked) {
    renderAttackTargetBox();
    updateAttackConfirmButton();
    return;
  }
  const t = attackPanelState.target;
  const noun = kind === 'cabinet' ? '内阁' : '附庸';
  if (!t || t.mode !== 'attack') {
    setAttackPanelError(`${noun}出征只能用于攻打城池核心。驻军、驰援和助战请用己方标签页。`);
    return;
  }
  if (!pledgedConscriptForTarget(t.city && t.city.id, kind)) {
    setAttackPanelError(`没有已就绪的${noun}征召部队。`);
    return;
  }
  net.send({
    t: 'attack',
    x: t.hit.x,
    y: t.hit.y,
    cityId: t.city.id,
    troops: 0,
    sources: [],
    conscriptOnly: true,
    conscriptGroup: kind,
  });
  commitAttackCellFlash(t.hit, t.city.id);
}

function initAttackPanel() {
  if (!refs.attackPanel || refs.attackPanel.dataset.bound === '1') return;
  refs.attackPanel.dataset.bound = '1';
  if (refs.apActionBtn) refs.apActionBtn.addEventListener('click', onAttackActionClick);
  if (refs.attackPanel.dataset.focusCityBound !== '1') {
    refs.attackPanel.dataset.focusCityBound = '1';
    window.addEventListener('rts:focus-city', (event) => {
      focusAttackPanelFromMap(event.detail);
    });
  }
  if (!attackPanelState.conscriptClock) {
    attackPanelState.conscriptClock = setInterval(() => {
      if (!attackPanelState.open) return;
      refreshAttackRouteColors();
      updateAttackConfirmButton();
      if (attackPanelState.tab === 'vassal' || attackPanelState.tab === 'cabinet') {
        renderAttackGroup(attackPanelState.tab);
      }
    }, 250);
  }
  const showAttackTab = (tab) => {
    resetPlayerTroopViews();
    setAttackPanelTab(tab);
  };
  if (refs.apTabOwn) refs.apTabOwn.addEventListener('click', () => showAttackTab('own'));
  if (refs.apTabVassal) refs.apTabVassal.addEventListener('click', () => showAttackTab('vassal'));
  if (refs.apTabCabinet) refs.apTabCabinet.addEventListener('click', () => showAttackTab('cabinet'));
  if (refs.apTabOther) refs.apTabOther.addEventListener('click', () => showAttackTab('other'));
  if (refs.apSourcePager) {
    refs.apSourcePager.addEventListener('click', (event) => {
      const btn = event.target instanceof Element ? event.target.closest('button[data-ap-page]') : null;
      if (!btn || btn.disabled || !refs.apSourcePager.contains(btn)) return;
      if (btn.dataset.apPage === 'prev') attackPanelState.page -= 1;
      if (btn.dataset.apPage === 'next') attackPanelState.page += 1;
      showAttackSourcePage();
    });
  }
  for (const kind of ['vassal', 'cabinet', 'other']) {
    const back = document.getElementById(kind === 'cabinet' ? 'apCabinetBack' : kind === 'other' ? 'apOtherBack' : 'apVassalBack');
    if (back) back.addEventListener('click', () => closePlayerTroops(kind));
    const pager = kind === 'cabinet' ? refs.apCabinetPager : kind === 'other' ? refs.apOtherPager : refs.apVassalPager;
    if (!pager) continue;
    pager.addEventListener('click', (event) => {
      const btn = event.target instanceof Element ? event.target.closest('button[data-ap-page]') : null;
      if (!btn || btn.disabled || !pager.contains(btn)) return;
      const current = attackPanelState.groupPage[kind] || 0;
      if (btn.dataset.apPage === 'prev') attackPanelState.groupPage[kind] = current - 1;
      if (btn.dataset.apPage === 'next') attackPanelState.groupPage[kind] = current + 1;
      renderAttackGroup(kind);
    });
  }
  for (const list of [refs.apVassalList, refs.apCabinetList]) {
    if (!list) continue;
    list.addEventListener('click', (event) => {
      if (event.target instanceof Element && event.target.closest('[data-relief-btn], [data-aid-btn], [data-aid-cancel], .ap-member-view')) return;
      if (event.target instanceof Element && event.target.closest('[data-view-only]')) return;
      const cancel = event.target instanceof Element
        ? event.target.closest('.ap-vassal-cancel')
        : null;
      if (cancel && list.contains(cancel) && !cancel.disabled) {
        net.send({ t: 'vassal-order-cancel', vassalId: cancel.dataset.conscriptCancel });
        return;
      }
      const btn = event.target instanceof Element
        ? event.target.closest('[data-vassal-id]')
        : null;
      if (!btn || btn.disabled || !list.contains(btn)) return;
      callVassal(btn.dataset.vassalId);
    });
  }
  renderAttackPanel(true);
}

/**
 * view.js 点击画布时调用；返回 true 表示本模块吃掉了这次点击。
 * 空格子（城池领地或地图空地）行军驻扎；敌方和无主城池的核心可以攻打。
 * 选中后目标写进右侧攻打面板，出兵数量与来源都在面板里设置。
 */
export function beginEstatePlunder(row) {
  if (!row) return;
  const label = row.kind === 'market' ? '市场' : '农庄';
  const map = getGameMap();
  const city = cityAtCell(map, row.x, row.y);
  const owner = ownerOfCity(row.cityId);
  if ((Number(row.defenseLeft) || 0) <= 0) {
    showNotice(`这座${label}已经损毁`);
    return;
  }
  if (owner && factionPlayerIds().has(owner.id)) {
    showNotice(`不能劫掠己方${label}`);
    return;
  }
  if (!ownCities().length) {
    showNotice('你还没有城池，无法出征');
    return;
  }
  setAttackMode(true);
  setAttackPanelTab('own');
  setAttackTarget({ x: row.x, y: row.y }, city, owner, 'plunder');
  if (attackPanelState.target) attackPanelState.target.estate = row;
}

/** 地图点中城池后，已打开的攻打面板把这座城写成当前目标。 */
function focusAttackPanelFromMap(detail) {
  if (!detail || detail.attackHandled) return;
  if (!attackPanelState.open || !attackState.active) return;
  const x = Number(detail.x);
  const y = Number(detail.y);
  if (!Number.isInteger(x) || !Number.isInteger(y)) return;
  handleAttackClick({ x, y });
}

export function handleAttackClick(hit) {
  if (!attackState.active) return false;
  if (!hit) {
    showNotice('请点击地图内的格子');
    return true;
  }
  const map = getGameMap();
  const city = cityAtCell(map, hit.x, hit.y);
  const origins = ownCities();
  if (!origins.length) {
    showNotice('你还没有城池，无法出征');
    return true;
  }
  if (!city) {
    showNotice('非城池格子不能驻军');
    return true;
  }
  const owner = ownerOfCity(city.id);
  const isCore = Number.isInteger(city.x) && Number.isInteger(city.y) && city.x === hit.x && city.y === hit.y;
  if (!isCore) {
    setAttackTarget(hit, city, owner, 'move');
    return true;
  }
  const factionIds = factionPlayerIds();
  const block = attackCoreBlockReason(city, owner);
  if (block) {
    setAttackTarget(cityCoreOf(city) || hit, city, owner, 'attack');
    return true;
  }
  if (owner && factionIds.has(owner.id)) {
    setAttackTarget(cityCoreOf(city) || hit, city, owner, 'relief');
    return true;
  }
  if (ownFactionAttacking(city)) {
    setAttackTarget(cityCoreOf(city) || hit, city, owner, 'assist');
    return true;
  }
  setAttackTarget(cityCoreOf(city) || hit, city, owner, 'attack');
  return true;
}

/** 追击可从自己的主城、副城，或自己的驻军出兵。交战中的城池和不能出动的驻军不列出。 */
function chaseSourceOptions() {
  const cities = ownCities();
  const main = cities.find((city) => city && city.isMain === true) || cities[0] || null;
  const occupied = new Set(
    (marchView.battles || [])
      .filter((battle) => battle && !battle.field && battle.cityId)
      .map((battle) => String(battle.cityId)),
  );
  const cityOptions = cities
    .filter((city) => city && city.id && !occupied.has(String(city.id)) && cityCoreOf(city))
    .flatMap((city) => {
      const isMain = city.isMain === true || !!(main && main.id === city.id);
      const counts = cityKindCounts(city);
      const reserved = conscriptReservedOf(city.id);
      return ['infantry', 'archer', 'cavalry'].flatMap((unitType) => {
        const raw = Math.max(0, Math.floor(numberOrZero(counts[unitType])));
        const troops = unitType === 'infantry' ? Math.max(0, raw - reserved) : raw;
        const decoyHome = isMain && unitType === 'infantry' && myDecoys.count > 0;
        if (troops <= 0 && !decoyHome) return [];
        return [{
          kind: 'city',
          key: `city:${city.id}:${unitType}`,
          id: String(city.id),
          unitType,
          name: city.name || '城池',
          label: `${isMain ? '主城' : '副城'} · ${city.name || '城池'} · ${marchKindLabel(unitType)}`,
          troops,
          isMain: decoyHome || (isMain && unitType === 'infantry'),
        }];
      });
    })
    .sort((a, b) => Number(b.label.startsWith('主城')) - Number(a.label.startsWith('主城')) || a.label.localeCompare(b.label, 'zh'));
  const garrisonOptions = [];
  for (const march of marchView.marches || []) {
    if (!march || !isOwnMarch(march) || march.status !== 'garrison' || march.battleId || march.seizeHold) continue;
    const cell = march.target || march.from;
    if (!cell || isCityCoreCellClient(cell)) continue;
    const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
    if (troops <= 0) continue;
    garrisonOptions.push({
      kind: 'garrison',
      key: `garrison:${march.id}`,
      id: String(march.id),
      unitType: march.unitType || 'infantry',
      name: `驻军 (${Number(cell.x) + 1}, ${Number(cell.y) + 1})`,
      label: `驻军 (${Number(cell.x) + 1}, ${Number(cell.y) + 1}) · ${marchKindLabel(march.unitType)}`,
      troops,
    });
  }
  return cityOptions.concat(garrisonOptions);
}

const chasePanelState = {
  open: false,
  target: null,
  rows: [],
};

function chaseTargetWhere(march) {
  const stand = (march && (march.target || march.from)) || {};
  if (!march) return '';
  if (march.status === 'garrison') return `驻军于 (${Number(stand.x) + 1}, ${Number(stand.y) + 1})`;
  if (march.status === 'returning') return `返程中 · 返回 ${march.homeCityName || '对方城池'}`;
  return `前往 ${march.targetCityName || '未知城池'}`;
}

function alreadyChasing(targetId) {
  return (marchView.marches || []).some(
    (march) => isOwnMarch(march) && march.chaseTargetId && String(march.chaseTargetId) === String(targetId),
  );
}

function setChaseError(text) {
  if (!refs.cpError) return;
  refs.cpError.textContent = text || '';
  refs.cpError.classList.toggle('hidden', !text);
}

function setChasePanelVisible(visible) {
  if (!refs.chasePanel) return;
  chasePanelState.open = visible;
  syncSlit(refs.chasePanel, visible, () => {
    if (visible) return;
    chasePanelState.target = null;
    chasePanelState.rows = [];
  });
  if (!visible) {
    chasePanelState.target = null;
    chasePanelState.rows = [];
  }
}

function renderChaseTarget() {
  const march = chasePanelState.target;
  if (!refs.cpTargetName || !refs.cpTargetMeta) return;
  if (!march) {
    refs.cpTargetName.textContent = '未选择目标';
    refs.cpTargetMeta.textContent = '点击地图上非己方势力的部队';
    if (refs.cpTargetBox) refs.cpTargetBox.classList.add('is-empty');
    return;
  }
  const live = (marchView.marches || []).find((row) => row && row.id === march.id) || march;
  chasePanelState.target = live;
  refs.cpTargetName.textContent = `${live.playerName || '其他玩家'} 的部队`;
  refs.cpTargetMeta.textContent = `${chaseTargetWhere(live)} · ${Math.max(0, Math.floor(numberOrZero(live.troops)))} 兵`;
  if (refs.cpTargetBox) refs.cpTargetBox.classList.remove('is-empty');
}

function updateChaseConfirm() {
  if (!refs.cpConfirmBtn) return;
  const chosen = chasePanelState.rows.some((row) => row.checkbox.checked);
  const blocked = chasePanelState.target && alreadyChasing(chasePanelState.target.id);
  refs.cpConfirmBtn.disabled = !chasePanelState.target || !chosen || blocked;
  refs.cpConfirmBtn.textContent = blocked ? '已在追击' : '追击';
}

function updateChaseTotal() {
  let chosen = 0;
  let total = 0;
  for (const row of chasePanelState.rows) {
    const troops = row.src.kind === 'garrison'
      ? row.src.troops
      : Math.round(numberOrZero(row.input && row.input.value));
    total += Math.max(0, row.src.troops);
    if (row.checkbox.checked) {
      chosen += Math.max(0, troops);
      if (row.decoy && row.decoy.checked) chosen += myDecoys.count;
    }
  }
  if (refs.cpSourceTotal) refs.cpSourceTotal.textContent = `${chosen} / ${total}`;
  updateChaseConfirm();
}

function renderChaseSources(reset) {
  if (!refs.cpSources) return;
  const keep = new Map();
  const editing = document.activeElement;
  let focusKey = '';
  if (!reset) {
    for (const row of chasePanelState.rows) {
      keep.set(row.src.key, {
        checked: row.checkbox.checked,
        value: row.input ? row.input.value : '',
        decoy: !!(row.decoy && row.decoy.checked),
      });
      if (row.input && editing === row.input) focusKey = row.src.key;
    }
  }
  const sources = chasePanelState.target ? chaseSourceOptions() : [];
  const same = !reset
    && chasePanelState.rows.length === sources.length
    && sources.every((src, index) => {
      const entry = chasePanelState.rows[index];
      const wantsDecoy = src.kind === 'city' && src.isMain && myDecoys.count > 0;
      return entry.src.key === src.key && !!entry.decoy === wantsDecoy;
    });
  if (same) {
    sources.forEach((src, index) => {
      const entry = chasePanelState.rows[index];
      entry.src = src;
      const meta = entry.row.querySelector('.ap-source-meta');
      if (meta) {
        meta.textContent = src.kind === 'garrison'
          ? `驻军整支出动，共 ${src.troops} 兵`
          : `可出 ${src.troops} 兵`;
      }
      const fixed = entry.row.querySelector('.ap-source-fixed');
      if (fixed) fixed.textContent = `全部 ${src.troops} 兵`;
      entry.checkbox.disabled = src.troops < 1 && !(src.isMain && myDecoys.count > 0);
      if (src.troops < 1 && !(src.isMain && myDecoys.count > 0)) entry.checkbox.checked = false;
      const decoyText = entry.decoyLabel && entry.decoyLabel.querySelector('span');
      if (decoyText) decoyText.textContent = `一并加入疑兵 ${myDecoys.count}`;
      if (entry.input && document.activeElement !== entry.input) {
        entry.input.max = String(Math.max(1, src.troops));
        if (Math.round(numberOrZero(entry.input.value)) > src.troops) entry.input.value = String(src.troops);
      }
    });
    updateChaseTotal();
    return;
  }
  chasePanelState.rows = [];
  refs.cpSources.textContent = '';
  if (!chasePanelState.target) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '先选择追击目标';
    refs.cpSources.append(li);
    updateChaseTotal();
    return;
  }
  if (!sources.length) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '没有可出兵的城池或驻军';
    refs.cpSources.append(li);
    updateChaseTotal();
    return;
  }
  let focusInput = null;
  for (const src of sources) {
    const row = document.createElement('li');
    row.className = 'ap-source-row';
    const line = document.createElement('div');
    line.className = 'ap-source-line';
    const label = document.createElement('label');
    label.className = 'ap-source-main';
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.className = 'ap-source-check';
    const name = document.createElement('span');
    name.className = 'ap-source-name';
    name.textContent = src.label;
    label.append(checkbox, name);
    const saved = keep.get(src.key);
    const canPick = src.troops > 0 || (src.isMain && myDecoys.count > 0);
    const checked = canPick && (saved ? saved.checked === true : src.kind === 'city' && src.troops > 0);
    checkbox.checked = checked;
    checkbox.disabled = !canPick;
    let input = null;
    if (src.kind === 'city') {
      input = document.createElement('input');
      input.type = 'number';
      input.className = 'ap-source-amount';
      input.inputMode = 'numeric';
      input.min = src.isMain && myDecoys.count > 0 ? '0' : '1';
      input.max = String(Math.max(src.isMain && myDecoys.count > 0 ? 0 : 1, src.troops));
      input.step = '1';
      input.value = saved && saved.value !== '' ? saved.value : String(src.troops);
      input.disabled = !checked;
      line.append(label, input);
    } else {
      const fixed = document.createElement('span');
      fixed.className = 'ap-source-fixed';
      fixed.textContent = `全部 ${src.troops} 兵`;
      line.append(label, fixed);
    }
    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    meta.textContent = src.kind === 'garrison'
      ? `驻军整支出动，共 ${src.troops} 兵`
      : `可出 ${src.troops} 兵`;
    row.classList.toggle('off', !checked);
    let decoy = null;
    if (src.kind === 'city' && src.isMain && myDecoys.count > 0) {
      const made = makeDecoyToggle(saved && saved.decoy === true);
      decoy = made.box;
      row.classList.add('has-decoy');
      row.append(line, meta, made.label);
      made.box.addEventListener('change', updateChaseTotal);
    } else {
      row.append(line, meta);
    }
    checkbox.addEventListener('change', () => {
      if (input) input.disabled = !checkbox.checked;
      row.classList.toggle('off', !checkbox.checked);
      updateChaseTotal();
    });
    if (input) {
      input.addEventListener('input', updateChaseTotal);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') submitChasePanel();
      });
    }
    refs.cpSources.append(row);
    chasePanelState.rows.push({ src, checkbox, input, decoy, decoyLabel: decoy && decoy.parentElement, row });
    if (src.key === focusKey) focusInput = input;
  }
  if (focusInput) focusInput.focus();
  updateChaseTotal();
}

function renderChasePanel(resetSources) {
  if (!chasePanelState.open) return;
  renderChaseTarget();
  renderChaseSources(resetSources);
  if (chasePanelState.target && alreadyChasing(chasePanelState.target.id)) {
    setChaseError('你已经派出部队追击这支部队了');
  } else {
    setChaseError('');
  }
}

function submitChasePanel() {
  const target = chasePanelState.target;
  if (!target) return;
  if (alreadyChasing(target.id)) {
    setChaseError('你已经派出部队追击这支部队了');
    updateChaseConfirm();
    return;
  }
  const sources = [];
  for (const row of chasePanelState.rows) {
    if (!row.checkbox.checked) continue;
    if (row.src.kind === 'garrison') {
      if (row.src.troops < 1) {
        setChaseError(`${row.src.label}没有可出的兵。`);
        return;
      }
      sources.push({ type: 'garrison', marchId: row.src.id });
      continue;
    }
    const value = Math.round(numberOrZero(row.input && row.input.value));
    const withDecoys = !!(row.decoy && row.decoy.checked);
    if (!Number.isFinite(value) || value < 0 || value > row.src.troops || (value < 1 && !withDecoys)) {
      setChaseError(`「${row.src.name}」出兵数量需在 ${withDecoys ? 0 : 1} 到 ${row.src.troops} 之间。`);
      if (row.input) {
        row.input.focus();
        row.input.select();
      }
      return;
    }
    sources.push({ type: 'city', cityId: row.src.id, unitType: row.src.unitType || 'infantry', troops: value, decoys: withDecoys });
  }
  if (!sources.length) {
    setChaseError('请至少勾选一个出兵来源。');
    return;
  }
  setChaseError('');
  net.send({ t: 'chase', targetId: target.id, sources });
  const cityCount = sources.filter((item) => item.type === 'city').length;
  const garrisonCount = sources.length - cityCount;
  const parts = [];
  if (cityCount) parts.push(`${cityCount} 座城`);
  if (garrisonCount) parts.push(`${garrisonCount} 支驻军`);
  showNotice(`已派出${parts.join('、')}追击 ${target.playerName || '对方'} 的部队`);
}

function submitChaseFromAttack(target) {
  if (!target || !target.id) return;
  if (alreadyChasing(target.id)) {
    setAttackPanelError('你已经派出部队追击这支部队了');
    return;
  }
  const sources = [];
  for (const row of attackPanelState.rows) {
    if (!sourceCanSend(row.src)) continue;
    if (garrisonSendsWhole(row.src)) {
      if (!row.checkbox.checked) continue;
      sources.push({ type: 'garrison', marchId: row.src.marchId });
      continue;
    }
    const value = Math.round(numberOrZero(row.input.value));
    if (row.src.type === 'garrison') {
      if (!Number.isFinite(value) || value < 1 || value > row.src.troops) {
        setAttackPanelError(`「${row.src.name}」出兵数量需在 1 到 ${row.src.troops} 之间。`);
        revealAttackSource(row);
        if (row.input) {
          row.input.focus();
          row.input.select();
        }
        return;
      }
      sources.push({ type: 'garrison', marchId: row.src.marchId, troops: value, unitType: row.src.unitType || 'infantry' });
      continue;
    }
    const withDecoys = !!(row.decoy && row.decoy.checked);
    if ((!Number.isFinite(value) || value < 1) && !withDecoys) continue;
    if (!Number.isFinite(value) || value < 0 || value > row.src.troops) {
      setAttackPanelError(`「${row.src.name}」出兵数量需在 0 到 ${row.src.troops} 之间。`);
      revealAttackSource(row);
      if (row.input) {
        row.input.focus();
        row.input.select();
      }
      return;
    }
    sources.push({
      type: 'city',
      cityId: row.src.cityId,
      unitType: row.src.unitType || 'infantry',
      troops: Math.max(0, value),
      decoys: withDecoys,
    });
  }
  if (!sources.length) {
    setAttackPanelError('请至少勾选一个出兵来源。');
    return;
  }
  setAttackPanelError('');
  net.send({ t: 'chase', targetId: target.id, sources });
  const cityCount = sources.filter((item) => item.type === 'city').length;
  const garrisonCount = sources.length - cityCount;
  const parts = [];
  if (cityCount) parts.push(`${cityCount} 座城`);
  if (garrisonCount) parts.push(`${garrisonCount} 支驻军`);
  showNotice(`已派出${parts.join('、')}追击 ${target.playerName || '对方'} 的部队`);
}

/**
 * 追击：打开攻打面板，并把这支非己方部队放进已选目标。
 * 出兵来源沿用攻打面板；确认后发出追击。
 */
export function chaseMarch(targetMarch) {
  if (!inGameView()) return;
  if (!targetMarch || !targetMarch.id) return;
  if (!canChaseMarch(targetMarch)) {
    showNotice(chaseBlockText(targetMarch));
    return;
  }
  const stand = (targetMarch.target || targetMarch.from) || {};
  if (attackTargetCityId(attackPanelState.target)) net.send({ t: 'conscript-target-change', cityId: '' });
  attackPanelState.target = {
    mode: 'chase',
    march: targetMarch,
    hit: {
      x: Number.isFinite(Number(stand.x)) ? Number(stand.x) : 0,
      y: Number.isFinite(Number(stand.y)) ? Number(stand.y) : 0,
    },
    city: null,
    owner: { id: targetMarch.playerId, name: targetMarch.playerName || '对方' },
  };
  clearAttackPickFlash();
  if (chasePanelState.open) setChasePanelVisible(false);
  setAttackMode(true);
  setAttackPanelTab('own');
}

function initChasePanel() {
  if (!refs.chasePanel || refs.chasePanel.dataset.bound === '1') return;
  refs.chasePanel.dataset.bound = '1';
  if (refs.cpConfirmBtn) refs.cpConfirmBtn.addEventListener('click', submitChasePanel);
}

/** 己方城池被攻打时，地图区内侧呼吸。主城是加深的红色，副城是加深的黄色。 */
function ownMainCityId() {
  const main = (myCities.list || []).find((city) => city && city.isMain === true && city.isVassal !== true);
  return main && main.id ? String(main.id) : '';
}

function updateCityAlertGlow(marches, battles) {
  const el = document.getElementById('cityAlertGlow');
  if (!el) return;
  const mainId = ownMainCityId();
  const mine = new Set(
    (myCities.list || [])
      .filter((city) => city && city.isVassal !== true && city.id)
      .map((city) => String(city.id)),
  );
  if (!mine.size) {
    const fallback = roundRoster.players.find((p) => p.id === me.id && p.city)?.city?.id || '';
    if (fallback) mine.add(String(fallback));
  }
  const attackOn = (cityId) => !!cityId && (marches || []).some(
    (m) =>
      m &&
      m.role === 'attack' &&
      m.playerId !== me.id &&
      String(m.targetCityId || '') === cityId &&
      m.status !== 'returning' &&
      m.status !== 'garrison',
  );
  const fightOn = (cityId) => (battles || []).some(
    (b) => b && !b.field && b.defender && b.defender.id === me.id && String(b.cityId || '') === cityId,
  );
  const mainAlert = !!(mainId && (attackOn(mainId) || fightOn(mainId)));
  let otherAlert = false;
  for (const id of mine) {
    if (id === mainId) continue;
    if (attackOn(id) || fightOn(id)) otherAlert = true;
  }
  const shown = !!(inGameView() && (mainAlert || otherAlert));
  el.classList.toggle('active', shown);
  el.classList.toggle('is-deep', !!(shown && mainAlert));
  el.classList.toggle('is-sub', !!(shown && otherAlert && !mainAlert));
}

export function initMarch() {
  const attackBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="attack"]');
  if (attackBtn) attackBtn.addEventListener('click', toggleAttackMode);
  initAttackPanel();
  initChasePanel();
  // 右键取消攻打（捕获阶段处理，先于画布与窗口的右键拦截）
  document.addEventListener('contextmenu', onAttackContextMenu, true);
  // Esc 收回攻打面板
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape') return;
    if (chasePanelState.open) {
      setChasePanelVisible(false);
      showNotice('已关闭追击');
      return;
    }
    if (!attackPanelState.open) return;
    setAttackMode(false);
    showNotice('已取消攻打');
  });

  // 打开其它面板时自动退出攻击模式，避免光标状态和面板状态打架
  onPanelOpen((source) => {
    if (source !== 'attack' && attackState.active) setAttackMode(false);
    if (source !== 'chase' && chasePanelState.open) setChasePanelVisible(false);
  });

  window.addEventListener('rts:shields', () => {
    if (!dropShieldedAttackTarget(true)) return;
    renderAttackPanel(true);
    schedulePaint();
  });

  net.on('march-state', (msg) => {
    if (!msg) return;
    replaceMarchSnapshot(msg.marches);
    marchView.battles = Array.isArray(msg.battles) ? msg.battles : [];
    marchView.bridges = Array.isArray(msg.bridges) ? msg.bridges : [];
    marchView.fortresses = Array.isArray(msg.fortresses) ? msg.fortresses : [];
    marchView.estates = Array.isArray(msg.estates) ? msg.estates : [];
    syncMarchClock(msg.serverNow);
    updateCityAlertGlow(marchView.marches, marchView.battles);
    syncAttackCellFlash();
    if (chasePanelState.open) renderChasePanel(false);
    if (attackPanelState.open) schedulePaint(paintAttackResources);
    notifyTroopTone();
    window.dispatchEvent(new Event('rts:redraw'));
  });

  net.on('march-place', (msg) => {
    if (!msg) return;
    const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
    const byId = new Map(marches.map((row) => [row && row.id, row]));
    for (const row of Array.isArray(msg.places) ? msg.places : []) {
      const march = row && byId.get(row.id);
      if (!march || !Number.isInteger(row.x) || !Number.isInteger(row.y)) continue;
      march.cell = { x: row.x, y: row.y };
      const hopIndex = Math.max(0, Math.round(Number(row.hopIndex) || 0));
      const hopLocal = Math.max(0, Math.min(1, Number(row.hopLocal) || 0));
      const placeAt = Number(row.placeAt) || 0;
      const moving = march.status === 'marching' || march.status === 'returning';
      const predicted = moving
        ? hopFromSchedule(march.stepMs, march.startAt, march.arriveAt, placeAt + (Number(march.timeBias) || 0))
        : null;
      if (predicted && hopsAgree(predicted, { hopIndex, hopLocal })) continue;
      if (moving && Array.isArray(march.stepMs) && march.stepMs.length) {
        march.timeBias = scheduleBias(march.stepMs, march.startAt, march.arriveAt, placeAt, hopIndex, hopLocal);
      }
      march.hopIndex = hopIndex;
      march.hopLocal = hopLocal;
      march.placeAt = placeAt;
    }
    if (Number(msg.serverNow)) syncMarchClock(msg.serverNow);
    window.dispatchEvent(new Event('rts:redraw'));
  });

  net.on('march-troops', (msg) => {
    if (!msg) return;
    const marches = Array.isArray(marchView.marches) ? marchView.marches : [];
    const byId = new Map(marches.map((row) => [row && row.id, row]));
    let routeVisibilityChanged = false;
    for (const row of Array.isArray(msg.marches) ? msg.marches : []) {
      const march = row && byId.get(row.id);
      if (!march) continue;
      const wasVisible = Math.max(0, Number(march.troops) || 0) > 0;
      march.troops = Math.max(0, Math.round(Number(row.troops) || 0));
      if (wasVisible !== march.troops > 0) routeVisibilityChanged = true;
    }
    if (routeVisibilityChanged) marchView.routeVersion += 1;
    const battles = Array.isArray(marchView.battles) ? marchView.battles : [];
    const battleById = new Map(battles.map((row) => [row && row.id, row]));
    for (const row of Array.isArray(msg.battles) ? msg.battles : []) {
      const battle = row && battleById.get(row.id);
      if (!battle) continue;
      battle.attackerTroops = Math.max(0, Math.round(Number(row.attackerTroops) || 0));
      battle.defenderTroops = Math.max(0, Math.round(Number(row.defenderTroops) || 0));
      if (row.defenseLeft !== undefined && row.defenseLeft !== null) {
        battle.defenseLeft = Math.max(0, Math.round(Number(row.defenseLeft) || 0));
      }
      if (row.defenseExtraLeft !== undefined && row.defenseExtraLeft !== null) {
        battle.defenseExtraLeft = Math.max(0, Math.round(Number(row.defenseExtraLeft) || 0));
      }
      if (row.defenseWallLeft !== undefined && row.defenseWallLeft !== null) {
        battle.defenseWallLeft = Math.max(0, Math.round(Number(row.defenseWallLeft) || 0));
      }
      if (Array.isArray(row.attackerPlayers)) battle.attackerPlayers = row.attackerPlayers;
      if (Array.isArray(row.defenderPlayers)) battle.defenderPlayers = row.defenderPlayers;
      if (Array.isArray(row.parties) && Array.isArray(battle.parties)) {
        battle.parties.forEach((party, index) => {
          if (party && row.parties[index] != null) party.troops = Math.max(0, Math.round(Number(row.parties[index]) || 0));
        });
      }
    }
    if (Number(msg.serverNow)) syncMarchClock(msg.serverNow);
    updateCityAlertGlow(marchView.marches, marchView.battles);
    if (attackPanelState.open) schedulePaint(paintAttackResources);
    window.dispatchEvent(new Event('rts:redraw'));
  });

function paintChasePanel() {
  if (!chasePanelState.open) return;
  renderChasePanel(false);
}

function paintAttackResources() {
  if (!attackPanelState.open) return;
  renderAttackTargetBox();
  renderAttackSources(false);
  renderAttackVassals();
}

  // 资源/归属变化时刷新目标信息与出兵来源（不动用户正在填的数量）
  net.on('resources', () => {
    if (!attackPanelState.open) return;
    const t = attackPanelState.target;
    if (t && t.mode === 'attack') {
      const owner = ownerOfCity(t.city.id);
      if (owner && factionPlayerIds().has(owner.id)) {
        attackPanelState.target = null;
        clearAttackPickFlash();
        showNotice('这座城已归入你的势力，攻打目标已清除');
      } else if (owner !== t.owner) {
        t.owner = owner;
      }
    }
    schedulePaint(paintAttackResources);
    if (chasePanelState.open) schedulePaint(paintChasePanel);
  });

  // 宗主侧征调状态：等待回应 / 已领命 / 已抗命 / 已随军出发
  net.on('conscript-phase', (msg) => {
    if (!(msg && msg.active)) {
      clearOwnConscriptFlags();
      setConscriptReserve([]);
    }
    if (attackPanelState.open) renderAttackSources(false);
  });

  net.on('vassal-order-status', (msg) => {
    if (!msg || !msg.vassalId) return;
    if (msg.status === 'dispatched' || msg.status === 'cancelled' || !msg.status) {
      delete attackPanelState.vassalOrderStatus[msg.vassalId];
    } else {
      attackPanelState.vassalOrderStatus[msg.vassalId] = {
        status: msg.status,
        targetCityId: String(msg.targetCityId || ''),
        targetCityName: msg.targetCityName || '',
        decideSeconds: Math.max(1, Math.round(Number(msg.decideSeconds) || 15)),
        decideBy: Number(msg.decideBy) || 0,
        troops: Math.max(0, Math.round(Number(msg.troops) || 0)),
        marchBy: Number(msg.marchBy) || 0,
        cooldownUntil: Number(msg.cooldownUntil) || 0,
        cabinet: msg.cabinet === true,
      };
    }
    if (attackPanelState.open) {
      renderAttackVassals();
      updateAttackConfirmButton();
    }
  });

  net.on('conscript-reserve', (msg) => {
    setConscriptReserve(msg && msg.cities);
  });

  net.on('conscript-setup', (msg) => {
    if (!msg) return;
    openConscriptClaim({ ...msg, claimMode: true });
  });

  net.on('vassal-order-result', (msg) => {
    if (!msg) return;
    if (msg.action === 'cancel') {
      attackPanelState.conscriptClaim = null;
      clearOwnConscriptFlags();
      if (attackPanelState.open) renderAttackSources(false);
      updateAttackConfirmButton();
      return;
    }
    const claim = attackPanelState.conscriptClaim;
    if (!claim) return;
    if (msg.action !== 'claim' && msg.action !== 'ready' && msg.action !== 'obey') return;
    if (msg.orderId && String(msg.orderId) !== claim.orderId) return;
    claim.sending = false;
    if (msg.ok) {
      attackPanelState.conscriptClaim = null;
      setAttackPanelError('');
      if (attackPanelState.open) updateAttackConfirmButton();
      return;
    }
    setAttackPanelError(msg.text || '征召没有完成');
  });

  net.on('game-start', (msg) => {
    clearOwnConscriptFlags();
    setConscriptReserve([]);
    if (msg && Array.isArray(msg.marches)) {
      const isOwnRow = (row) => row.abandoned !== true && (row.isOwn === true
        || String(row.playerId) === String(me.id)
        || String(row.uid) === String(me.uid));
      replaceMarchSnapshot(msg.marches.filter(Boolean).map((row) => ({ ...row, isOwn: isOwnRow(row) })));
      marchView.battles = Array.isArray(msg.battles) ? msg.battles : [];
      marchView.bridges = Array.isArray(msg.bridges) ? msg.bridges : [];
      marchView.fortresses = Array.isArray(msg.fortresses) ? msg.fortresses : marchView.fortresses;
      marchView.estates = Array.isArray(msg.estates) ? msg.estates : marchView.estates;
      syncMarchClock(numberOrZero(msg.serverNow) || Date.now());
      updateCityAlertGlow(marchView.marches, marchView.battles);
    } else {
      marchView.marches = [];
      marchView.battles = [];
      marchView.bridges = [];
      marchView.estates = [];
      marchView.routeSignature = 0;
      marchView.routeVersion += 1;
      resetMarchClock();
      updateCityAlertGlow([], []);
    }
    resetAttackCellFlash();
    setAttackMode(false);
    notifyTroopTone();
  });

  net.on('lobby', () => {
    clearOwnConscriptFlags();
    attackPanelState.conscriptClaim = null;
    if (!inGameView()) {
      resetAttackCellFlash();
      cancelAttackMode();
    }
  });
}
