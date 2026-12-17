import {
  api, state, send, broadcast, inRoom, forEachRoom, currentRoom, currentRoomId,
  rooms, roomDrafts, ruleSets, sessions, sendJson, readJsonBody, roomContext, gate, publishBinding,
} from '../runtime.js';
import { BARRACKS_OF_TYPE, resolveExchange, UNIT_LABELS, unitTypeOf } from '../unitTypes.js';
import { replayNote } from '../replayFormat.js';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { WebSocketServer } from 'ws';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { bridgeHopState, bridgeTouches, mergeBridgeWindows } from '../../client/js/bridgeMarch.js';
import { blocksMarch, cellAttrAt, slowsMarch, SLOW_MARCH_FACTOR } from '../../client/js/cellAttrs.js';
import {
  DATA_DIR,
  DB_FILE,
  loadAccounts as dbLoadAccounts,
  saveAccounts as dbSaveAccounts,
  loadConfig as dbLoadConfig,
  saveConfig as dbSaveConfig,
  loadMaps as dbLoadMaps,
  saveMaps as dbSaveMaps,
  loadBuildings as dbLoadBuildings,
  saveBuildings as dbSaveBuildings,
  loadRechargeOrders,
  createRechargeOrder,
  decideRechargeOrder,
  rechargeOrderStats,
  loadShop,
  saveShop,
  loadRooms as dbLoadRooms,
  saveRooms as dbSaveRooms,
  loadRoomDrafts as dbLoadRoomDrafts,
  saveRoomDrafts as dbSaveRoomDrafts,
  loadRuleSets as dbLoadRuleSets,
  saveRuleSets as dbSaveRuleSets,
  loadRoundSnapshot,
  saveRoundSnapshot,
  clearRoundSnapshot,
  loadNpcs as dbLoadNpcs,
  saveNpcs as dbSaveNpcs,
  storageSummary,
  verifyAdminLogin,
  createAdmin,
  changeAdminPassword,
  deleteAdmin,
  listAdmins,
  adminAllowIp,
  bindAdminAllowIp,
  createAdminSession,
  adminFromSession,
  revokeAdminSession,
} from '../db/index.js';
import { factionRootFrom, hegemonyWinnerFromOwners } from '../hegemony.js';
import { attackFrontTouches, citiesTouch, fieldActionAllowed } from '../attackTarget.js';
import { defaultNpcCatalog, adoptPortraitCatalog, normalizeNpcCatalog, publicNpc, portraitOf, portraitChoices, assignChildPortrait, NPC_DRAW_COUNT, NPC_OWN_MAX, unpackNpcStore, packNpcStore, rollOffspring, clampProgressDays, clampBreedLimit, clampActionCost, emptyActionCost, DEFAULT_BREED_DAYS, DEFAULT_GROWTH_DAYS, DEFAULT_BREED_LIMIT } from '../npc.js';
import { offerAllowsVassal, secondaryCityIds } from '../vassalCapture.js';
import { planSeizeGarrisonByMarch } from '../seizeGarrison.js';
import {
  isCommittedAttackerMarch,
  isDefenderReliefMarch,
  joinsOngoingAttack,
  lateArrivalDisposition,
  shouldRecallOnCityBreak,
  autoReinforceUids,
  canRelieveCity,
  settleBattleTroops,
  battleLossCounts,
  lossIntervalForHeadcount,
  damageRatioMultiplier,
  lossTierHeadcount,
  lossTierSnapshot,
  roundRobinRemain,
  cityTakerIndex,
  multiSideLossCounts,
  sideTroopsAfterRemoval,
  reinforceCityGarrison,
  creditGarrisonArmy,
  returnSpeedMode,
  hopUsesInsideSpeed,
} from '../battleArrival.js';
import {
  COST_KINDS,
  DEFAULT_BUILDINGS,
  DEFAULT_CONFIG,
  DEFAULT_SHOP,
  PRODUCE_KINDS,
  RESOURCE_KINDS,
  SHOP_PAY_KINDS,
  SHOP_PRODUCT_KINDS,
  SHOGUNATE_SKILLS,
  TRADE_KINDS,
  clampInt,
  normalizeBuilding as normalizeBuildingParams,
  normalizeConfig,
  normalizeBattleLossTiers,
  normalizeBattleDamageLevels,
  normalizeSchemeConfig,
  normalizeShop,
  DEFENSE_LEVEL_CAP,
  rebelPriceLevelCost,
  rebelPriceUpgradeCost,
} from '../config-defaults.js';
import { buildingProduction, cityOutputAfterDecay, scaleCountByFactor, withCityDailyFloor } from '../production.js';

function marchOriginCityId(march) {
  if (!march) return '';
  if (march.originCityId) return String(march.originCityId);
  const home = march.home;
  const map = api.roomMap();
  if (!home || !map) return '';
  const index = cityIndexAt(map, home.x, home.y);
  return index >= 0 && map.cities[index] ? String(map.cities[index].id) : '';
}

/** 城名已经带「城」就不再加。派出的部队叫「xxx城第n军」。 */
function cityForceTitle(name) {
  const text = String(name || '').trim() || '城池';
  return text.endsWith('城') ? text : `${text}城`;
}

function cityArmyName(name, n) {
  return `${cityForceTitle(name)}第${n}军`;
}

function armySerialOf(name) {
  const match = /第(\d+)军$/.exec(String(name || ''));
  return match ? Number(match[1]) : 0;
}

function cityLabelOf(cityId, fallbackName) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const city = map && Array.isArray(map.cities)
    ? map.cities.find((item) => item && String(item.id) === String(cityId))
    : null;
  return {
    id: String((city && city.id) || cityId || ''),
    name: (city && city.name) || fallbackName || '',
  };
}

/** 这座城当前还在的已命名部队数 + 1；号码已被占用就继续往后，避免两支同名。 */
function pickCityArmySerial(cityId, exceptId) {
  const id = String(cityId || '');
  const taken = new Set();
  let named = 0;
  for (const march of state.marches.values()) {
    if (!march || march.id === exceptId) continue;
    if ((Number(march.troops) || 0) <= 0) continue;
    if (String(march.originCityId || marchOriginCityId(march) || '') !== id) continue;
    const serial = armySerialOf(march.name);
    if (serial <= 0) continue;
    named += 1;
    taken.add(serial);
  }
  let n = named + 1;
  while (taken.has(n)) n += 1;
  return n;
}

function nameUnnamedArmies() {
  const pending = [];
  for (const march of state.marches.values()) {
    if (!march || String(march.name || '').trim()) continue;
    if ((Number(march.troops) || 0) <= 0) continue;
    pending.push(march);
  }
  pending.sort((a, b) => String(a.id).localeCompare(String(b.id)));
  for (const march of pending) {
    const known = cityLabelOf(march.originCityId || marchOriginCityId(march), march.homeCityName);
    march.name = cityArmyName(known.name, pickCityArmySerial(known.id, march.id));
  }
}

/** 城池派出的新部队命名。已经有名字的不改。先补上同城还没命名的旧部队，新号码接在后面。 */
function stampCityArmyName(march, city) {
  if (!march) return march;
  nameUnnamedArmies();
  if (String(march.name || '').trim()) return march;
  const known = city && (city.id || city.name)
    ? { id: String(city.id || ''), name: city.name || '' }
    : cityLabelOf(march.originCityId || marchOriginCityId(march), march.homeCityName);
  if (!known.id && march.originCityId) known.id = String(march.originCityId);
  march.name = cityArmyName(known.name, pickCityArmySerial(known.id, march.id));
  return march;
}

function portionAmongMarches(marches, march, alive) {
  const weights = marches.map((item) => Math.max(0, Math.round(Number(item.initialTroops) || Number(item.troops) || 0)));
  const total = weights.reduce((sum, n) => sum + n, 0);
  const left = Math.max(0, Math.round(Number(alive) || 0));
  if (total <= 0 || left <= 0) return 0;
  let used = 0;
  for (let i = 0; i < marches.length; i += 1) {
    const share = i === marches.length - 1 ? Math.max(0, left - used) : Math.floor((left * weights[i]) / total);
    if (i < marches.length - 1) used += share;
    if (marches[i] && marches[i].id === march.id) return share;
  }
  return 0;
}

function attackerAliveSplit(battle, attackerTroops) {
  let own = Math.max(0, Math.round(Number(attackerTroops) || 0));
  let support = 0;
  const supportTotal = Math.max(0, Number(battle && battle.attackerSupportTotal) || 0);
  if (supportTotal > 0 && own > 0) {
    const base = api.splitBaseOr(battle.attackerSplitBase, api.splitBaseOr(battle.attackerOwnInitial, 1));
    if (base <= 0) {
      support = own;
      own = 0;
    } else {
      const kept = Math.min(own, Math.floor((own * base) / (base + supportTotal)));
      support = Math.max(0, own - kept);
      own = kept;
    }
  }
  return { own, support };
}

function defenderAliveSplit(battle, defenderTroops) {
  let own = Math.max(0, Math.round(Number(defenderTroops) || 0));
  let support = 0;
  const supportTotal = Math.max(0, Number(battle && battle.supportTotal) || 0);
  if (supportTotal > 0 && own > 0) {
    const base = api.splitBaseOr(battle.supportBase, 1);
    if (base <= 0) {
      support = own;
      own = 0;
    } else {
      const kept = Math.min(own, Math.floor((own * base) / (base + supportTotal)));
      support = Math.max(0, own - kept);
      own = kept;
    }
  }
  return { own, support };
}

function marchesOfIds(ids) {
  return (Array.isArray(ids) ? ids : []).map((id) => state.marches.get(id)).filter(Boolean);
}

function aliveTroopsOfMarch(march, now = Date.now()) {
  if (!march) return 0;
  const battle = march.battleId ? state.battles.get(march.battleId) : null;
  if (!battle) return Math.max(0, Math.floor(Number(march.troops) || 0));
  const counts = battleCountsAt(battle, now);
  const preview = previewGroupArmies(battle, counts);
  const attackerIndex = armyIndex(battle.attackerArmies, march.id);
  if (attackerIndex >= 0) return preview.attacker.troops[attackerIndex] || 0;
  const defenderIndex = armyIndex(battle.defenderArmies, march.id);
  if (defenderIndex >= 0) return preview.defender.troops[defenderIndex] || 0;
  if (battle.attackerMarchId === march.id) return attackerAliveSplit(battle, counts.attacker).own;
  if ((battle.attackerSupportMarchIds || []).includes(march.id)) {
    const support = attackerAliveSplit(battle, counts.attacker).support;
    return portionAmongMarches(marchesOfIds(battle.attackerSupportMarchIds), march, support);
  }
  if (battle.defenderMarchId === march.id) return defenderAliveSplit(battle, counts.defender).own;
  if ((battle.supportMarchIds || []).includes(march.id)) {
    const support = defenderAliveSplit(battle, counts.defender).support;
    return portionAmongMarches(marchesOfIds(battle.supportMarchIds), march, support);
  }
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  for (let i = 0; i < parties.length; i += 1) {
    const party = parties[i];
    if (!party || !(party.marchIds || []).includes(march.id)) continue;
    return portionAmongMarches(marchesOfIds(party.marchIds), march, (counts.parties || [])[i] || 0);
  }
  return Math.max(0, Math.floor(Number(march.troops) || 0));
}

function assignMarchPortions(ids, alive) {
  const marches = marchesOfIds(ids);
  for (const march of marches) march.troops = portionAmongMarches(marches, march, alive);
}

function syncBattleMarchTroops(battle, counts) {
  const preview = previewGroupArmies(battle, counts);
  (battle.attackerArmies || []).forEach((army, index) => {
    const troops = preview.attacker.troops[index] || 0;
    if (!army.marchId) return;
    const march = state.marches.get(army.marchId);
    if (march) march.troops = troops;
  });
  const garrison = [];
  (battle.defenderArmies || []).forEach((army, index) => {
    const troops = preview.defender.troops[index] || 0;
    if (army.garrison && battle.cityId) {
      garrison.push({ unitType: army.unitType || 'infantry', troops });
      return;
    }
    if (!army.marchId) return;
    const march = state.marches.get(army.marchId);
    if (march) march.troops = troops;
  });
  if (garrison.length && battle.cityId) {
    replaceCityGarrison(battle.cityId, garrison);
    releaseConscriptIfDefenseShort(battle.cityId);
  }
}

function replaceCityGarrison(cityId, stacks) {
  api.setCityTroops(cityId, 0);
  for (const stack of stacks || []) {
    if (stack.troops > 0) api.addCityTroopKind(cityId, stack.unitType, stack.troops);
  }
}

function defenderCityBattle(cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  for (const battle of state.battles.values()) {
    if (!battle || battle.field || battle.encounter) continue;
    if (String(battle.cityId) !== id) continue;
    if (!battle.defender || !battle.defender.uid) continue;
    if (Number(state.cityOwners.get(id)) !== Number(battle.defender.uid)) continue;
    return battle;
  }
  return null;
}

function reinforceDefenderGarrison(battle, count, now, options = {}) {
  const add = Math.max(0, Math.round(Number(count) || 0));
  if (!battle || !state.battles.has(battle.id) || add <= 0) return false;
  const counts = battleCountsAt(battle, now);
  const sidesLeft = counts.attacker > 0 || (counts.parties || []).some((troops) => Number(troops) > 0);
  if (options.keepFighting) {
    if (!sidesLeft) {
      battle.pendingReturnTroops = Math.max(0, Math.round(Number(battle.pendingReturnTroops) || 0)) + add;
      return 'banked';
    }
  } else if (counts.done || (counts.defender <= 0 && !counts.defenseHolds)) return false;
  // 招兵只加守军。折损间隔看攻守双方里人数更多的一方，不用双方总数，避免间隔被总和压得过短。
  const pendingMs = Math.max(0, Math.round(Number(counts.remainderMs) || 0));
  freezeBattleCounts(battle, counts, now);
  const parts = defenderAliveSplit(battle, counts.defender);
  const plan = reinforceCityGarrison(parts.own, parts.support, add);
  battle.defenderArmies = creditGarrisonArmy(battle.defenderArmies, add, unitTypeOf(options.unitType) || 'infantry');
  battle.supportBase = plan.supportBase;
  battle.supportTotal = plan.supportTotal;
  battle.initialAttacker = counts.attacker;
  battle.initialDefender = plan.defender;
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = plan.defender;
  applyBattleLossRule(battle);
  const nextInterval = lossIntervalForHeadcount(
    battle.lossIntervalMs,
    battle.lossTiers,
    lossTierHeadcount(counts.attacker, plan.defender),
  );
  battle.startedAt = now - (pendingMs % nextInterval);
  syncBattleMarchTroops(battle, { attacker: counts.attacker, defender: plan.defender });
  broadcastMarchState();
  return true;
}

function creditReturningTroops(march) {
  if (!march) return;
  const have = Math.max(0, Math.round(Number(march.troops) || 0));
  const marked = Math.max(0, Math.round(Number(march.decoyTroops) || 0));
  const namedDecoy = /-疑军$/.test(String(march.name || ''));
  const take = march.decoyArmy === true || namedDecoy ? have : Math.min(marked, have);
  if (take > 0 && typeof api.restoreLordDecoys === 'function') {
    march.decoyTroops = 0;
    march.decoyArmy = false;
    march.troops = have - take;
    march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0) - take);
    api.restoreLordDecoys(march.uid, take);
  }
  const count = Math.max(0, Math.round(Number(march && march.troops) || 0));
  if (!count || !march) return;
  if (typeof api.refundVassalAssist === 'function') api.refundVassalAssist(march.id, count);
  const origin = marchOriginCityId(march);
  let creditedCity = '';
  if (origin && Number(state.cityOwners.get(origin)) === Number(march.uid)) {
    const battle = defenderCityBattle(origin);
    if (battle && Number(battle.defender.uid) === Number(march.uid)) {
      const joined = reinforceDefenderGarrison(battle, count, Date.now(), {
        keepFighting: true,
        unitType: unitTypeOf(march.unitType) || 'infantry',
      });
      if (joined === 'banked') return;
      if (joined) {
        api.sendTo(api.roundPlayerList(), {
          t: 'sys',
          text: `「${battle.cityName || '守方城池'}」的驻军 ${count} 兵回城，变为守军，守军 ${battle.defenderTroops} 兵继续交战`,
        });
        return;
      }
    }
    const kind = unitTypeOf(march.unitType) || 'infantry';
    api.addCityTroopKind(origin, kind, count);
    creditedCity = origin;
  } else {
    const order = api.playerCityStockOrder(march.uid);
    addTroopsToPlayer(march.uid, count, unitTypeOf(march.unitType) || 'infantry');
    creditedCity = order[0] || '';
  }
  noteSeizeGarrisonReturn(march, count, creditedCity);
}

function noteSeizeGarrisonReturn(march, count, cityId) {
  const offer = march && march.seizeOfferId ? state.vassalOffers.get(march.seizeOfferId) : null;
  if (!offer || offer.canVassal !== false || count <= 0) return;
  offer.returnedTroops = Math.max(0, Math.floor(Number(offer.returnedTroops) || 0)) + count;
  if (cityId) offer.returnCityId = String(cityId);
}

function seizeGarrisonRows(offer) {
  if (!offer || offer.canVassal !== false) return [];
  const main = api.mainCityIdOf(offer.attackerUid);
  const rows = [];
  for (const id of seizeMarchIds(offer)) {
    const march = state.marches.get(id);
    if (!march || march.seizeOfferId !== offer.id) continue;
    if (conscriptedMarch(march)) continue;
    const origin = marchOriginCityId(march);
    rows.push({
      marchId: march.id,
      cityName: march.homeCityName || '城池',
      troops: Math.max(0, Math.floor(Number(march.troops) || 0)),
      main: String(origin) === String(main),
    });
  }
  return rows;
}

function seizeGarrisonAvailable(offer) {
  return seizeGarrisonRows(offer).reduce((sum, row) => sum + row.troops, 0);
}

function applySeizeGarrisonSplits(offer, splits, options = {}) {
  const deposit = !options || options.deposit !== false;
  const ready = [];
  for (const split of splits || []) {
    const march = state.marches.get(split.marchId);
    if (!march || march.seizeOfferId !== offer.id) return null;
    const have = Math.max(0, Math.floor(Number(march.troops) || 0));
    const take = Math.max(0, Math.round(Number(split.troops) || 0));
    if (take > have) return null;
    ready.push({ march, have, take });
  }
  let taken = 0;
  const stacks = [];
  for (const item of ready) {
    item.march.troops = item.have - item.take;
    if (typeof api.refundVassalAssist === 'function') api.refundVassalAssist(item.march.id, item.take);
    if (item.march.troops <= 0) state.marches.delete(item.march.id);
    if (item.take > 0) {
      stacks.push({
        unitType: unitTypeOf(item.march.unitType) || 'infantry',
        troops: item.take,
      });
    }
    taken += item.take;
  }
  if (offer) offer.garrisonStacks = stacks;
  if (deposit) {
    for (const stack of stacks) api.addCityTroopKind(offer.cityId, stack.unitType, stack.troops);
  }
  return taken;
}

function planOfferSeize(offer, msg) {
  return planSeizeGarrisonByMarch(seizeGarrisonRows(offer), msg && msg.garrisons);
}

function playerMarchTroops(uid) {
  let total = 0;
  for (const march of state.marches.values()) {
    if (march && march.uid === uid) total += Math.max(0, Math.floor(Number(march.troops) || 0));
  }
  return total;
}

const battleMarchIds = new Set();

function activeBattleMarchIds() {
  battleMarchIds.clear();
  for (const battle of state.battles.values()) {
    if (!battle) continue;
    if (battle.attackerMarchId) battleMarchIds.add(battle.attackerMarchId);
    if (battle.defenderMarchId) battleMarchIds.add(battle.defenderMarchId);
    for (const id of battle.supportMarchIds || []) battleMarchIds.add(id);
    for (const id of battle.attackerSupportMarchIds || []) battleMarchIds.add(id);
  }
  return battleMarchIds;
}

function pruneEmptyMarches(reason = '') {
  const busy = activeBattleMarchIds();
  let removed = 0;
  for (const [id, march] of state.marches) {
    if (!march || busy.has(id)) continue;
    if (Math.max(0, Math.floor(Number(march.troops) || 0)) > 0) continue;
    state.marches.delete(id);
    removed += 1;
  }
  if (removed > 0) {
    console.log(`[部队] 清扫兵力为 0 的残留部队 ${removed} 支${reason ? `（${reason}）` : ''}`);
  }
  return removed;
}

function unlinkFightingMarch(battle, march) {
  const id = march.id;
  if (battle.attackerMarchId === id) battle.attackerMarchId = '';
  if (battle.defenderMarchId === id) battle.defenderMarchId = '';
  if (Array.isArray(battle.attackerSupportMarchIds)) {
    battle.attackerSupportMarchIds = battle.attackerSupportMarchIds.filter((item) => item !== id);
  }
  if (Array.isArray(battle.supportMarchIds)) {
    battle.supportMarchIds = battle.supportMarchIds.filter((item) => item !== id);
  }
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  for (let i = parties.length - 1; i >= 0; i -= 1) {
    const party = parties[i];
    if (!party || !(party.marchIds || []).includes(id)) continue;
    party.marchIds = party.marchIds.filter((item) => item !== id);
    if (!party.marchIds.length) parties.splice(i, 1);
  }
}

function reduceGroupArmyBy(battle, marchId, cut) {
  const take = Math.max(0, Math.round(Number(cut) || 0));
  if (take <= 0) return false;
  const apply = (list, totalKey) => {
    const index = armyIndex(list, marchId);
    if (index < 0) return false;
    const have = Math.max(0, Math.round(Number(list[index].initial) || 0));
    const lost = Math.min(have, take);
    list[index].initial = have - lost;
    battle[totalKey] = Math.max(0, Math.round(Number(battle[totalKey]) || 0) - lost);
    return true;
  };
  const found = apply(battle.attackerArmies || [], 'initialAttacker')
    || apply(battle.defenderArmies || [], 'initialDefender');
  battle.attackerTroops = Math.max(0, Math.round(Number(battle.initialAttacker) || 0));
  battle.defenderTroops = Math.max(0, Math.round(Number(battle.initialDefender) || 0));
  return found;
}

/**
 * 粮耗改一支部队的兵力。交战中的部队按当前剩余兵力扣减；
 * 扣到 0 时立刻退出交战并删除，不留到交战结束。一方因此没兵时结束这场交战。
 */
function applyFoodLossToMarch(march, nextTroops, now = Date.now()) {
  const next = Math.max(0, Math.floor(Number(nextTroops) || 0));
  if (!march) return;
  const battle = march.battleId ? state.battles.get(march.battleId) : null;
  if (!battle || !state.battles.has(battle.id)) {
    march.troops = next;
    return;
  }
  const counts = battleCountsAt(battle, now);
  commitGroupArmies(battle, counts, now);
  const alive = Math.max(0, Math.floor(Number(aliveTroopsOfMarch(march, now)) || 0));
  const kept = Math.min(alive, next);
  const foundArmy = reduceGroupArmyBy(battle, march.id, alive - kept);
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  for (const party of parties) {
    if (foundArmy) break;
    if (!party || !(party.marchIds || []).includes(march.id)) continue;
    const have = Math.max(0, Math.round(Number(party.troops ?? party.initial) || 0));
    const lost = Math.min(have, alive - kept);
    party.initial = have - lost;
    party.troops = party.initial;
  }
  march.troops = kept;
  if (kept > 0) return;

  dropGroupArmy(battle, march.id);
  unlinkFightingMarch(battle, march);
  state.marches.delete(march.id);
  const attacker = Math.max(0, Math.round(Number(battle.initialAttacker) || 0));
  const defender = Math.max(0, Math.round(Number(battle.initialDefender) || 0));
  const partyTroops = (Array.isArray(battle.parties) ? battle.parties : []).map((party) => (
    Math.max(0, Math.round(Number(party.troops ?? party.initial) || 0))
  ));
  const defenseHolds = cityWallHolds(battle, attacker, defender);
  const countsAfter = { attacker, defender, parties: partyTroops, defenseHolds };
  if (partyTroops.length && battleSideCount(countsAfter) <= 1) concludeMultiBattle(battle, countsAfter, now);
  else if (!defenseHolds && (attacker <= 0 || defender <= 0)) finishBattle(battle, attacker, defender, now);
}

const CHASE_CONTACT_DISTANCE = 1;

function marchRow(march) {
  if (march && !String(march.name || '').trim() && (Number(march.troops) || 0) > 0) nameUnnamedArmies();
  if (march) retainMarchPlace(march, Date.now());
  const startAt = Number(march.startAt) || 0;
  const arriveAt = Number(march.arriveAt) || 0;
  return {
    id: march.id,
    uid: march.uid,
    playerId: march.playerId || '',
    playerName: march.playerName || '',
    color: march.color || '#e8b45a',
    role: march.role || 'attack',
    status: march.status || 'marching',
    targetCityId: march.targetCityId || '',
    targetCityName: march.targetCityName || '未知城池',
    target: march.target || null,
    home: march.home || null,
    homeCityName: march.homeCityName || '',
    name: march.name || '',
    from: march.from || null,
    path: Array.isArray(march.path) ? march.path : [],
    // 完整历史路线：中途交战/变更目标后仍保留已经走过的路段
    trail: Array.isArray(march.trail) ? march.trail : [],
    returnPath: Array.isArray(march.returnPath) ? march.returnPath : [],
    speedMs: Number(march.speedMs) || 0,
    stepMs: Array.isArray(march.stepMs) ? march.stepMs : [],
    bridgeHolds: Array.isArray(march.bridgeHolds) ? march.bridgeHolds : [],
    rushUntil: typeof api.lordMarchBoostUntil === 'function' ? api.lordMarchBoostUntil(march.uid) : 0,
    berserkUntil: typeof api.lordBoatsUntil === 'function' ? api.lordBoatsUntil(march.uid) : 0,
    decoyTroops: Math.max(0, Math.round(Number(march.decoyTroops) || 0)),
    decoyArmy: march.decoyArmy === true,
    startAt,
    arriveAt,
    travelMs: Math.max(0, arriveAt - startAt),
    // 地图上的所在格由服务器记下。客户端只按这个位置画，不再自己沿路线推算。
    cell: march.cell ? { x: march.cell.x, y: march.cell.y } : null,
    hopIndex: Number.isInteger(march.hopIndex) ? march.hopIndex : 0,
    hopLocal: Number(march.hopLocal) || 0,
    placeAt: Number(march.placeAt) || 0,
    troops: Math.max(0, Number(march.troops) || 0),
    initialTroops: Math.max(0, Number(march.initialTroops ?? march.troops) || 0),
    unitType: unitTypeOf(march.unitType) || 'infantry',
    hidden: march.hidden === true,
    recallUsed: march.recallUsed === true,
    recalledAt: Number(march.recalledAt) || 0,
    battleId: march.battleId || '',
    supportSide: march.supportSide || '',
    // 追击关系：chaseTargetId 是被追击部队；chasedBy 是正在追它的部队 id 列表
    chaseTargetId: march.chaseTargetId || '',
    chaseTargetPlayerName: march.chaseTargetPlayerName || '',
    chasedBy: Array.isArray(march.chasedBy) ? march.chasedBy : [],
    listedForLord: march.listedForLord || '',
    // 城破后等处置：还没设置留守，地图上先不画这支部队
    seizeHold: march.seizeHold === true,
    abandoned: march.abandoned === true,
    claimUid: march.claimUid || '',
    forLord: march.forLord === true,
    conscripting: conscriptedMarch(march),
  };
}

/** 只有已经就绪、还被扣在原地的这支部队才算征调。新的一次征调在就绪前都可以再选。 */
function marchHeldForConscript(march) {
  if (!march || !march.vassalOrderId || !state.vassalOrders) return false;
  const order = state.vassalOrders.get(march.vassalOrderId);
  if (!order) return false;
  return order.status === 'ready' || order.status === 'obeyed';
}

/** 领主征召出发的部队：兵还算原玩家的，指挥权在领主。 */
function conscriptedMarch(march) {
  if (!march) return false;
  if (march.forLord === true || march.vassalOrderId) return true;
  return !!(march.claimUid && Number(march.claimUid) !== Number(march.uid));
}

/** 征调结束：交战打完或取消征调后，指挥权交回原主，状态不再显示征调中。 */
function endConscriptCommand(march) {
  if (!march || !conscriptedMarch(march)) return false;
  march.forLord = false;
  march.vassalOrderId = '';
  if (march.claimUid && Number(march.claimUid) !== Number(march.uid)) march.claimUid = '';
  bumpMarchStruct(march);
  return true;
}

function conscriptBattleMarchIds(battle) {
  const ids = new Set();
  const add = (id) => {
    if (id) ids.add(String(id));
  };
  if (!battle) return ids;
  add(battle.attackerMarchId);
  add(battle.defenderMarchId);
  for (const id of battle.supportMarchIds || []) add(id);
  for (const id of battle.attackerSupportMarchIds || []) add(id);
  for (const army of battle.attackerArmies || []) add(army && army.marchId);
  for (const army of battle.defenderArmies || []) add(army && army.marchId);
  for (const party of battle.parties || []) {
    for (const id of (party && party.marchIds) || []) add(id);
  }
  return ids;
}

/** 这场交战里的征调部队结束征调。城池战结束时，还在赶往该城的征调部队也一并结束。野外遭遇后继续攻城的不算结束。 */
function releaseFinishedConscriptMarches(battle, ids) {
  const cityFight = !!(battle && !battle.field && battle.cityId);
  for (const id of ids) {
    const march = state.marches.get(id);
    if (!march || !conscriptedMarch(march)) continue;
    if (!cityFight && march.status === 'marching' && march.role === 'attack' && !march.battleId) continue;
    endConscriptCommand(march);
  }
  if (!cityFight) return;
  const cityId = String(battle.cityId);
  for (const march of state.marches.values()) {
    if (!march || !conscriptedMarch(march)) continue;
    if (String(march.targetCityId || '') !== cityId) continue;
    endConscriptCommand(march);
  }
}

function denyConscriptCommand(p, march, verb) {
  if (!conscriptedMarch(march) || Number(march.uid) !== Number(p.uid)) return false;
  send(p.ws, { t: 'toast', text: `被征召部队不能${verb}，只有自己主动派出的部队可以${verb}` });
  return true;
}

function recallToast(p, march, asLord, text) {
  send(p.ws, { t: 'toast', text });
  if (!asLord || !march) return;
  const owner = state.players.get(march.uid);
  if (owner && owner.ws && owner.uid !== p.uid) {
    send(owner.ws, { t: 'toast', text: '领主已让你被征召的部队返程' });
  }
}

function battleArmyWho(battle, army, side) {
  if (army && army.garrison) return battle.defender || null;
  const march = army && army.marchId ? state.marches.get(army.marchId) : null;
  if (march) return { uid: march.uid, id: march.playerId, name: march.playerName };
  return side === 'defender' ? battle.defender : battle.attacker;
}

function shownBattleType(unitType) {
  const raw = String(unitType || '');
  if (raw === 'farm' || raw === 'market') return raw;
  return unitTypeOf(raw) || 'infantry';
}

/** 这一方还活着的玩家和各自剩余兵力。同一玩家的多支军队合并。兵力为 0 的不列出。 */
function battleSidePlayers(battle, side, troops) {
  const armies = side === 'defender' ? battle.defenderArmies : battle.attackerArmies;
  const rows = new Map();
  (armies || []).forEach((army, index) => {
    const count = Math.max(0, Math.round(Number(troops && troops[index]) || 0));
    if (count <= 0) return;
    const who = battleArmyWho(battle, army, side);
    if (!who) return;
    const key = who.uid !== undefined && who.uid !== null && who.uid !== ''
      ? `u:${who.uid}`
      : `i:${who.id || who.name || index}`;
    const row = rows.get(key) || {
      id: who.id || '',
      uid: who.uid,
      name: who.name || (side === 'defender' ? '守方' : '攻方'),
      troops: 0,
      berserkUntil: typeof api.lordBoatsUntil === 'function' ? api.lordBoatsUntil(who.uid) : 0,
      byType: { infantry: 0, archer: 0, cavalry: 0, farm: 0, market: 0 },
      armies: [],
    };
    row.troops += count;
    const type = shownBattleType(army && army.unitType);
    row.byType[type] += count;
    row.armies.push({
      unitType: type,
      troops: count,
      current: army.current === true,
    });
    rows.set(key, row);
  });
  return [...rows.values()].map((row) => {
    const kinds = ['infantry', 'archer', 'cavalry', 'farm', 'market']
      .filter((type) => row.byType[type] > 0)
      .map((type) => ({ unitType: type, troops: row.byType[type] }));
    return {
      id: row.id,
      uid: row.uid,
      name: row.name,
      troops: row.troops,
      berserkUntil: row.berserkUntil,
      unitType: kinds.length === 1 ? kinds[0].unitType : '',
      kinds,
      armies: row.armies,
    };
  });
}

function battlePlayerPayload(battle) {
  if (battle && !battle.fortress) battleCountsAt(battle, Date.now());
  const preview = previewGroupArmies(battle, {
    attacker: battle.attackerTroops,
    defender: battle.defenderTroops,
  });
  return {
    attackerPlayers: battleSidePlayers(battle, 'attacker', preview.attacker.troops),
    defenderPlayers: battleSidePlayers(battle, 'defender', preview.defender.troops),
  };
}

function defenseFields(battle) {
  if (!battle || battle.field) return { defenseLeft: 0 };
  const usesExtra = battle.defenseExtraStart !== undefined || battle.defenseWallStart !== undefined;
  if (!usesExtra) {
    return { defenseLeft: Math.max(0, Math.round(Number(battle.defenseLeft) || 0)) };
  }
  const extra = Math.max(0, Math.round(Number(battle.defenseExtraLeft) || 0));
  const wall = Math.max(0, Math.round(Number(battle.defenseWallLeft) || 0));
  return { defenseLeft: extra + wall, defenseExtraLeft: extra, defenseWallLeft: wall };
}

function battleSideWho(who) {
  if (!who) return null;
  const until = typeof api.lordBoatsUntil === 'function' ? api.lordBoatsUntil(who.uid) : 0;
  return { ...who, berserkUntil: until };
}

function battleRow(battle) {
  const players = battlePlayerPayload(battle);
  return {
    id: battle.id,
    cityId: battle.cityId || '',
    cityName: battle.cityName || '未知城池',
    target: battle.target || null,
    attacker: battleSideWho(battle.attacker),
    defender: battleSideWho(battle.fortress
      ? fortressDefenderIdentity(battle.cityId, battle.defender && battle.defender.uid)
      : battle.defender),
    attackerMarchId: battle.attackerMarchId || '',
    defenderMarchId: battle.defenderMarchId || '',
    field: battle.field === true,
    encounter: battle.encounter === true,
    fortress: battle.fortress === true,
    fortressKey: battle.fortressKey || '',
    attackerTroops: Math.max(0, Number(battle.attackerTroops) || 0),
    defenderTroops: Math.max(0, Number(battle.defenderTroops) || 0),
    ...defenseFields(battle),
    attackerPlayers: players.attackerPlayers,
    defenderPlayers: players.defenderPlayers,
    parties: (Array.isArray(battle.parties) ? battle.parties : []).map((party) => ({
      uid: party.uid,
      id: party.playerId || '',
      name: party.name || '第三方',
      troops: Math.max(0, Number(party.troops != null ? party.troops : party.initial) || 0),
      berserkUntil: typeof api.lordBoatsUntil === 'function' ? api.lordBoatsUntil(party.uid) : 0,
    })),
    initialAttacker: Math.max(0, Number(battle.initialAttacker) || 0),
    initialDefender: Math.max(0, Number(battle.initialDefender) || 0),
    startedAt: Number(battle.startedAt) || 0,
    durationMs: Number(battle.durationMs) || 0,
    supportMarchIds: Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [],
  };
}

function marchesPayload(uid) {
  return {
    t: 'marches',
    marches: [...state.marches.values()]
      .filter((m) => m.uid !== null && m.uid !== undefined && String(m.uid) === String(uid) && m.abandoned !== true)
      .map((m) => ({ ...marchRow(m), isOwn: true })),
  };
}

function marchStatePayload(viewerUid = null) {
  const own = viewerUid === null || viewerUid === undefined ? null : String(viewerUid);
  return {
    t: 'march-state',
    serverNow: Date.now(),
    marches: [...state.marches.values()].filter((m) => (
      typeof api.lordMarchVisible !== 'function' || api.lordMarchVisible(m, own)
    )).map((m) => {
      const row = marchRow(m);
      const mine = own !== null && String(m.uid) === own && m.abandoned !== true;
      if (!mine) row.decoyTroops = 0;
      return { ...row, isOwn: mine };
    }),
    battles: [...state.battles.values()].map(battleRow),
    bridges: typeof api.lordBridgeWindows === 'function' ? api.lordBridgeWindows() : [],
    fortresses: typeof api.fortressPublic === 'function' ? api.fortressPublic() : [],
    estates: typeof api.estatePublic === 'function' ? api.estatePublic() : [],
  };
}

function sendMarches(uid) {
  const player = state.players.get(uid);
  if (player) send(player.ws, marchesPayload(uid));
}

function broadcastMarchState() {
  for (const p of api.roundPlayerList()) {
    send(p.ws, marchStatePayload(p.uid));
    send(p.ws, marchesPayload(p.uid));
  }
  rememberMarchBroadcast();
  if (typeof api.refreshMatchBotFacts === 'function') api.refreshMatchBotFacts();
}

let nextMarchStructRev = 1;

/** 路线、状态、目标或时间变了就加一。比较时只看这个数，不再把整条路径拼成字符串。 */
function bumpMarchStruct(march) {
  if (!march) return 0;
  nextMarchStructRev += 1;
  march.structRev = nextMarchStructRev;
  return march.structRev;
}

function mixNum(hash, value) {
  return Math.imul(hash ^ (value | 0), 16777619);
}

function mixText(hash, text) {
  const source = text || '';
  let next = mixNum(hash, source.length);
  for (let i = 0; i < source.length; i += 1) next = mixNum(next, source.charCodeAt(i));
  return next;
}

/** 交战双方和第三方名单没变时返回同一个数。兵力变化不算结构变化。 */
function battleStructToken(battle) {
  let hash = 2166136261;
  hash = mixText(hash, battle.id);
  hash = mixText(hash, battle.cityId);
  hash = mixNum(hash, battle.field ? 1 : 0);
  hash = mixText(hash, battle.attackerMarchId);
  hash = mixText(hash, battle.defenderMarchId);
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  hash = mixNum(hash, parties.length);
  for (let i = 0; i < parties.length; i += 1) hash = mixNum(hash, Number(parties[i] && parties[i].uid) || 0);
  const support = Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [];
  hash = mixNum(hash, support.length);
  for (let i = 0; i < support.length; i += 1) hash = mixText(hash, support[i]);
  return hash;
}

function partyTroopList(battle) {
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  const troops = [];
  for (let i = 0; i < parties.length; i += 1) {
    troops.push(Math.max(0, Math.round(Number(parties[i] && parties[i].troops) || 0)));
  }
  return troops;
}

function sameTroopList(left, right) {
  if (!left || left.length !== right.length) return false;
  for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
  return true;
}

function rememberMarchBroadcast() {
  marchBroadcastCache.marches.clear();
  for (const march of state.marches.values()) {
    if (!march.structRev) bumpMarchStruct(march);
    marchBroadcastCache.marches.set(march.id, {
      struct: march.structRev,
      troops: Math.max(0, Math.round(Number(march.troops) || 0)),
    });
  }
  marchBroadcastCache.battles.clear();
  for (const battle of state.battles.values()) {
    marchBroadcastCache.battles.set(battle.id, {
      struct: battleStructToken(battle),
      attacker: Math.max(0, Math.round(Number(battle.attackerTroops) || 0)),
      defender: Math.max(0, Math.round(Number(battle.defenderTroops) || 0)),
      parties: partyTroopList(battle),
      defense: defenseFields(battle).defenseLeft,
      extra: defenseFields(battle).defenseExtraLeft ?? null,
      wall: defenseFields(battle).defenseWallLeft ?? null,
    });
  }
}

function broadcastMarchProgress() {
  let structural = marchBroadcastCache.marches.size !== state.marches.size
    || marchBroadcastCache.battles.size !== state.battles.size;
  const marchTroops = [];
  const battleTroops = [];
  if (!structural) {
    for (const march of state.marches.values()) {
      const prev = marchBroadcastCache.marches.get(march.id);
      const troops = Math.max(0, Math.round(Number(march.troops) || 0));
      if (!prev || prev.struct !== march.structRev) {
        structural = true;
        break;
      }
      if (prev.troops !== troops) marchTroops.push({ id: march.id, troops });
    }
  }
  if (!structural) {
    for (const battle of state.battles.values()) {
      const prev = marchBroadcastCache.battles.get(battle.id);
      const attacker = Math.max(0, Math.round(Number(battle.attackerTroops) || 0));
      const defender = Math.max(0, Math.round(Number(battle.defenderTroops) || 0));
      if (!prev || prev.struct !== battleStructToken(battle)) {
        structural = true;
        break;
      }
      const parties = Array.isArray(battle.parties) ? battle.parties : [];
      const cached = prev.parties;
      let partyChanged = !cached || cached.length !== parties.length;
      if (!partyChanged) {
        for (let i = 0; i < parties.length; i += 1) {
          const troops = Math.max(0, Math.round(Number(parties[i] && parties[i].troops) || 0));
          if (cached[i] !== troops) {
            partyChanged = true;
            break;
          }
        }
      }
      const defense = defenseFields(battle);
      const defenseChanged = !prev
        || prev.defense !== defense.defenseLeft
        || (prev.extra ?? null) !== (defense.defenseExtraLeft ?? null)
        || (prev.wall ?? null) !== (defense.defenseWallLeft ?? null);
      if (prev.attacker !== attacker || prev.defender !== defender || partyChanged || defenseChanged) {
        const players = battlePlayerPayload(battle);
        battleTroops.push({
          id: battle.id,
          attackerTroops: attacker,
          defenderTroops: defender,
          ...defense,
          parties: partyTroopList(battle),
          attackerPlayers: players.attackerPlayers,
          defenderPlayers: players.defenderPlayers,
        });
      }
    }
  }
  if (structural) {
    broadcastMarchState();
    return true;
  }
  if (!marchTroops.length && !battleTroops.length) return false;
  const players = [];
  for (const player of api.roundPlayerList()) {
    const troops = Math.max(0, Math.round(Number(api.resourcesOf(player).troops) || 0));
    if (marchBroadcastCache.playerTroops.get(player.id) === troops) continue;
    marchBroadcastCache.playerTroops.set(player.id, troops);
    players.push({ id: player.id, troops });
  }
  const cityIds = new Set();
  for (const row of marchTroops) {
    const cityId = marchOriginCityId(state.marches.get(row.id));
    if (cityId) cityIds.add(cityId);
  }
  for (const row of battleTroops) {
    const battle = state.battles.get(row.id);
    if (battle && battle.cityId) cityIds.add(String(battle.cityId));
  }
  const cities = [];
  for (const cityId of cityIds) {
    const troops = api.troopsOfCity(cityId);
    const cardTroops = api.cityCardTroops(cityId);
    const counts = api.troopCountsOfCity(cityId);
    const outsideTroops = api.outsideTroopsOf(cityId);
    const stamp = [troops, cardTroops, counts.infantry, counts.archer, counts.cavalry, outsideTroops.infantry, outsideTroops.archer, outsideTroops.cavalry].join(':');
    if (marchBroadcastCache.cityTroops.get(cityId) === stamp) continue;
    marchBroadcastCache.cityTroops.set(cityId, stamp);
    cities.push({
      id: cityId,
      troops,
      cardTroops,
      infantry: counts.infantry,
      archer: counts.archer,
      cavalry: counts.cavalry,
      outsideTroops,
    });
  }
  const troopPatch = {
    t: 'march-troops',
    serverNow: Date.now(),
    marches: marchTroops,
    battles: battleTroops,
    players,
    cities,
  };
  broadcast(troopPatch);
  if (typeof api.patchMatchBotFacts === 'function') api.patchMatchBotFacts(troopPatch);
  for (const row of marchTroops) {
    const prev = marchBroadcastCache.marches.get(row.id);
    if (prev) prev.troops = row.troops;
  }
  for (const row of battleTroops) {
    const prev = marchBroadcastCache.battles.get(row.id);
    if (!prev) continue;
    prev.attacker = row.attackerTroops;
    prev.defender = row.defenderTroops;
    prev.parties = row.parties;
    prev.defense = row.defenseLeft;
    prev.extra = row.defenseExtraLeft ?? null;
    prev.wall = row.defenseWallLeft ?? null;
  }
  return false;
}

function stopMarchTimer() {
  if (state.marchTimer) clearInterval(state.marchTimer);
  state.marchTimer = null;
}

function startMarchTimer() {
  stopMarchTimer();
  state.marchTimer = setInterval(tickMarchEngine, 250);
}

let marchBroadcastCache = {
  marches: new Map(),
  battles: new Map(),
  playerTroops: new Map(),
  cityTroops: new Map(),
  places: new Map(),
};

const NEIGHBOR_DX = [
  [1, -1, 0, -1, 0, -1],
  [1, -1, 0, 1, 0, 1],
];
const NEIGHBOR_DY = [
  [0, 0, -1, -1, 1, 1],
  [0, 0, -1, -1, 1, 1],
];

let pathFromBuf = new Int32Array(0);
let pathQueueBuf = new Int32Array(0);
let pathDistBuf = new Float64Array(0);
let pathHopBuf = new Int32Array(0);
let pathBiasBuf = new Int32Array(0);
let pathBufBusy = false;

const scanMarches = [];
const scanMarchesB = [];
const scanBattles = [];
const tickChanged = { value: false };
let lastMarchTickAt = 0;

function snapshotValues(target, source) {
  target.length = 0;
  for (const value of source.values()) target.push(value);
  return target;
}

function hexNeighbors(x, y, width, height) {
  const parity = y & 1;
  const dxs = NEIGHBOR_DX[parity];
  const dys = NEIGHBOR_DY[parity];
  const out = [];
  for (let i = 0; i < 6; i += 1) {
    const nx = x + dxs[i];
    const ny = y + dys[i];
    if (nx >= 0 && ny >= 0 && nx < width && ny < height) out.push({ x: nx, y: ny });
  }
  return out;
}

function citiesAdjacent(map, cityA, cityB) {
  return citiesTouch(map, cityA, cityB, (x, y) => cityIndexAt(map, x, y));
}

function attackCitiesTouch(map, cityIds, targetCity) {
  const fronts = [];
  for (const cityId of cityIds) {
    const front = map.cities.find((item) => item && item.id === cityId);
    if (front) fronts.push(front);
  }
  return attackFrontTouches(map, fronts, targetCity, (x, y) => cityIndexAt(map, x, y));
}

function claimTargetCity(battle) {
  if (!battle || battle.field || !battle.cityId) return null;
  const map = api.roomMap();
  if (!map || !Array.isArray(map.cities)) return null;
  return map.cities.find((item) => item && item.id === battle.cityId) || null;
}

function marchClaimUid(march) {
  if (!march) return '';
  return march.claimUid || march.uid || '';
}

/** 占领和出征同一口径：势力里要有一座城和目标共边。接不上时不能获得这座城。 */
function factionCanOccupy(uid, city) {
  if (!city) return true;
  if (uid === undefined || uid === null || uid === '') return false;
  const map = api.roomMap();
  if (!map) return true;
  if (typeof api.tutorialBotMayOccupy === 'function' && api.tutorialBotMayOccupy(uid, city.id)) return true;
  const root = api.factionRootUid(uid);
  const ids = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (ownerUid && api.factionRootUid(ownerUid) === root) ids.push(cityId);
  }
  return attackCitiesTouch(map, ids, city);
}

function armyCanOccupy(army, city) {
  if (!city) return true;
  const march = army && army.marchId ? state.marches.get(army.marchId) : null;
  return factionCanOccupy(marchClaimUid(march), city);
}

function cellExists(map, x, y) {
  if (!map || !Number.isInteger(x) || !Number.isInteger(y)) return false;
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  if (!Array.isArray(map.grid)) return false;
  const row = map.grid[y];
  if (typeof row !== 'string' || x * 2 + 2 > row.length) return false;
  const code = api.tileCodeAt(row, x);
  if (code === '..' || code === '.') return true;
  return api.tileIndexOfCode(code) >= 0;
}

/** 行军只能踩城池格子。非城池的空地可以有地形，但不能进入路线。 */
function marchableCell(map, x, y) {
  return cellExists(map, x, y) && cityIndexAt(map, x, y) >= 0;
}

/** 核心点不能穿行。起点和终点自己可以是核心点（出城、攻城、返程）。 */
function coreBlock(map) {
  const blocked = new Uint8Array(map.width * map.height);
  const cities = Array.isArray(map.cities) ? map.cities : [];
  for (let i = 0; i < cities.length; i += 1) {
    const core = cityCore(map, cities[i]);
    if (!core || !Number.isInteger(core.x) || !Number.isInteger(core.y)) continue;
    if (core.x < 0 || core.y < 0 || core.x >= map.width || core.y >= map.height) continue;
    blocked[core.y * map.width + core.x] = 1;
  }
  return blocked;
}

/** 离开这一格的耗时。自己的城、自己内阁成员的城，以及内阁成员所在领主的城里用城内速度。 */
function paceCost(pace, idx) {
  if (!pace) return 1;
  const base = pace.fast && pace.fast[idx] ? pace.inside : pace.outside;
  const mul = pace.scale ? pace.scale[idx] : 1;
  const ms = base * (mul > 0 ? mul : 1);
  return ms > 0 ? ms : 1;
}

function pathPaceMs(path, pace) {
  if (!path || path.length < 2) return 0;
  if (!pace) return path.length - 1;
  let total = 0;
  const width = pace.width;
  for (let i = 0; i < path.length - 1; i += 1) {
    total += paceCost(pace, path[i].y * width + path[i].x);
  }
  return total;
}

/**
 * 行军耗时。mode 为 inside 时整段都用城内速度。返程不用这个模式，和出征一样只在己方城里加快。
 * attack / occupied 在自己的主城、副城，自己内阁成员的主城、副城，以及内阁成员所在领主的主城、副城内用城内速度。
 */
function marchPace(map, uid, cityId, mode) {
  const inside = Math.max(1, marchInsideMs());
  const outside = Math.max(1, marchTileMs());
  const width = map && map.width ? map.width : 0;
  const height = map && map.height ? map.height : 0;
  const total = width * height;
  const fast = new Uint8Array(total);
  const scale = new Float64Array(total);
  const wildRaw = uid && typeof api.lordMarchHopScale === 'function' ? api.lordMarchHopScale(uid, null) : 1;
  const wild = Number.isFinite(wildRaw) && wildRaw > 0 ? wildRaw : 1;
  scale.fill(wild);
  if (mode === 'inside') fast.fill(1);
  else if (map && uid && (mode === 'attack' || mode === 'occupied' || !mode)) {
    markInsideSpeedTiles(map, uid, fast);
  }
  if (map && uid && typeof api.lordMarchHopScale === 'function') {
    const cities = Array.isArray(map.cities) ? map.cities : [];
    const byCity = new Map();
    for (let i = 0; i < cities.length; i += 1) {
      const core = cityCore(map, cities[i]);
      if (!core) continue;
      const value = api.lordMarchHopScale(uid, core);
      byCity.set(i, Number.isFinite(value) && value > 0 ? value : wild);
    }
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const index = cityIndexAt(map, x, y);
        if (index >= 0 && byCity.has(index)) scale[y * width + x] = byCity.get(index);
      }
    }
  }
  if (map && map.cellAttrs) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (!slowsMarch(cellAttrAt(map.cellAttrs, x, y))) continue;
        const idx = y * width + x;
        const base = scale[idx] > 0 ? scale[idx] : 1;
        scale[idx] = base * SLOW_MARCH_FACTOR;
      }
    }
  }
  return { inside, outside, fast, scale, width };
}

function pacedPath(map, start, goal, uid, cityId, mode) {
  if (!map) return null;
  return shortestPath(map, start, goal, marchPace(map, uid, cityId, mode));
}

function pathBetter(a, b) {
  return a.c < b.c || (a.c === b.c && (a.h < b.h || (a.h === b.h && a.g < b.g)));
}

function heapPush(heap, item) {
  heap.push(item);
  let node = heap.length - 1;
  while (node > 0) {
    const parent = (node - 1) >> 1;
    const a = heap[node];
    const b = heap[parent];
    if (!pathBetter(a, b)) break;
    heap[node] = b;
    heap[parent] = a;
    node = parent;
  }
}

function heapPop(heap) {
  const top = heap[0];
  const last = heap.pop();
  if (!heap.length) return top;
  heap[0] = last;
  let node = 0;
  for (;;) {
    const left = node * 2 + 1;
    const right = left + 1;
    let best = node;
    if (left < heap.length && pathBetter(heap[left], heap[best])) best = left;
    if (right < heap.length && pathBetter(heap[right], heap[best])) best = right;
    if (best === node) break;
    const swap = heap[node];
    heap[node] = heap[best];
    heap[best] = swap;
    node = best;
  }
  return top;
}

/** 格子相对起终点连线的横向偏离。耗时相同的路线里，累计偏离更小的更直。 */
function lineDeviation(oq, orow, gq, gr, x, y) {
  const cq = x - ((y - (y & 1)) >> 1) - oq;
  const cr = y - orow;
  const cross = gq * cr - gr * cq;
  return cross < 0 ? -cross : cross;
}

function shortestPath(map, start, goal, pace) {
  if (!map || !start || !goal) return null;
  const { width, height } = map;
  if (!marchableCell(map, start.x, start.y) || !marchableCell(map, goal.x, goal.y)) return null;

  const total = width * height;
  const sIdx = start.y * width + start.x;
  const gIdx = goal.y * width + goal.x;
  if (sIdx === gIdx) return [{ x: start.x, y: start.y }];

  const blocked = coreBlock(map);
  if (map.cellAttrs) {
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (blocksMarch(cellAttrAt(map.cellAttrs, x, y))) blocked[y * width + x] = 1;
      }
    }
  }
  const goalCell = { x: goal.x, y: goal.y };
  let from;
  let dist;
  let hops;
  let bias;
  let release = false;
  if (!pathBufBusy) {
    if (pathFromBuf.length < total) pathFromBuf = new Int32Array(total);
    if (pathDistBuf.length < total) pathDistBuf = new Float64Array(total);
    if (pathHopBuf.length < total) pathHopBuf = new Int32Array(total);
    if (pathBiasBuf.length < total) pathBiasBuf = new Int32Array(total);
    pathBufBusy = true;
    release = true;
    from = pathFromBuf;
    dist = pathDistBuf;
    hops = pathHopBuf;
    bias = pathBiasBuf;
  } else {
    from = new Int32Array(total);
    dist = new Float64Array(total);
    hops = new Int32Array(total);
    bias = new Int32Array(total);
  }

  try {
    from.fill(-1, 0, total);
    dist.fill(Number.POSITIVE_INFINITY, 0, total);
    hops.fill(0x7fffffff, 0, total);
    bias.fill(0x7fffffff, 0, total);
    dist[sIdx] = 0;
    hops[sIdx] = 0;
    bias[sIdx] = 0;
    from[sIdx] = sIdx;
    const oq = start.x - ((start.y - (start.y & 1)) >> 1);
    const orow = start.y;
    const gq = goal.x - ((goal.y - (goal.y & 1)) >> 1) - oq;
    const gr = goal.y - orow;
    const heap = [];
    heapPush(heap, { c: 0, h: 0, g: 0, i: sIdx });

    while (heap.length) {
      const item = heapPop(heap);
      const cur = item.i;
      if (item.c > dist[cur] || (item.c === dist[cur] && (item.h > hops[cur] || (item.h === hops[cur] && item.g > bias[cur])))) continue;
      if (cur === gIdx) break;
      const cx = cur % width;
      const cy = Math.floor(cur / width);
      const step = paceCost(pace, cur);
      const nextCost = dist[cur] + step;
      const nextHops = hops[cur] + 1;
      const soFar = bias[cur];
      const parity = cy & 1;
      const dxs = NEIGHBOR_DX[parity];
      const dys = NEIGHBOR_DY[parity];
      for (let i = 0; i < 6; i += 1) {
        const nx = cx + dxs[i];
        const ny = cy + dys[i];
        if (!marchableCell(map, nx, ny)) continue;
        const nIdx = ny * width + nx;
        if (nIdx !== gIdx && blocked[nIdx]) continue;
        const nextDev = soFar + lineDeviation(oq, orow, gq, gr, nx, ny);
        const oldCost = dist[nIdx];
        const oldHops = hops[nIdx];
        const oldDev = bias[nIdx];
        const better = nextCost < oldCost
          || (nextCost === oldCost && (nextHops < oldHops || (nextHops === oldHops && nextDev < oldDev)));
        if (!better) continue;
        dist[nIdx] = nextCost;
        hops[nIdx] = nextHops;
        bias[nIdx] = nextDev;
        from[nIdx] = cur;
        heapPush(heap, { c: nextCost, h: nextHops, g: nextDev, i: nIdx });
      }
    }

    if (from[gIdx] === -1) return null;
    const raw = [];
    let cur = gIdx;
    while (cur !== sIdx) {
      raw.push({ x: cur % width, y: Math.floor(cur / width) });
      cur = from[cur];
      if (cur === -1) return null;
    }
    raw.push({ x: start.x, y: start.y });
    raw.reverse();
    return raw.length >= 2 ? raw : null;
  } finally {
    if (release) pathBufBusy = false;
  }
}

function cityIndexAt(map, x, y) {
  if (!map || !Array.isArray(map.grid)) return -1;
  const row = map.grid[y];
  if (!row) return -1;
  return api.tileIndexOfCode(api.tileCodeAt(row, x));
}

function pathSuffix(path, cell) {
  if (!path || !cell) return null;
  for (let i = 0; i < path.length; i += 1) {
    if (path[i] && path[i].x === cell.x && path[i].y === cell.y) return path.slice(i);
  }
  return null;
}

/** 路线穿过不存在的格子、非城池格子、核心点，或两格不相邻时，按当前最短路径重算。 */
function marchRouteBlocked(map, path) {
  if (!path || path.length < 2) return false;
  for (let i = 0; i < path.length; i += 1) {
    const cell = path[i];
    if (!cell || !marchableCell(map, cell.x, cell.y)) return true;
    if (i > 0 && hexDistance(path[i - 1], cell) !== 1) return true;
    if (i > 0 && i < path.length - 1 && isCityCoreCell(map, cell)) return true;
    if (i > 0 && i < path.length - 1 && blocksMarch(cellAttrAt(map.cellAttrs, cell.x, cell.y))) return true;
  }
  return false;
}

function repairMarchesOntoCities(now) {
  const map = api.roomMap();
  if (!map) return false;
  let changed = false;
  for (const march of state.marches.values()) {
    if (!march || march.status === 'fighting' || march.seizeHold) continue;
    const path = pathOfMarch(march);
    if (!path.length) continue;
    const blocked = marchRouteBlocked(map, path);
    const here = marchCellAt(march, now);
    let hereIndex = -1;
    if (here) {
      for (let i = path.length - 1; i >= 0; i -= 1) {
        if (path[i].x === here.x && path[i].y === here.y) {
          hereIndex = i;
          break;
        }
      }
    }
    let start = here && marchableCell(map, here.x, here.y) ? { x: here.x, y: here.y } : null;
    if (!start) {
      for (let i = hereIndex; i >= 0; i -= 1) {
        if (path[i] && marchableCell(map, path[i].x, path[i].y)) {
          start = { x: path[i].x, y: path[i].y };
          break;
        }
      }
    }
    if (!start) {
      for (let i = Math.max(0, hereIndex + 1); i < path.length; i += 1) {
        if (path[i] && marchableCell(map, path[i].x, path[i].y)) {
          start = { x: path[i].x, y: path[i].y };
          break;
        }
      }
    }
    const endCell = path[path.length - 1];
    const goal = endCell && marchableCell(map, endCell.x, endCell.y) ? { x: endCell.x, y: endCell.y } : null;
    if (!start) continue;
    if (!blocked && (march.status === 'garrison' || !goal || (start.x === goal.x && start.y === goal.y))) continue;
    if (blocked && goal && start.x === goal.x && start.y === goal.y && march.status !== 'garrison') {
      if (march.status === 'returning') march.returnPath = [start];
      else {
        march.path = [start];
        march.from = start;
        march.target = start;
      }
      march.arriveAt = Math.min(Number(march.arriveAt) || now, now);
      bumpMarchStruct(march);
      changed = true;
      continue;
    }
    if (blocked && (march.status === 'garrison' || !goal)) {
      march.path = [start];
      march.returnPath = null;
      march.from = start;
      march.target = start;
      march.status = 'garrison';
      clearParkedTrail(march);
      bumpMarchStruct(march);
      changed = true;
      continue;
    }
    const paceMode = march.status === 'returning' ? returnSpeedMode(march.returnReason) : 'attack';
    const pace = marchPace(map, march.uid, march.originCityId || marchOriginCityId(march), paceMode);
    const next = shortestPath(map, start, goal, pace);
    // 已经在走的路如果更慢，改走耗时更短的路。耗时相同则保持原路，避免每拍重置计时。
    const suffix = pathSuffix(path, start);
    if (!blocked && (!next || !suffix || pathPaceMs(next, pace) >= pathPaceMs(suffix, pace))) continue;
    if (!next || next.length < 2) {
      if (!blocked) continue;
      march.path = [start];
      march.returnPath = null;
      march.from = start;
      march.target = start;
      march.status = 'garrison';
      clearParkedTrail(march);
      bumpMarchStruct(march);
      changed = true;
      continue;
    }
    if (march.status === 'returning') march.returnPath = next;
    else {
      march.returnPath = null;
      march.path = next;
      march.from = next[0];
      march.target = next[next.length - 1];
    }
    bumpMarchStruct(march);
    stampMarchTiming(march, next, now, carriedMarchSpeed(march));
    changed = true;
  }
  return changed;
}

function cityOwnerOf(cityId) {
  if (!cityId) return null;
  const uid = state.cityOwners.get(cityId);
  if (!uid) return null;
  return api.roundPlayerList().find((p) => Number(p.uid) === Number(uid)) || api.participantObject(Number(uid)) || api.participantObject(uid);
}

function roundPlayerByUid(uid) {
  if (uid === undefined || uid === null || uid === '') return null;
  const listed = typeof api.roundPlayerList === 'function'
    ? api.roundPlayerList().find((p) => p && Number(p.uid) === Number(uid))
    : null;
  if (listed) return listed;
  if (typeof api.participantObject !== 'function') return null;
  return api.participantObject(Number(uid)) || api.participantObject(uid) || null;
}

/** 堡垒没有守军，守方就是这座城的城主。交战图标靠玩家编号画头像。 */
function fortressDefenderIdentity(cityId, fallbackUid) {
  const owned = state.cityOwners.get(String(cityId || ''));
  const uid = owned === undefined || owned === null || owned === '' ? fallbackUid : owned;
  const owner = roundPlayerByUid(uid);
  if (!owner || !owner.id) return { uid: uid || null, id: '', name: '堡垒' };
  return { uid: owner.uid, id: owner.id, name: owner.name || '守方' };
}

function cityCore(map, city) {
  if (!city) return null;
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return { x: city.x, y: city.y };
  const index = map.cities.findIndex((c) => c && c.id === city.id);
  const code = api.cityTileChar(index);
  for (let y = 0; y < map.height; y++) {
    const row = map.grid[y] || '';
    for (let x = 0; x < map.width; x++) {
      if (api.tileCodeAt(row, x) === code) return { x, y };
    }
  }
  return null;
}

function pathOfMarch(march) {
  if (march.status === 'returning') {
    if (Array.isArray(march.returnPath) && march.returnPath.length) return march.returnPath;
    return Array.isArray(march.path) ? [...march.path].reverse() : [];
  }
  return Array.isArray(march.path) ? march.path : [];
}

function marchHop(a, b) {
  const distance = hexDistance(a, b);
  if (!Number.isFinite(distance) || distance < 1) return 1;
  return distance;
}

function marchSpan(path) {
  let total = 0;
  for (let i = 1; i < path.length; i += 1) total += marchHop(path[i - 1], path[i]);
  return total;
}

function marchIndexAtProgress(path, progress, weights) {
  if (!path.length) return 0;
  if (path.length === 1) return 0;
  const hops = [];
  for (let i = 1; i < path.length; i += 1) {
    const weight = weights && Number(weights[i - 1]);
    hops.push(Number.isFinite(weight) && weight > 0 ? weight : marchHop(path[i - 1], path[i]));
  }
  const total = hops.reduce((sum, hop) => sum + hop, 0);
  if (total <= 0) return 0;
  let remain = Math.max(0, Math.min(1, progress)) * total;
  for (let i = 0; i < hops.length; i += 1) {
    if (remain < hops[i]) return i;
    remain -= hops[i];
  }
  return path.length - 1;
}

function marchStepWeights(march, path) {
  const stored = march && Array.isArray(march.stepMs) ? march.stepMs : null;
  if (stored && stored.length === Math.max(0, path.length - 1)) {
    return stored.map((ms) => Math.max(1, Number(ms) || 1));
  }
  return null;
}

function normalizeMarchClock(march, now) {
  if (!march || march.distanceTimed) return false;
  if (march.status !== 'marching' && march.status !== 'returning') return false;
  const path = pathOfMarch(march);
  if (path.length < 2) return false;
  const span = marchSpan(path);
  const nominal = path.length - 1;
  march.distanceTimed = true;
  if (span === nominal) return false;
  const startAt = Number(march.startAt) || now;
  const arriveAt = Number(march.arriveAt) || startAt;
  const duration = Math.max(1, arriveAt - startAt);
  const progress = Math.max(0, Math.min(1, (now - startAt) / duration));
  const oldExact = progress * nominal;
  let consumed = 0;
  let acc = 0;
  for (let i = 1; i < path.length; i += 1) {
    const hop = marchHop(path[i - 1], path[i]);
    if (oldExact <= i) {
      const local = Math.max(0, Math.min(1, oldExact - (i - 1)));
      consumed = acc + hop * local;
      break;
    }
    acc += hop;
    consumed = acc;
  }
  const speed = Math.max(1, Number(march.speedMs) || marchTileMs());
  const remain = Math.max(0, span - consumed);
  march.startAt = now - Math.round(consumed * speed);
  bumpMarchStruct(march);
  march.arriveAt = now + Math.round(remain * speed);
  bumpMarchStruct(march);
  march.travelMs = Math.round(span * speed);
  return true;
}

function marchCellAt(march, now) {
  const path = pathOfMarch(march);
  if (!path.length) return march.from || null;
  if (path.length === 1) return path[0];
  const stateAt = marchHopState(march, now);
  return stateAt.path[stateAt.index] || path[0];
}

function bridgeFactionKey(uid) {
  const root = typeof api.factionRootUid === 'function' ? api.factionRootUid(uid) : uid;
  return `f:${root}`;
}

function bridgeCityIdAt(cell) {
  const map = api.roomMap();
  if (!map || !cell) return '';
  const index = cityIndexAt(map, cell.x, cell.y);
  const city = index >= 0 && map.cities ? map.cities[index] : null;
  return city && city.id ? String(city.id) : '';
}

function bridgeWindowsFor(march) {
  const globals = typeof api.lordBridgeWindows === 'function' ? api.lordBridgeWindows() : [];
  const holds = march && march.bridgeHolds;
  if ((!holds || !holds.length) && (!globals || !globals.length)) return [];
  return mergeBridgeWindows(holds, globals);
}

function bridgeDelayApplies(march) {
  const windows = bridgeWindowsFor(march);
  if (!windows.length) return false;
  return bridgeTouches(pathOfMarch(march), windows, bridgeCityIdAt, bridgeFactionKey(march.uid));
}

function bridgeSim(march, now) {
  const path = pathOfMarch(march);
  return bridgeHopState(
    path,
    march.stepMs,
    Number(march.startAt) || 0,
    now,
    bridgeWindowsFor(march),
    bridgeCityIdAt,
    bridgeFactionKey(march.uid),
  );
}

/** 到点后把减速窗记在还要经过这座城的部队上。不改路线，也不重算每格耗时。 */
function absorbExpiredBridges(now) {
  if (typeof api.takeExpiredLordBridges !== 'function') return false;
  const expired = api.takeExpiredLordBridges(now);
  if (!expired || !expired.length) return false;
  for (const march of state.marches.values()) {
    if (!march || (march.status !== 'marching' && march.status !== 'returning')) continue;
    const path = pathOfMarch(march);
    const faction = bridgeFactionKey(march.uid);
    const start = Number(march.startAt) || 0;
    if (!Array.isArray(march.bridgeHolds)) march.bridgeHolds = [];
    let added = false;
    for (const row of expired) {
      if (!(Number(row.until) > start) || row.factionKey === faction) continue;
      if (!path.some((cell) => bridgeCityIdAt(cell) === String(row.cityId))) continue;
      const dup = march.bridgeHolds.some((hold) => (
        hold
        && String(hold.cityId) === String(row.cityId)
        && Number(hold.from) === Number(row.from)
        && Number(hold.until) === Number(row.until)
        && hold.factionKey === row.factionKey
      ));
      if (dup) continue;
      march.bridgeHolds.push(row);
      added = true;
    }
    if (!added) continue;
    bumpMarchStruct(march);
  }
  return true;
}

function marchArrivalDue(march, now) {
  if (!bridgeDelayApplies(march)) return now >= (Number(march.arriveAt) || 0);
  return bridgeSim(march, now).done;
}

/** 当前落在路径的哪一格，以及这一跳已经走了多少（0 刚离开本格，1 到达下一格）。据水断桥只停时间，不改这条路径。 */
function marchHopState(march, now) {
  const path = pathOfMarch(march);
  if (path.length <= 1) return { path, index: 0, local: 0 };
  if (bridgeDelayApplies(march)) {
    const sim = bridgeSim(march, now);
    return { path, index: sim.done ? path.length - 1 : sim.index, local: sim.done ? 1 : sim.local };
  }
  const weights = marchStepWeights(march, path);
  const startAt = Number(march.startAt) || 0;
  const arriveAt = Number(march.arriveAt) || startAt;
  const progress = Math.max(0, Math.min(1, (now - startAt) / Math.max(1, arriveAt - startAt)));
  const hops = [];
  for (let i = 1; i < path.length; i += 1) {
    const weight = weights && Number(weights[i - 1]);
    hops.push(Number.isFinite(weight) && weight > 0 ? weight : marchHop(path[i - 1], path[i]));
  }
  const total = hops.reduce((sum, hop) => sum + hop, 0);
  if (total <= 0) return { path, index: 0, local: 0 };
  let remain = Math.max(0, Math.min(1, progress)) * total;
  for (let i = 0; i < hops.length; i += 1) {
    if (remain < hops[i]) return { path, index: i, local: remain / hops[i] };
    remain -= hops[i];
  }
  return { path, index: path.length - 1, local: 1 };
}

/** 把这支部队当前落在哪一格记到部队自己身上。行军按路径进度，驻军和交战停在目标格。 */
function retainMarchPlace(march, now) {
  if (!march) return null;
  let hopIndex = 0;
  let hopLocal = 0;
  let cell = null;
  if (march.status === 'garrison' || march.status === 'fighting') {
    cell = march.target || march.from || null;
  } else if (march.status === 'marching' || march.status === 'returning') {
    const hop = marchHopState(march, now);
    hopIndex = hop.index;
    hopLocal = hop.local;
    cell = hop.path[hopIndex] || hop.path[0] || null;
  } else {
    cell = march.cell || march.from || march.target || null;
  }
  if (!cell || !Number.isInteger(cell.x) || !Number.isInteger(cell.y)) return null;
  march.cell = { x: cell.x, y: cell.y };
  march.hopIndex = hopIndex;
  march.hopLocal = hopLocal;
  march.placeAt = now;
  return `${cell.x},${cell.y}|${hopIndex}|${hopLocal.toFixed(4)}|${march.status || ''}`;
}

/** 位置变了才下发。整包 march-state 里也会带上同一份格子。 */
function broadcastMarchPlaces(now) {
  const places = [];
  const seen = new Set();
  for (const march of state.marches.values()) {
    if (!march || !march.id) continue;
    seen.add(march.id);
    const stamp = retainMarchPlace(march, now);
    if (!stamp || marchBroadcastCache.places.get(march.id) === stamp) continue;
    marchBroadcastCache.places.set(march.id, stamp);
    places.push({
      id: march.id,
      x: march.cell.x,
      y: march.cell.y,
      hopIndex: march.hopIndex,
      hopLocal: march.hopLocal,
      placeAt: march.placeAt,
    });
  }
  for (const id of marchBroadcastCache.places.keys()) {
    if (!seen.has(id)) marchBroadcastCache.places.delete(id);
  }
  if (!places.length) return;
  broadcast({ t: 'march-place', serverNow: now, places });
}

function hexDistance(a, b) {
  if (!a || !b) return Infinity;
  const aq = a.x - (a.y - (a.y & 1)) / 2;
  const ar = a.y;
  const as = -aq - ar;
  const bq = b.x - (b.y - (b.y & 1)) / 2;
  const br = b.y;
  const bs = -bq - br;
  return Math.max(Math.abs(aq - bq), Math.abs(ar - br), Math.abs(as - bs));
}

function cityTroopsOfPlayer(uid) {
  return api.playerCityStockTotal(uid, 'troops');
}

/** 可征召兵力：城池守军，加上还没被征召、也不在交战中的驻军。 */
function conscriptableTroopsOf(uid) {
  let total = Math.max(0, Math.round(cityTroopsOfPlayer(uid)));
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(uid)) continue;
    if (march.status !== 'garrison' || march.battleId || march.seizeHold) continue;
    if (conscriptedMarch(march)) continue;
    total += Math.max(0, Math.floor(Number(march.troops) || 0));
  }
  return total;
}

function clampRaidPercent(value, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.max(0, Math.min(100, n));
}

function raidConfigValue(key) {
  const cfg = api.cfg() || {};
  const value = cfg[key];
  return value === undefined || value === null || value === '' ? undefined : value;
}

function raidMoneyPercent() {
  const direct = raidConfigValue('raidMoneyPercent');
  return clampRaidPercent(direct !== undefined ? direct : raidConfigValue('raidPercent'), 40);
}

function raidFoodPercent() {
  const direct = raidConfigValue('raidFoodPercent');
  if (direct !== undefined) return clampRaidPercent(direct, 40);
  return raidMoneyPercent();
}

function raidDemolishFlag(key) {
  const cfg = api.cfg() || {};
  const value = cfg[key];
  if (value !== undefined && value !== null && value !== '') return value === true;
  const splitKnown = raidConfigValue('raidDemolishInnerBuildings') !== undefined
    || raidConfigValue('raidDemolishOuterBuildings') !== undefined;
  if (splitKnown) return false;
  return cfg.raidDemolishBuildings === true;
}

function raidDemolishInnerBuildings() {
  return raidDemolishFlag('raidDemolishInnerBuildings');
}

function raidDemolishOuterBuildings() {
  return raidDemolishFlag('raidDemolishOuterBuildings');
}

function raidDemolishBuildings() {
  return raidDemolishInnerBuildings() && raidDemolishOuterBuildings();
}

function raidLootPercent() {
  return raidMoneyPercent();
}

function raidHonorCost() {
  const n = Math.round(Number(api.cfg().raidHonorCost));
  if (!Number.isFinite(n)) return 10;
  return Math.max(0, Math.min(9999, n));
}

function lootCityStock(cityId, key, percent) {
  const stock = api.cityStockOf(cityId);
  const have = Math.max(0, Math.floor(Number(stock[key]) || 0));
  const rate = Math.max(0, Math.min(100, Number(percent) || 0));
  const amount = Math.floor(have * rate / 100);
  if (amount <= 0) return 0;
  stock[key] = have - amount;
  return amount;
}

function lootNeutralStock(cityId, key, percent) {
  const neutral = state.neutralCities.get(String(cityId || ''));
  if (!neutral || (key !== 'money' && key !== 'food')) return 0;
  const have = Math.max(0, Math.floor(Number(neutral[key]) || 0));
  const rate = Math.max(0, Math.min(100, Number(percent) || 0));
  const amount = Math.floor(have * rate / 100);
  if (amount <= 0) return 0;
  neutral[key] = have - amount;
  return amount;
}

function addTroopsToPlayer(uid, amount, unitType = 'infantry') {
  const delta = Math.round(Number(amount) || 0);
  if (!delta) return;
  const kind = unitTypeOf(unitType) || 'infantry';
  // 直接调整城池库存；玩家总兵力另会汇总行军/驻军，避免通过资源视图重复计算。
  if (kind === 'infantry') {
    api.applyCityStockDelta(uid, 'troops', delta);
    return;
  }
  const order = api.playerCityStockOrder(uid);
  if (!order.length) return;
  if (delta > 0) {
    api.addCityTroopKind(order[0], kind, delta);
    return;
  }
  let need = -delta;
  for (const cityId of order) {
    if (need <= 0) break;
    const have = api.troopCountsOfCity(cityId)[kind] || 0;
    const take = Math.min(have, need);
    if (take <= 0) continue;
    api.addCityTroopKind(cityId, kind, -take);
    need -= take;
  }
}

function cityDefenderTroopsAt(battle, defenderTroops) {
  const total = Math.max(0, Math.round(Number(defenderTroops) || 0));
  const supportTotal = Math.max(0, Number(battle && battle.supportTotal) || 0);
  if (supportTotal <= 0 || total <= 0) return total;
  const base = Math.max(1, Number(battle.supportBase) || 1);
  return Math.min(total, Math.floor((total * base) / (base + supportTotal)));
}

function beginReturn(march, troops, now, reason) {
  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (!count) {
    state.marches.delete(march.id);
    return;
  }
  const speedMs = carriedMarchSpeed(march);
  const path = Array.isArray(march.path) ? march.path : [];
  // 返程从「当前所在格子」走耗时最短的路回出生核心格（追击路线会随时间重算，不能直接反转整条 path）
  const current = marchCellAt(march, now) || march.from || path[0];
  const home = march.home || path[0];
  const map = api.roomMap();
  const taggedEarly = reason || '';
  let returnPath = map && current && home
    ? pacedPath(map, current, home, march.uid, march.originCityId || marchOriginCityId(march), returnSpeedMode(taggedEarly))
    : null;
  if (!returnPath || !returnPath.length) {
    returnPath = path.slice(0, Math.max(1, path.length)).reverse();
  }
  const steps = Math.max(0, returnPath.length - 1);
  const tagged = reason || '';
  if (tagged === 'capture') {
    const taken = String(march.targetCityId || march.capturedCityId || '');
    if (taken) march.capturedCityId = taken;
  }
  march.returnPath = returnPath;
  bumpMarchStruct(march);
  march.returnSteps = steps;
  march.returnReason = tagged;
  march.troops = count;
  march.status = 'returning';
  march.seizeHold = false;
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.chaseTargetId = '';
  bumpMarchStruct(march);
  stampMarchTiming(march, returnPath, now, speedMs, { mode: returnSpeedMode(tagged) });
}

/** 城破后部队留在城下：核心格是城本身，不能当驻军格。 */
function cityFootCell(map, cell) {
  if (!map || !cell || !isCityCoreCell(map, cell)) return cell || null;
  const index = cityIndexAt(map, cell.x, cell.y);
  const parity = cell.y & 1;
  const dxs = [
    [1, -1, 0, -1, 0, -1],
    [1, -1, 0, 1, 0, 1],
  ][parity];
  const dys = [
    [0, 0, -1, -1, 1, 1],
    [0, 0, -1, -1, 1, 1],
  ][parity];
  for (let i = 0; i < 6; i += 1) {
    const x = cell.x + dxs[i];
    const y = cell.y + dys[i];
    if (x < 0 || y < 0 || x >= map.width || y >= map.height) continue;
    if (cityIndexAt(map, x, y) === index) return { x, y };
  }
  for (let y = 0; y < map.height; y += 1) {
    for (let x = 0; x < map.width; x += 1) {
      if (x === cell.x && y === cell.y) continue;
      if (cityIndexAt(map, x, y) === index) return { x, y };
    }
  }
  return null;
}

function holdAttackerForSeize(march, troops, cell) {
  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (!march) return;
  if (!count) {
    state.marches.delete(march.id);
    return;
  }
  const map = api.roomMap();
  const here = cityFootCell(map, cell || march.target || march.from);
  march.troops = count;
  march.status = 'garrison';
  bumpMarchStruct(march);
  march.seizeHold = true;
  march.battleId = '';
  bumpMarchStruct(march);
  march.returnReason = '';
  march.returnPath = [];
  clearParkedTrail(march);
  bumpMarchStruct(march);
  march.returnSteps = 0;
  if (here) {
    const spot = { x: here.x, y: here.y };
    march.target = spot;
    bumpMarchStruct(march);
    march.from = spot;
    bumpMarchStruct(march);
    march.path = [spot];
    bumpMarchStruct(march);
  }
}

function parkSeizeRemainderAtOrigin(offer) {
  const left = Math.max(0, Math.floor(Number(offer && offer.returnedTroops) || 0));
  const from = String((offer && offer.returnCityId) || '');
  const home = String((offer && offer.originCityId) || '');
  if (!offer || !left || !from || !home || from === home) return 0;
  const moved = Math.min(left, api.troopsOfCity(from));
  if (moved <= 0) return 0;
  api.addCityStock(from, 'troops', -moved);
  if (Number(state.cityOwners.get(home)) === Number(offer.attackerUid)) api.addCityStock(home, 'troops', moved);
  else addTroopsToPlayer(offer.attackerUid, moved);
  offer.returnedTroops = Math.max(0, left - moved);
  return moved;
}

function releaseSeizeHold(offer) {
  if (!offer) return 0;
  const bits = [];
  let total = 0;
  const ids = new Set(seizeMarchIds(offer));
  for (const id of offer.waitingReturnMarchIds || []) ids.add(id);
  for (const march of state.marches.values()) {
    if (march && march.seizeOfferId === offer.id) ids.add(march.id);
  }
  for (const id of ids) {
    const march = state.marches.get(id);
    if (!march || march.seizeOfferId !== offer.id) continue;
    const left = Math.max(0, Math.round(Number(march.troops) || 0));
    march.seizeOfferId = '';
    march.seizeHold = false;
    if (left <= 0) {
      state.marches.delete(march.id);
      continue;
    }
    beginReturn(march, left, Date.now(), 'capture');
    total += left;
    bits.push(`「${march.homeCityName || '触发城池'}」${left}`);
  }
  if (bits.length) {
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `占领窗口已关闭，胜利方剩余 ${total} 兵开始回城：${bits.join('、')}`,
    });
    broadcastMarchState();
  }
  if (offer.canVassal === false && typeof api.recallNonGarrisonInbound === 'function') {
    api.recallNonGarrisonInbound(offer.cityId, offer.cityName, offer.attackerUid, Date.now(), 'close');
  }
  return total;
}

function seizeChoicePending(battle) {
  if (!battle || battle.field || battle.encounter) return false;
  if (battle.neutral) return true;
  const defender = battle.defender;
  if (!defender || !defender.uid || !battle.cityId) return false;
  return !api.captureAllowsVassal(api.relationProfile(defender.uid), battle.cityId);
}

function marchFromOwnCity(march, uid) {
  if (!march || !uid || Number(march.uid) !== Number(uid)) return false;
  if (march.forLord || march.vassalOrderId) return false;
  if (march.claimUid && Number(march.claimUid) !== Number(march.uid)) return false;
  const origin = marchOriginCityId(march);
  if (!origin || Number(state.cityOwners.get(origin)) !== Number(uid)) return false;
  if (!api.ownedCityIdsOf(uid).map(String).includes(String(origin))) return false;
  const map = api.roomMap();
  const city = map && map.cities && map.cities.find((item) => item && String(item.id) === String(origin));
  const core = city && cityCore(map, city);
  const start = (Array.isArray(march.path) && march.path[0]) || march.from;
  // 城破后部队被改放到城脚，起点不再是核心，仍算从自己的城出发。
  if (march.seizeHold) return true;
  if (core && start && !sameCell(core, start)) return false;
  return true;
}

function seizeMarchIds(offer) {
  const ids = offer && Array.isArray(offer.garrisonMarchIds) && offer.garrisonMarchIds.length
    ? offer.garrisonMarchIds.slice()
    : (offer && offer.attackerMarchId ? [offer.attackerMarchId] : []);
  const main = offer ? api.mainCityIdOf(offer.attackerUid) : '';
  ids.sort((a, b) => {
    const left = state.marches.get(a);
    const right = state.marches.get(b);
    const leftMain = left && String(marchOriginCityId(left)) === String(main);
    const rightMain = right && String(marchOriginCityId(right)) === String(main);
    if (leftMain !== rightMain) return leftMain ? -1 : 1;
    return String(a).localeCompare(String(b));
  });
  return ids;
}

function carriedMarchSpeed(march) {
  const base = Number(march && march.baseSpeedMs);
  if (Number.isFinite(base) && base > 0) return Math.max(1, Math.round(base));
  return Math.max(1, Math.round(Number(march && march.speedMs) || marchTileMs()));
}

function barracksEffectPercent(uid, field, cityId = '', unitType = '') {
  if (typeof api.relationProfile !== 'function' || typeof api.roomBuildings !== 'function' || typeof api.buildingsOfCity !== 'function') return 0;
  const profile = api.relationProfile(uid);
  if (!profile) return 0;
  const type = unitTypeOf(unitType) || 'infantry';
  const buildingId = BARRACKS_OF_TYPE[type];
  const def = api.roomBuildings().find((item) => item && item.id === buildingId);
  const each = Math.max(0, Math.min(100, Math.round(Number(def && def[field]) || 0)));
  if (!each) return 0;
  const cities = cityId
    ? [String(cityId)]
    : (typeof api.ownedCityIdsOf === 'function' ? api.ownedCityIdsOf(uid) : []);
  let count = 0;
  for (const id of cities) {
    for (const entry of api.buildingsOfCity(profile, id)) {
      if (api.buildingIdOf(entry) === buildingId) count += 1;
    }
  }
  return Math.min(100, each * count);
}

function barracksMarchBonusPercent(uid, cityId, unitType) {
  return barracksEffectPercent(uid, 'marchSpeedBonus', cityId, unitType);
}

function marchTimeScale(uid, cityId, unitType) {
  const bonus = barracksMarchBonusPercent(uid, cityId, unitType);
  if (bonus <= 0) return 1;
  return 1 / (1 + bonus / 100);
}

function marchTileMs(source) {
  const row = source && typeof source === 'object' ? source : api.cfg();
  if (row.marchMsPerTile !== undefined && row.marchMsPerTile !== null && row.marchMsPerTile !== '') {
    const n = Math.round(Number(row.marchMsPerTile));
    if (Number.isFinite(n) && n > 0) return Math.min(60000, Math.max(1, n));
  }
  const seconds = Number(row.marchSecondsPerTile);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(60000, Math.max(1, Math.round(seconds * 1000)));
  return 1000;
}

function marchInsideMs(source) {
  const row = source && typeof source === 'object' ? source : api.cfg();
  if (row.marchInsideMsPerTile !== undefined && row.marchInsideMsPerTile !== null && row.marchInsideMsPerTile !== '') {
    const n = Math.round(Number(row.marchInsideMsPerTile));
    if (Number.isFinite(n) && n > 0) return Math.min(60000, Math.max(1, n));
  }
  const outside = marchTileMs(row);
  const bonus = Math.round(Number(row.ownCityMarchBonusPercent));
  if (Number.isFinite(bonus) && bonus > 0) {
    return Math.min(60000, Math.max(1, Math.round(outside / (1 + Math.min(300, bonus) / 100))));
  }
  return outside;
}

function vassalInfoOf(uid) {
  if (!state.vassalInfo || uid === undefined || uid === null || uid === '') return null;
  return state.vassalInfo.get(uid) || state.vassalInfo.get(Number(uid)) || state.vassalInfo.get(String(uid)) || null;
}

/** 这座城给该玩家城内速度：自己的城，自己内阁成员的城，或自己作为内阁成员时领主的城。 */
function cityGrantsInsideSpeed(uid, cityId) {
  const owner = cityOwnerOf(cityId);
  if (!owner || uid === undefined || uid === null || uid === '') return false;
  if (Number(owner.uid) === Number(uid)) return true;
  const ownerInfo = vassalInfoOf(owner.uid);
  if (ownerInfo && ownerInfo.cabinet === true && Number(ownerInfo.lordUid) === Number(uid)) return true;
  const selfInfo = vassalInfoOf(uid);
  return !!(selfInfo && selfInfo.cabinet === true && Number(selfInfo.lordUid) === Number(owner.uid));
}

function markInsideSpeedTiles(map, uid, fast) {
  const cities = Array.isArray(map.cities) ? map.cities : [];
  const width = map.width || 0;
  const height = map.height || 0;
  const allowed = new Uint8Array(cities.length);
  for (let i = 0; i < cities.length; i += 1) {
    const city = cities[i];
    if (city && cityGrantsInsideSpeed(uid, city.id)) allowed[i] = 1;
  }
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const index = cityIndexAt(map, x, y);
      if (index >= 0 && index < allowed.length && allowed[index]) fast[y * width + x] = 1;
    }
  }
}

function cellInTroopCity(cell, uid) {
  if (!cell || !uid) return false;
  const map = api.roomMap();
  const index = cityIndexAt(map, cell.x, cell.y);
  if (index < 0) return false;
  const city = map.cities && map.cities[index];
  return !!(city && cityGrantsInsideSpeed(uid, city.id));
}

function marchTiming(path, uid, baseMs, originCityId, options = {}) {
  const scale = marchTimeScale(uid, originCityId, options.unitType);
  const rawConfigured = marchTileMs();
  const rawOutside = Math.max(1, Math.round(Number(baseMs) || rawConfigured));
  const outside = Math.max(1, Math.round(rawOutside * scale));
  const ratio = rawConfigured > 0 ? rawOutside / rawConfigured : 1;
  const inside = Math.max(1, Math.round(marchInsideMs() * scale * ratio));
  const mode = options.mode || 'attack';
  const stepMs = [];
  let duration = 0;
  if (Array.isArray(path)) {
    for (let i = 1; i < path.length; i += 1) {
      const hop = marchHop(path[i - 1], path[i]);
      const inZone = mode === 'inside' ? true : cellInTroopCity(path[i - 1], uid);
      const lordScale = typeof api.lordMarchHopScale === 'function' ? api.lordMarchHopScale(uid, path[i - 1]) : 1;
      const scale = Number.isFinite(lordScale) && lordScale > 0 ? lordScale : 1e6;
      const ms = Math.max(1, Math.round((hopUsesInsideSpeed(mode, inZone) ? inside : outside) * hop * scale));
      stepMs.push(ms);
      duration += ms;
    }
  }
  return { speedMs: outside, stepMs, duration };
}

function cityIdsOwnedBy(uid) {
  const ids = new Set();
  if (!state.cityOwners || uid === undefined || uid === null || uid === '') return ids;
  for (const [cityId, owner] of state.cityOwners) {
    if (Number(owner) === Number(uid)) ids.add(String(cityId));
  }
  return ids;
}

function cellCityId(map, cell) {
  if (!map || !cell) return '';
  const index = cityIndexAt(map, cell.x, cell.y);
  if (index < 0) return '';
  const city = map.cities && map.cities[index];
  return city && city.id ? String(city.id) : '';
}

function pathTouchesCityIds(map, path, cityIds) {
  if (!path || !cityIds || !cityIds.size) return false;
  for (const cell of path) {
    if (cell && cityIds.has(cellCityId(map, cell))) return true;
  }
  return false;
}

function samePath(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (!sameCell(a[i], b[i])) return false;
  }
  return true;
}

function remainingFullStepMs(march, path, startIndex) {
  const steps = Array.isArray(march && march.stepMs) ? march.stepMs : null;
  if (!steps || !path || steps.length !== Math.max(0, path.length - 1)) return -1;
  let total = 0;
  for (let i = Math.max(0, startIndex); i < path.length - 1; i += 1) {
    total += Math.round(Number(steps[i]) || 0);
  }
  return total;
}

function retuneMarchesThroughCities(marchUid, cityIds) {
  const map = api.roomMap();
  if (!map || !cityIds || !cityIds.size || marchUid === undefined || marchUid === null || marchUid === '') return false;
  const now = Date.now();
  let changed = false;
  for (const march of [...state.marches.values()]) {
    if (!march || Number(march.uid) !== Number(marchUid)) continue;
    if (march.status !== 'marching' && march.status !== 'returning') continue;
    const path = pathOfMarch(march);
    if (path.length < 2) continue;
    const cell = marchCellAt(march, now) || path[0];
    if (!cell) continue;
    const index = path.findIndex((item) => sameCell(item, cell));
    const rest = index >= 0 ? path.slice(index) : path;
    if (rest.length < 2 || !pathTouchesCityIds(map, rest, cityIds)) continue;
    const mode = march.status === 'returning' ? returnSpeedMode(march.returnReason) : 'attack';
    if (mode === 'inside') continue;
    const origin = march.originCityId || marchOriginCityId(march);
    const pace = marchPace(map, march.uid, origin, mode);
    const goal = rest[rest.length - 1];
    const next = goal && cellExists(map, goal.x, goal.y)
      ? shortestPath(map, { x: cell.x, y: cell.y }, { x: goal.x, y: goal.y }, pace)
      : null;
    const route = next && next.length >= 2 ? next : rest;
    const timing = marchTiming(route, march.uid, carriedMarchSpeed(march), origin, { mode, unitType: march.unitType });
    const oldDuration = remainingFullStepMs(march, path, index >= 0 ? index : 0);
    if (samePath(route, rest) && timing.duration === oldDuration) continue;
    appendMarchTrail(march, traveledSegment(march, now, cell));
    if (march.status === 'returning') march.returnPath = route;
    else {
      march.returnPath = null;
      march.path = route;
      march.from = { x: route[0].x, y: route[0].y };
      march.target = { x: route[route.length - 1].x, y: route[route.length - 1].y };
    }
    bumpMarchStruct(march);
    stampMarchTiming(march, route, now, carriedMarchSpeed(march), { mode });
    changed = true;
  }
  return changed;
}

/**
 * 内阁身份变化后，重算两边还要经过对方城池的部队。
 * 领主部队经过内阁成员的城，内阁成员部队经过领主的城。路线不变时也重写每格耗时。
 */
function refreshMarchesThroughOwner(ownerUid, lordUid) {
  if (lordUid === undefined || lordUid === null || lordUid === '') return false;
  let changed = retuneMarchesThroughCities(lordUid, cityIdsOwnedBy(ownerUid));
  if (Number(ownerUid) !== Number(lordUid)) {
    changed = retuneMarchesThroughCities(ownerUid, cityIdsOwnedBy(lordUid)) || changed;
  }
  if (changed) broadcastMarchState();
  return changed;
}

function restampLiveMarches() {
  const now = Date.now();
  let changed = false;
  for (const march of [...state.marches.values()]) {
    if (!march || (march.status !== 'marching' && march.status !== 'returning')) continue;
    const path = pathOfMarch(march);
    const cell = marchCellAt(march, now) || path[0];
    if (!cell || path.length < 2) continue;
    const index = path.findIndex((item) => sameCell(item, cell));
    const rest = index >= 0 ? path.slice(index) : path;
    if (rest.length < 2) continue;
    appendMarchTrail(march, traveledSegment(march, now, cell));
    if (march.status === 'returning') march.returnPath = rest;
    else {
      march.path = rest;
      march.from = { x: rest[0].x, y: rest[0].y };
    }
    const mode = march.status === 'returning' ? returnSpeedMode(march.returnReason) : 'attack';
    stampMarchTiming(march, rest, now, carriedMarchSpeed(march), { mode });
    changed = true;
  }
  if (changed) broadcastMarchState();
  return changed;
}

function stampMarchTiming(march, path, now, baseMs, options = {}) {
  const origin = (march && (march.originCityId || marchOriginCityId(march))) || '';
  const unboosted = Math.max(1, Math.round(Number(baseMs) || marchTileMs()));
  const timing = marchTiming(path, march && march.uid, unboosted, origin, {
    ...options,
    unitType: march && march.unitType,
  });
  march.baseSpeedMs = unboosted;
  march.speedMs = timing.speedMs;
  march.stepMs = timing.stepMs;
  bumpMarchStruct(march);
  march.startAt = now;
  bumpMarchStruct(march);
  march.arriveAt = now + timing.duration;
  bumpMarchStruct(march);
  march.travelMs = timing.duration;
  bumpMarchStruct(march);
  return timing;
}

function battleLossMsOf(source) {
  const row = source && typeof source === 'object' ? source : {};
  if (row.battleLossMs !== undefined && row.battleLossMs !== null && row.battleLossMs !== '') {
    const n = Math.round(Number(row.battleLossMs));
    if (Number.isFinite(n) && n > 0) return Math.min(60000, Math.max(1, n));
  }
  const seconds = Number(row.battleLossSeconds);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(60000, Math.max(1, Math.round(seconds * 1000)));
  return 1000;
}

function battleLossIntervalMs(battle) {
  const saved = Number(battle && battle.lossIntervalMs);
  if (Number.isFinite(saved) && saved >= 1) return Math.round(saved);
  return battleLossMsOf(api.cfg());
}

function battleLossTiersOf(source) {
  const row = source && typeof source === 'object' ? source : (api.cfg() || {});
  return normalizeBattleLossTiers(row.battleLossTiers);
}

function battleDamageLevelsOf(source) {
  const row = source && typeof source === 'object' ? source : (api.cfg() || {});
  return normalizeBattleDamageLevels(row.battleDamageLevels);
}

function applyBattleLossRule(battle) {
  if (!battle) return;
  const source = api.cfg() || {};
  battle.lossIntervalMs = battleLossMsOf(source);
  battle.lossTiers = battleLossTiersOf(source);
  battle.damageLevels = battleDamageLevelsOf(source);
}

function battleSideHeadcount(rows) {
  let attacker = 0;
  let defender = 0;
  for (const row of rows || []) {
    const count = Math.max(0, Math.floor(Number(row.troops) || 0));
    if (row.side === 'attacker') attacker += count;
    else if (row.side === 'defender') defender += count;
  }
  return lossTierHeadcount(attacker, defender);
}

function battleLossIntervalOf(battle) {
  const base = battleLossIntervalMs(battle);
  const tiers = Array.isArray(battle && battle.lossTiers) ? battle.lossTiers : [];
  return (rows) => lossIntervalForHeadcount(base, tiers, battleSideHeadcount(rows));
}

function battleSideTroops(rows, side) {
  let total = 0;
  for (const row of rows || []) {
    if (row.side !== side) continue;
    total += Math.max(0, Math.floor(Number(row.troops) || 0));
  }
  return total;
}

function battleRatioLevels(battle) {
  // 堡垒、农庄、市场不吃人数倍伤。城池部队对部队才用伤害梯度。
  if (battle && (battle.estate || battle.fortress)) return [];
  return Array.isArray(battle && battle.damageLevels) ? battle.damageLevels : [];
}

/** 打出这一击的一方的伤害加成。人数多的一方才有人数差加成，再乘领主技能。 */
function battleDamageOf(battle, hits) {
  const levels = battleRatioLevels(battle);
  return (army, liveRows) => {
    const side = army && army.side;
    const lord = side === 'attacker' ? hits.attacker : side === 'defender' ? hits.defender : 1;
    return lord * damageRatioMultiplier(
      levels,
      battleSideTroops(liveRows, 'attacker'),
      battleSideTroops(liveRows, 'defender'),
      side,
    );
  };
}

/** 打在城防上的伤害。人数倍伤不参与，只保留领主技能。 */
function battleWallDamageOf(battle, hits) {
  return (army) => {
    const side = army && army.side;
    if (side === 'attacker') return hits.attacker;
    if (side === 'defender') return hits.defender;
    return 1;
  };
}

function fortressLossProgress(elapsed, base, tiers, attacker0, shield) {
  let attacker = Math.max(0, Math.round(Number(attacker0) || 0));
  let left = Math.max(0, Math.round(Number(shield) || 0));
  let time = 0;
  const marks = [];
  while (attacker > 0 && left > 0) {
    const interval = lossIntervalForHeadcount(base, tiers, attacker);
    if (time + interval > elapsed) {
      return { attacker, defenseLeft: left, done: false, remainderMs: elapsed - time, marks };
    }
    marks.push({ attackerFrom: attacker, attackerTo: attacker - 1, wallFrom: left, wallTo: left - 1 });
    time += interval;
    attacker -= 1;
    left -= 1;
  }
  return {
    attacker,
    defenseLeft: left,
    done: attacker <= 0 || left <= 0,
    remainderMs: 0,
    marks,
  };
}

const EMPTY_NUMBERS = Object.freeze([]);

function battleHits(battle) {
  const attackerSupported = Array.isArray(battle && battle.attackerSupportMarchIds) && battle.attackerSupportMarchIds.length > 0;
  const defenderSupported = Array.isArray(battle && battle.supportMarchIds) && battle.supportMarchIds.length > 0;
  const attacker = typeof api.lordBattleHit === 'function'
    ? Math.max(1, Math.round(Number(api.lordBattleHit(battle.attacker && battle.attacker.uid, attackerSupported, 'army')) || 1))
    : 1;
  // 城池守军不吃破釜沉舟的伤害加成。野外对阵的部队仍然可以翻倍。
  const defenderKind = battle && battle.field ? 'army' : 'garrison';
  const defender = typeof api.lordBattleHit === 'function'
    ? Math.max(1, Math.round(Number(api.lordBattleHit(battle.defender && battle.defender.uid, defenderSupported, defenderKind)) || 1))
    : 1;
  return { attacker, defender };
}

function defensePools(battle) {
  if (!battle || battle.field) return { extra: 0, wall: 0, total: 0 };
  const split = battle.defenseExtraStart !== undefined || battle.defenseWallStart !== undefined;
  if (!split) {
    const wall = Math.max(0, Math.round(Number(battle.defenseStart) || 0));
    return { extra: 0, wall, total: wall };
  }
  const extra = Math.max(0, Math.round(Number(battle.defenseExtraStart) || 0));
  const wall = Math.max(0, Math.round(Number(battle.defenseWallStart) || 0));
  return { extra, wall, total: extra + wall };
}

function finishDefense(battle, row) {
  const pools = defensePools(battle);
  const left = Math.max(0, Math.min(pools.total, Math.round(Number(row.defenseLeft) || 0)));
  const dealt = pools.total - left;
  const extraLeft = Math.max(0, pools.extra - dealt);
  const wallLeft = Math.max(0, pools.wall - Math.max(0, dealt - pools.extra));
  return { ...row, defenseLeft: extraLeft + wallLeft, extraLeft, wallLeft };
}

function shuffleTypes(types, seedText) {
  const list = types.slice();
  let seed = 2166136261;
  const text = String(seedText);
  for (let i = 0; i < text.length; i += 1) {
    seed ^= text.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  for (let i = list.length - 1; i > 0; i -= 1) {
    seed = Math.imul(seed ^ (seed >>> 16), 2246822507);
    seed >>>= 0;
    const j = seed % (i + 1);
    const swap = list[i];
    list[i] = list[j];
    list[j] = swap;
  }
  return list;
}

/** 守方多个兵种时的扣兵顺序。同一场交战只随机一次，重算不会改顺序。 */
function defenderLossOrder(battle, defenderArmies) {
  if (!battle) return [];
  if (!Array.isArray(battle.defenderLossOrder)) battle.defenderLossOrder = [];
  const present = [];
  for (const army of defenderArmies || []) {
    const raw = String(army && army.unitType || '');
    if (raw === 'farm' || raw === 'market') continue;
    const type = unitTypeOf(raw) || 'infantry';
    if ((Number(army && army.initial) || 0) <= 0 || present.includes(type)) continue;
    present.push(type);
  }
  const known = new Set(battle.defenderLossOrder);
  const fresh = present.filter((type) => !known.has(type));
  if (fresh.length) {
    battle.defenderLossOrder.push(...shuffleTypes(fresh, `${battle.id}:${battle.defenderLossOrder.join(',')}`));
  }
  return battle.defenderLossOrder;
}

function battleCountsAt(battle, now) {
  const elapsed = Math.max(0, now - (Number(battle.startedAt) || now));
  const tiers = Array.isArray(battle.lossTiers) ? battle.lossTiers : [];
  const baseInterval = battleLossIntervalMs(battle);
  if (battle.fortress) {
    // 堡垒不跟任何兵种形成克制，也不吃人数倍伤。每拍攻方和堡垒各扣 1。人数只算攻方兵力。
    const attacker0 = Math.max(0, Math.round(Number(battle.initialAttacker) || 0));
    const shield = defensePools(battle).total;
    const progress = fortressLossProgress(elapsed, baseInterval, tiers, attacker0, shield);
    return finishDefense(battle, {
      attacker: progress.attacker,
      defender: 0,
      parties: EMPTY_NUMBERS,
      done: progress.done,
      eliminatedAttacker: false,
      eliminatedDefender: false,
      eliminatedParties: EMPTY_NUMBERS,
      defenseLeft: progress.defenseLeft,
      remainderMs: progress.remainderMs,
    });
  }
  ensureGroupArmies(battle);
  for (const army of battle.attackerArmies || []) army.current = false;
  for (const army of battle.defenderArmies || []) army.current = false;
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  const rows = [];
  (battle.attackerArmies || []).forEach((army, index) => {
    rows.push({
      id: army.marchId ? `attacker:${army.marchId}` : `attacker:${index}`,
      side: 'attacker',
      unitType: army.unitType || 'infantry',
      troops: army.initial,
      joinedAt: army.joinedAt || 0,
      ref: army,
    });
  });
  (battle.defenderArmies || []).forEach((army, index) => {
    rows.push({
      id: army.marchId ? `defender:${army.marchId}` : `defender:${army.unitType || 'infantry'}:${index}`,
      side: 'defender',
      unitType: army.unitType || 'infantry',
      troops: army.initial,
      joinedAt: army.joinedAt || 0,
      ref: army,
    });
  });
  parties.forEach((party, index) => {
    rows.push({
      id: party.id || `party:${index}`,
      side: `party:${index}`,
      unitType: party.unitType || 'infantry',
      troops: party.initial,
      joinedAt: party.joinedAt || 0,
      ref: party,
    });
  });
  const hits = battleHits(battle);
  const exchange = resolveExchange({
    armies: rows,
    wall: defensePools(battle).total,
    elapsedMs: elapsed,
    intervalOf: battleLossIntervalOf(battle),
    damageOf: battleDamageOf(battle, hits),
    wallDamageOf: battleWallDamageOf(battle, hits),
    defenderLossOrder: defenderLossOrder(battle, battle.defenderArmies),
    plainCombat: battle.estate === true || battle.fortress === true,
  });
  let attacker = 0;
  let defender = 0;
  const partyTroops = parties.map(() => 0);
  for (const row of exchange.armies) {
    if (row.ref) {
      row.ref.live = row.troops;
      row.ref.current = row.troops > 0 && (row.id === exchange.attackerFocusId || row.id === exchange.defenderFocusId);
    }
    if (row.side === 'attacker') attacker += row.troops;
    else if (row.side === 'defender') defender += row.troops;
    else {
      const index = Number(String(row.side).slice('party:'.length));
      if (partyTroops[index] !== undefined) partyTroops[index] = row.troops;
    }
  }
  const aliveSides = (attacker > 0 ? 1 : 0) + (defender > 0 ? 1 : 0) + partyTroops.filter((n) => n > 0).length;
  if (battle.estate && exchange.structurePrize && exchange.structurePrize.id && !battle.estatePrize) {
    battle.estatePrize = exchange.structurePrize;
  }
  const wallLeft = exchange.wall;
  // 守军已经没了，城防还在时攻方仍要一拍一拍打城防，不能直接把城丢掉。
  const defenseHolds = attacker > 0 && defender <= 0 && wallLeft > 0;
  return finishDefense(battle, {
    attacker,
    defender,
    parties: partyTroops,
    defenseHolds,
    done: aliveSides < 2 && !defenseHolds,
    eliminatedAttacker: rows.some((row) => row.side === 'attacker' && row.troops > 0) && attacker <= 0,
    eliminatedDefender: rows.some((row) => row.side === 'defender' && row.troops > 0) && defender <= 0,
    eliminatedParties: parties.map((party, index) => (Number(party.initial) || 0) > 0 && partyTroops[index] <= 0),
    defenseLeft: exchange.wall,
    remainderMs: exchange.remainderMs || 0,
  });
}

const BATTLE_TICK_CAP = 400;

function battleInvolves(battle, uid) {
  const id = String(uid);
  const same = (who) => who && String(who.uid) === id;
  if (same(battle.attacker) || same(battle.defender)) return true;
  if ((battle.parties || []).some((party) => same(party))) return true;
  const owns = (army) => {
    if (!army || !army.marchId) return false;
    const march = state.marches.get(army.marchId);
    return !!(march && String(march.uid) === id);
  };
  return (battle.attackerArmies || []).some(owns) || (battle.defenderArmies || []).some(owns);
}

function battleTickLines(battle, now) {
  const elapsed = Math.max(0, now - (Number(battle.startedAt) || now));
  const tiers = Array.isArray(battle.lossTiers) ? battle.lossTiers : [];
  const baseInterval = battleLossIntervalMs(battle);
  if (battle.fortress) {
    const attacker0 = Math.max(0, Math.round(Number(battle.initialAttacker) || 0));
    const shield = defensePools(battle).total;
    const progress = fortressLossProgress(elapsed, baseInterval, tiers, attacker0, shield);
    const name = (battle.attacker && battle.attacker.name) || '攻方';
    const damageLevels = battleRatioLevels(battle);
    return progress.marks.map((mark, index) => {
      const pace = lossTierSnapshot(tiers, mark.attackerFrom, 0, damageLevels);
      return {
        n: index + 1,
        accelPercent: pace.percent,
        attackTroops: pace.attackTroops,
        defendTroops: pace.defendTroops,
        troopRatio: pace.troopRatio,
        attackMultiplier: pace.attackMultiplier,
        defendMultiplier: pace.defendMultiplier,
        changes: [{
          side: 'attacker',
          name,
          unitType: 'infantry',
          from: mark.attackerFrom,
          to: mark.attackerTo,
        }],
        wallFrom: mark.wallFrom,
        wallTo: mark.wallTo,
      };
    });
  }
  ensureGroupArmies(battle);
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  const rows = [];
  (battle.attackerArmies || []).forEach((army, index) => {
    const who = battleArmyWho(battle, army, 'attacker');
    rows.push({
      id: army.marchId ? `attacker:${army.marchId}` : `attacker:${index}`,
      side: 'attacker',
      unitType: army.unitType || 'infantry',
      troops: army.initial,
      joinedAt: army.joinedAt || 0,
      name: (who && who.name) || '攻方',
    });
  });
  (battle.defenderArmies || []).forEach((army, index) => {
    const who = battleArmyWho(battle, army, 'defender');
    rows.push({
      id: army.marchId ? `defender:${army.marchId}` : `defender:${army.unitType || 'infantry'}:${index}`,
      side: 'defender',
      unitType: army.unitType || 'infantry',
      troops: army.initial,
      joinedAt: army.joinedAt || 0,
      name: (who && who.name) || '守方',
    });
  });
  parties.forEach((party, index) => {
    rows.push({
      id: party.id || `party:${index}`,
      side: `party:${index}`,
      unitType: party.unitType || 'infantry',
      troops: party.initial,
      joinedAt: party.joinedAt || 0,
      name: party.name || '第三方',
    });
  });
  const hits = battleHits(battle);
  const trace = [];
  const damageLevels = battleRatioLevels(battle);
  resolveExchange({
    armies: rows,
    wall: defensePools(battle).total,
    elapsedMs: elapsed,
    intervalOf: battleLossIntervalOf(battle),
    damageOf: battleDamageOf(battle, hits),
    wallDamageOf: battleWallDamageOf(battle, hits),
    defenderLossOrder: defenderLossOrder(battle, battle.defenderArmies),
    plainCombat: battle.estate === true || battle.fortress === true,
    trace,
  });
  return trace.flatMap((row) => {
    if (!row.changes.length && row.wallFrom === row.wallTo) return [];
    const pace = lossTierSnapshot(tiers, row.attackTroops, row.defendTroops, damageLevels);
    return [{
      n: row.tick,
      accelPercent: pace.percent,
      attackTroops: pace.attackTroops,
      defendTroops: pace.defendTroops,
      troopRatio: pace.troopRatio,
      attackMultiplier: pace.attackMultiplier,
      defendMultiplier: pace.defendMultiplier,
      changes: row.changes.map((change) => ({
        side: change.side === 'attacker' ? 'attacker' : change.side === 'defender' ? 'defender' : 'party',
        name: change.name || '',
        unitType: change.unitType || 'infantry',
        from: change.from,
        to: change.to,
        countered: change.countered === true,
      })),
      countered: (row.countered || []).map((item) => ({
        side: item.side === 'attacker' ? 'attacker' : item.side === 'defender' ? 'defender' : 'party',
        name: item.name || '',
        unitType: item.unitType || 'infantry',
      })),
      wallFrom: row.wallFrom,
      wallTo: row.wallTo,
    }];
  });
}

function battleViewerUids(battle) {
  const ids = new Set();
  const add = (who) => {
    if (!who || who.uid === undefined || who.uid === null || who.uid === '') return;
    ids.add(String(who.uid));
  };
  add(battle && battle.attacker);
  add(battle && battle.defender);
  for (const party of (battle && battle.parties) || []) add(party);
  for (const army of [...((battle && battle.attackerArmies) || []), ...((battle && battle.defenderArmies) || [])]) {
    if (!army || !army.marchId) continue;
    const march = state.marches.get(army.marchId);
    if (march) ids.add(String(march.uid));
  }
  return [...ids];
}

function dismissedBattleUids(battleId) {
  const store = state.dismissedBattles;
  if (!store) return new Set();
  return store.get(String(battleId)) || new Set();
}

function rememberBattleDismiss(battleId, uid) {
  const id = String(battleId || '');
  const who = String(uid || '');
  if (!id || !who) return;
  if (!state.dismissedBattles) state.dismissedBattles = new Map();
  let set = state.dismissedBattles.get(id);
  if (!set) {
    set = new Set();
    state.dismissedBattles.set(id, set);
  }
  set.add(who);
}

/** 交战从进行中列表消失后，仍留一份逐拍记录，直到参战方点忽略。 */
function archiveFinishedBattle(battle, now) {
  if (!battle || !battle.id) return;
  const when = Number(now) || Date.now();
  const skipped = dismissedBattleUids(battle.id);
  const uids = battleViewerUids(battle).filter((uid) => !skipped.has(uid));
  if (state.dismissedBattles) state.dismissedBattles.delete(String(battle.id));
  if (!uids.length) return;
  const records = battleTickLines(battle, when);
  const omitted = Math.max(0, records.length - BATTLE_TICK_CAP);
  const shown = omitted ? records.slice(-BATTLE_TICK_CAP) : records;
  if (!state.finishedBattles) state.finishedBattles = new Map();
  state.finishedBattles.set(String(battle.id), {
    id: String(battle.id),
    cityName: battle.cityName || (battle.field ? '野外' : '交战'),
    startedAt: Number(battle.startedAt) || 0,
    uids,
    omitted,
    ticks: shown.slice().reverse(),
    endedAt: when,
  });
}

/** 只去掉这名玩家的这场记录。交战还在打时先记下，结束时不再为他留档。 */
function dropFinishedBattleFor(battleId, uid) {
  const id = String(battleId || '');
  const who = String(uid || '');
  if (!id || !who) return;
  const store = state.finishedBattles;
  const row = store && store.get(id);
  if (row) {
    row.uids = (row.uids || []).filter((item) => item !== who);
    if (!row.uids.length) store.delete(id);
    return;
  }
  if (state.battles.has(id)) rememberBattleDismiss(id, who);
}

function onBattleDismiss(p, msg) {
  dropFinishedBattleFor(msg && msg.battleId, p.uid);
}

function finishedBattleDetail(want, cityName, uid) {
  const store = state.finishedBattles;
  if (!store) return null;
  const id = String(uid);
  const matches = [];
  for (const row of store.values()) {
    if (!row || !(row.uids || []).includes(id)) continue;
    if (want && String(row.id) !== want) continue;
    if (!want && cityName && String(row.cityName || '') !== cityName) continue;
    if (!want && !cityName) continue;
    matches.push(row);
  }
  if (!matches.length) return null;
  matches.sort((a, b) => (Number(b.endedAt) || 0) - (Number(a.endedAt) || 0));
  const row = matches[0];
  return {
    id: row.id,
    cityName: row.cityName || cityName || '交战',
    startedAt: Number(row.startedAt) || 0,
    ended: true,
    omitted: row.omitted || 0,
    ticks: row.ticks || [],
  };
}

function onBattleDetail(p, msg) {
  const now = Date.now();
  const want = String(msg && msg.battleId || '');
  const cityName = String(msg && msg.cityName || '');
  let battles = [...state.battles.values()].filter((battle) => battle && battleInvolves(battle, p.uid));
  if (want) battles = battles.filter((battle) => String(battle.id) === want);
  else if (cityName) battles = battles.filter((battle) => String(battle.cityName || '') === cityName);
  if (!battles.length) {
    const archived = finishedBattleDetail(want, cityName, p.uid);
    send(p.ws, {
      t: 'battle-detail',
      battles: [archived || {
        id: want,
        cityName: cityName || '交战',
        ended: true,
        omitted: 0,
        ticks: [],
      }],
    });
    return;
  }
  send(p.ws, {
    t: 'battle-detail',
    battles: battles
      .sort((a, b) => (Number(b.startedAt) || 0) - (Number(a.startedAt) || 0))
      .map((battle) => {
        const records = battleTickLines(battle, now);
        const omitted = Math.max(0, records.length - BATTLE_TICK_CAP);
        const shown = omitted ? records.slice(-BATTLE_TICK_CAP) : records;
        return {
          id: battle.id,
          cityName: battle.cityName || (battle.field ? '野外' : '交战'),
          startedAt: Number(battle.startedAt) || 0,
          ended: false,
          omitted,
          ticks: shown.slice().reverse(),
        };
      }),
  });
}

function ensureGroupArmies(battle) {
  if (!battle) return;
  if (!Array.isArray(battle.attackerArmies)) {
    const armies = [];
    if (battle.attackerMarchId) {
      const own = Math.max(0, Math.round(Number(battle.attackerOwnInitial) || Number(battle.initialAttacker) || 0));
      armies.push({ marchId: battle.attackerMarchId, initial: own, unitType: 'infantry', joinedAt: 0 });
    }
    for (const id of battle.attackerSupportMarchIds || []) {
      const march = state.marches.get(id);
      armies.push({
        marchId: id,
        initial: Math.max(0, Math.round(Number(march && (march.initialTroops || march.troops)) || 0)),
        unitType: unitTypeOf(march && march.unitType) || 'infantry',
        joinedAt: 0,
      });
    }
    battle.attackerArmies = armies;
    battle.attackerCursor = 0;
    fitArmyInitials(battle.attackerArmies, battle.initialAttacker);
  }
  if (!Array.isArray(battle.defenderArmies)) {
    const armies = [];
    if (battle.defenderMarchId) {
      const march = state.marches.get(battle.defenderMarchId);
      const supportSum = (battle.supportMarchIds || []).reduce((sum, id) => {
        const item = state.marches.get(id);
        return sum + Math.max(0, Math.round(Number(item && (item.initialTroops || item.troops)) || 0));
      }, 0);
      const own = Math.max(0, Math.round(Number(battle.initialDefender) || 0) - supportSum);
      armies.push({
        marchId: battle.defenderMarchId,
        initial: march ? Math.max(own, Math.round(Number(march.initialTroops || march.troops) || 0)) : own,
        unitType: unitTypeOf(march && march.unitType) || 'infantry',
        joinedAt: 0,
      });
    } else if (!battle.field) {
      const supportSum = (battle.supportMarchIds || []).reduce((sum, id) => {
        const item = state.marches.get(id);
        return sum + Math.max(0, Math.round(Number(item && (item.initialTroops || item.troops)) || 0));
      }, 0);
      armies.push({
        marchId: '',
        garrison: true,
        initial: Math.max(0, Math.round(Number(battle.initialDefender) || 0) - supportSum),
        unitType: 'infantry',
        joinedAt: 0,
      });
    }
    for (const id of battle.supportMarchIds || []) {
      const march = state.marches.get(id);
      armies.push({
        marchId: id,
        initial: Math.max(0, Math.round(Number(march && (march.initialTroops || march.troops)) || 0)),
        unitType: unitTypeOf(march && march.unitType) || 'infantry',
        joinedAt: 0,
      });
    }
    battle.defenderArmies = armies;
    battle.defenderCursor = 0;
    fitArmyInitials(battle.defenderArmies, battle.initialDefender);
  }
}

function fitArmyInitials(armies, target) {
  if (!armies.length) return;
  let extra = armies.reduce((sum, army) => sum + Math.max(0, Math.round(Number(army.initial) || 0)), 0)
    - Math.max(0, Math.round(Number(target) || 0));
  if (extra > 0) {
    for (const army of armies) {
      if (extra <= 0) break;
      const have = Math.max(0, Math.round(Number(army.initial) || 0));
      const take = Math.min(have, extra);
      army.initial = have - take;
      extra -= take;
    }
    return;
  }
  armies[0].initial = Math.max(0, Math.round(Number(armies[0].initial) || 0)) - extra;
}

function previewGroupArmies(battle, counts) {
  ensureGroupArmies(battle);
  const liveSide = (armies, total, cursor) => {
    const lives = (armies || []).map((army) => (Number.isFinite(Number(army && army.live)) ? Number(army.live) : null));
    const want = Math.max(0, Math.round(Number(total) || 0));
    if (lives.length && lives.every((n) => n !== null) && lives.reduce((sum, n) => sum + n, 0) === want) {
      return { troops: lives, cursor, lastHitIndex: -1 };
    }
    return null;
  };
  const attackerLosses = Math.max(0, Math.round(Number(battle.initialAttacker) || 0) - Math.round(Number(counts && counts.attacker) || 0));
  const defenderLosses = Math.max(0, Math.round(Number(battle.initialDefender) || 0) - Math.round(Number(counts && counts.defender) || 0));
  return {
    attacker: liveSide(battle.attackerArmies, counts && counts.attacker, battle.attackerCursor || 0) || roundRobinRemain(
      (battle.attackerArmies || []).map((army) => ({ troops: army.initial })),
      attackerLosses,
      battle.attackerCursor || 0,
    ),
    defender: liveSide(battle.defenderArmies, counts && counts.defender, battle.defenderCursor || 0) || roundRobinRemain(
      (battle.defenderArmies || []).map((army) => ({ troops: army.initial })),
      defenderLosses,
      battle.defenderCursor || 0,
    ),
  };
}

function armyIndex(armies, marchId) {
  return (armies || []).findIndex((army) => army && army.marchId === marchId);
}

function armyOwnerUid(battle, army) {
  if (!army) return '';
  if (army.garrison) return (battle.defender && battle.defender.uid) || '';
  const march = army.marchId ? state.marches.get(army.marchId) : null;
  return (march && march.uid) || army.uid || '';
}

function addCombatLoss(battle, uid, lost) {
  const n = Math.max(0, Math.round(Number(lost) || 0));
  if (!battle || !uid || n <= 0) return;
  if (!battle.combatLoss || typeof battle.combatLoss !== 'object') battle.combatLoss = {};
  const key = String(uid);
  battle.combatLoss[key] = (Number(battle.combatLoss[key]) || 0) + n;
}

function armyLossKey(battle, army) {
  if (army && army.marchId) return `march:${army.marchId}`;
  if (army && army.garrison) return `garrison:${(battle && battle.cityId) || (battle && battle.id) || ''}`;
  return '';
}

function armyNoticeName(battle, army) {
  if (army && army.marchId) {
    const march = state.marches.get(army.marchId);
    const named = String(march && march.name || '').trim();
    if (named) return named;
    if (march && march.homeCityName) return `${cityForceTitle(march.homeCityName)}部队`;
  }
  if (army && army.garrison) return `${cityForceTitle((battle && battle.cityName) || '城池')}守军`;
  return '部队';
}

function sendArmyDestroyedNotice(battle, bucket) {
  const n = Math.max(0, Math.round(Number(bucket && bucket.lost) || 0));
  if (!bucket || bucket.wiped || n <= 0) return;
  bucket.wiped = true;
  const player = state.players.get(bucket.uid);
  if (!player || !player.ws) return;
  const place = combatPlaceText(battle);
  send(player.ws, {
    t: 'player-notice',
    kind: 'loss',
    at: Date.now(),
    text: `「${bucket.name || '部队'}」被消灭，损失 ${n} 兵，在${place}交战`,
    ...battleNoticeExtra(battle),
  });
}

function notifyPartyWiped(battle, party) {
  if (!battle || !party) return;
  if (!battle.armyLoss || typeof battle.armyLoss !== 'object') battle.armyLoss = {};
  for (const id of party.marchIds || []) {
    const key = `march:${id}`;
    if (battle.armyLoss[key] && battle.armyLoss[key].wiped) continue;
    const march = state.marches.get(id);
    if (!march) continue;
    const bucket = {
      lost: Math.max(0, Math.round(Number(march.initialTroops) || Number(march.troops) || 0)),
      uid: march.uid,
      name: String(march.name || '').trim() || `${cityForceTitle(march.homeCityName)}部队`,
      wiped: false,
    };
    battle.armyLoss[key] = bucket;
    sendArmyDestroyedNotice(battle, bucket);
  }
}

function noteEliminatedSide(battle, counts, side) {
  const preview = previewGroupArmies(battle, {
    attacker: side === 'attacker' ? 0 : Math.max(0, Number(counts && counts.attacker) || 0),
    defender: side === 'defender' ? 0 : Math.max(0, Number(counts && counts.defender) || 0),
  });
  const armies = side === 'attacker' ? battle.attackerArmies : battle.defenderArmies;
  const next = side === 'attacker' ? preview.attacker.troops : preview.defender.troops;
  rememberArmyLosses(battle, armies, next);
  (armies || []).forEach((army, index) => {
    if (army) army.initial = Math.max(0, next[index] || 0);
  });
}

function rememberArmyLosses(battle, armies, nextTroops) {
  if (!battle.armyLoss || typeof battle.armyLoss !== 'object') battle.armyLoss = {};
  (armies || []).forEach((army, index) => {
    const have = Math.max(0, Math.round(Number(army && army.initial) || 0));
    const next = Math.max(0, Math.round(Number(nextTroops && nextTroops[index]) || 0));
    const lost = have - next;
    addCombatLoss(battle, armyOwnerUid(battle, army), lost);
    const key = armyLossKey(battle, army);
    if (!key || lost <= 0) return;
    const bucket = battle.armyLoss[key] || {
      lost: 0,
      uid: armyOwnerUid(battle, army),
      name: armyNoticeName(battle, army),
      wiped: false,
    };
    bucket.lost += lost;
    if (!bucket.name) bucket.name = armyNoticeName(battle, army);
    battle.armyLoss[key] = bucket;
    if (have > 0 && next <= 0) sendArmyDestroyedNotice(battle, bucket);
  });
}

function sendBattleLossNotices(battle) {
  const losses = battle && battle.combatLoss;
  if (!losses) return;
  const place = combatPlaceText(battle);
  const where = place === '野外' ? '野外交战结束' : `${place}交战结束`;
  for (const [uid, lost] of Object.entries(losses)) {
    const n = Math.max(0, Math.round(Number(lost) || 0));
    if (n <= 0) continue;
    const player = state.players.get(uid);
    if (!player || !player.ws) continue;
    send(player.ws, {
      t: 'player-notice',
      kind: 'loss',
      at: Date.now(),
      text: `${where}，损失 ${n} 兵`,
      ...battleNoticeExtra(battle),
    });
  }
  battle.combatLoss = {};
}

function factionPlayersOf(uid) {
  if (uid === null || uid === undefined || uid === '') return [];
  const root = api.factionRootUid(uid);
  return api.roundPlayerList().filter((p) => p && api.factionRootUid(p.uid) === root);
}

function battleNoticeExtra(battle) {
  return {
    battleId: (battle && battle.id) || '',
    cityId: (battle && battle.cityId) || '',
    cityName: (battle && battle.cityName) || '',
  };
}

function sendFactionNotice(uid, kind, text, extra) {
  for (const player of factionPlayersOf(uid)) {
    if (!player.ws) continue;
    send(player.ws, { t: 'player-notice', kind, at: Date.now(), text, ...(extra || {}) });
  }
}

function cityNameAtCell(cell) {
  const map = api.roomMap();
  if (!map || !cell) return '';
  const index = cityIndexAt(map, cell.x, cell.y);
  if (index < 0 || !map.cities[index]) return '';
  return map.cities[index].name || '';
}

/** 交战损失所在城池。城池战用目标城，野外战用所在领地，没有城池时写野外。 */
function combatPlaceText(battle) {
  if (!battle || !battle.field) return `「${(battle && battle.cityName) || '城池'}」`;
  const named = cityNameAtCell(battle.target);
  return named ? `「${named}」` : '野外';
}

function markCombatTold(battle, uid) {
  if (!battle || uid === null || uid === undefined || uid === '') return false;
  if (!battle.noticeRoots || typeof battle.noticeRoots !== 'object') battle.noticeRoots = {};
  const root = String(api.factionRootUid(uid));
  if (battle.noticeRoots[root]) return false;
  battle.noticeRoots[root] = true;
  return true;
}

function combatModeLabel(battle, kind) {
  const mode = kind || (battle && battle.contactKind) || '';
  if (battle && battle.estate) return '劫掠';
  if (battle && battle.fortress) return '遭遇';
  if (mode === 'chase') return '追击';
  if (mode === 'encounter' || mode === 'ambush') return '遭遇';
  if (battle && battle.encounter) return '遭遇';
  return '攻城';
}

function combatPlaceLabel(battle) {
  if (battle && battle.estate) return battle.cityName || '建筑';
  const field = !!(battle && (battle.field || battle.fortress || battle.encounter));
  const named = cityNameAtCell(battle && battle.target);
  if (field) return named ? `${named}野外` : '野外';
  return (battle && battle.cityName) || named || '城池';
}

function unitCountText(armies) {
  const totals = { infantry: 0, archer: 0, cavalry: 0, farm: 0, market: 0 };
  const labels = { ...UNIT_LABELS, farm: '农庄', market: '市场' };
  for (const army of armies || []) {
    const type = shownBattleType(army && army.unitType);
    const count = Math.max(0, Math.round(Number(army && (army.initial ?? army.troops)) || 0));
    totals[type] += count;
  }
  const parts = [];
  for (const type of ['infantry', 'archer', 'cavalry', 'farm', 'market']) {
    if (totals[type] > 0) parts.push(`${labels[type]} ${totals[type]}`);
  }
  return parts.join('、');
}

function sideForceText(battle, armies, asFortress) {
  const units = unitCountText(armies);
  if (units) return units;
  if (asFortress) {
    const absorb = Math.max(0, Math.round(Number(battle && (battle.defenseStart ?? battle.defenseLeft)) || 0));
    return `堡垒 ${absorb}`;
  }
  return '无兵';
}

function withMarch(armies, march) {
  const list = Array.isArray(armies) ? armies.slice() : [];
  if (!march || list.some((army) => army && army.marchId === march.id)) return list;
  list.push({ unitType: march.unitType, initial: march.troops, marchId: march.id });
  return list;
}

function viewerForces(battle, uid, march) {
  const defender = battle && battle.defender && battle.defender.uid != null
    && sameBattleFaction(uid, battle.defender.uid);
  if (defender) {
    return {
      own: sideForceText(battle, withMarch(battle.defenderArmies, march), battle.fortress === true),
      enemy: sideForceText(battle, battle.attackerArmies, false),
    };
  }
  const attacker = battle && battle.attacker && battle.attacker.uid != null
    && sameBattleFaction(uid, battle.attacker.uid);
  const party = (battle && battle.parties || []).find((item) => item && sameBattleFaction(uid, item.uid));
  if (!attacker && (party || march)) {
    const own = party
      ? (party.marchIds || []).map((id) => {
        const row = state.marches.get(id);
        return row ? { unitType: row.unitType, initial: row.troops, marchId: row.id } : null;
      }).filter(Boolean)
      : [];
    return {
      own: sideForceText(battle, withMarch(own, march), false),
      enemy: sideForceText(battle, [...(battle.attackerArmies || []), ...(battle.defenderArmies || [])], false),
    };
  }
  return {
    own: sideForceText(battle, withMarch(battle && battle.attackerArmies, march), false),
    enemy: sideForceText(battle, battle && battle.defenderArmies, battle && battle.fortress === true),
  };
}

function combatNoticeExtra(battle, uid, kind, march) {
  const forces = viewerForces(battle, uid, march);
  const title = `${combatPlaceLabel(battle)}-${combatModeLabel(battle, kind)}`;
  const subtitle = `己方${forces.own}，对方${forces.enemy}`;
  return {
    ...battleNoticeExtra(battle),
    title,
    subtitle,
  };
}

function notifyBattleOpened(battle, kind) {
  if (battle) battle.contactKind = kind || battle.contactKind || 'siege';
  const mode = battle && battle.contactKind;
  if (battle && battle.attacker && battle.attacker.uid != null && markCombatTold(battle, battle.attacker.uid)) {
    const extra = combatNoticeExtra(battle, battle.attacker.uid, mode);
    sendFactionNotice(battle.attacker.uid, 'attack', extra.subtitle, extra);
  }
  if (battle && battle.defender && battle.defender.uid != null && markCombatTold(battle, battle.defender.uid)) {
    const extra = combatNoticeExtra(battle, battle.defender.uid, mode);
    sendFactionNotice(battle.defender.uid, 'attack', extra.subtitle, extra);
  }
}

function notifyCombatJoin(march, battle) {
  if (!march || !battle || !markCombatTold(battle, march.uid)) return;
  const extra = combatNoticeExtra(battle, march.uid, battle.contactKind, march);
  sendFactionNotice(march.uid, 'attack', extra.subtitle, extra);
}

function ambushPlaceLabel(cell) {
  const named = cityNameAtCell(cell);
  if (!named) return '野外';
  const map = api.roomMap();
  if (map && isCityCoreCell(map, cell)) return named;
  return `${named}野外`;
}

function sendAmbushBattleNotice(march, trapUid, cell, loss) {
  if (!march) return;
  const troops = Math.max(0, Math.round(Number(march.troops) || 0));
  const type = UNIT_LABELS[unitTypeOf(march.unitType) || 'infantry'];
  const taken = Math.max(0, Math.round(Number(loss) || 0));
  const line = `${type} ${troops}`;
  const hit = taken > 0 ? `，固定扣除 ${taken} 兵` : '';
  const title = `${ambushPlaceLabel(cell)}-遭遇`;
  const cityName = cityNameAtCell(cell) || '';
  const tell = (uid, subtitle) => {
    if (uid === null || uid === undefined || uid === '') return;
    sendFactionNotice(uid, 'attack', subtitle, { title, subtitle, cityName });
  };
  tell(march.uid, `己方${line}，对方伏兵${hit}`);
  tell(trapUid, `己方伏兵，对方${line}${hit}`);
}

function commitGroupArmies(battle, counts, now) {
  const preview = previewGroupArmies(battle, counts);
  rememberArmyLosses(battle, battle.attackerArmies, preview.attacker.troops);
  rememberArmyLosses(battle, battle.defenderArmies, preview.defender.troops);
  const hit = preview.attacker.lastHitIndex;
  if (hit >= 0 && battle.attackerArmies[hit]) battle.lastHitMarchId = battle.attackerArmies[hit].marchId || '';
  battle.attackerArmies = (battle.attackerArmies || []).map((army, index) => ({
    ...army,
    initial: preview.attacker.troops[index] || 0,
  }));
  battle.defenderArmies = (battle.defenderArmies || []).map((army, index) => ({
    ...army,
    initial: preview.defender.troops[index] || 0,
  }));
  battle.attackerCursor = preview.attacker.cursor;
  battle.defenderCursor = preview.defender.cursor;
  battle.initialAttacker = preview.attacker.troops.reduce((sum, n) => sum + n, 0);
  battle.initialDefender = preview.defender.troops.reduce((sum, n) => sum + n, 0);
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
    if (counts && counts.defenseLeft !== undefined) {
    if (battle.defenseOrigin === undefined) {
      battle.defenseOrigin = Math.max(0, Math.round(Number(battle.defenseStart) || 0));
    }
    if (battle.defenseExtraStart !== undefined || battle.defenseWallStart !== undefined) {
      battle.defenseExtraStart = Math.max(0, Math.round(Number(counts.extraLeft) || 0));
      battle.defenseWallStart = Math.max(0, Math.round(Number(counts.wallLeft) || 0));
      battle.defenseExtraLeft = battle.defenseExtraStart;
      battle.defenseWallLeft = battle.defenseWallStart;
    }
    battle.defenseStart = Math.max(0, Math.round(Number(counts.defenseLeft) || 0));
    battle.defenseLeft = battle.defenseStart;
  }
  battle.startedAt = now;
  return preview;
}

function dropGroupArmy(battle, marchId) {
  const drop = (list, cursorKey, totalKey) => {
    const index = armyIndex(list, marchId);
    if (index < 0) return;
    const left = Math.max(0, Math.round(Number(list[index].initial) || 0));
    list.splice(index, 1);
    const cursor = Math.round(Number(battle[cursorKey]) || 0);
    battle[cursorKey] = list.length ? ((cursor % list.length) + list.length) % list.length : 0;
    battle[totalKey] = Math.max(0, Math.round(Number(battle[totalKey]) || 0) - left);
  };
  drop(battle.attackerArmies || [], 'attackerCursor', 'initialAttacker');
  drop(battle.defenderArmies || [], 'defenderCursor', 'initialDefender');
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
}

function appendGroupArmy(battle, side, march) {
  ensureGroupArmies(battle);
  const troops = Math.max(0, Math.round(Number(march && march.troops) || 0));
  const list = side === 'defender' ? battle.defenderArmies : battle.attackerArmies;
  list.push({
    marchId: march.id,
    initial: troops,
    unitType: unitTypeOf(march.unitType) || 'infantry',
    joinedAt: Number(battle.startedAt) || Date.now(),
  });
  if (side === 'defender') battle.initialDefender = Math.max(0, Math.round(Number(battle.initialDefender) || 0)) + troops;
  else battle.initialAttacker = Math.max(0, Math.round(Number(battle.initialAttacker) || 0)) + troops;
}

function hostileGroup(battle, march) {
  if (!march) return 'attacker';
  if (march.supportSide === 'defender') return 'defender';
  if (march.supportSide === 'attacker') return 'attacker';
  if (march.role === 'chase' && march.chaseTargetId) {
    const onAttacker = armyIndex(battle.attackerArmies, march.chaseTargetId) >= 0
      || battle.attackerMarchId === march.chaseTargetId
      || (battle.attackerSupportMarchIds || []).includes(march.chaseTargetId);
    return onAttacker ? 'defender' : 'attacker';
  }
  if (battle.defender && sameBattleFaction(march.uid, battle.defender.uid)) return 'defender';
  if (battle.attacker && sameBattleFaction(march.uid, battle.attacker.uid)) return 'attacker';
  return 'attacker';
}

function sameCell(a, b) {
  return !!a && !!b && Number(a.x) === Number(b.x) && Number(a.y) === Number(b.y);
}

function appendMarchTrail(march, segment) {
  const base = Array.isArray(march.trail) ? march.trail.slice() : [];
  const next = Array.isArray(segment) ? segment : [];
  if (!next.length) {
    march.trail = base;
    bumpMarchStruct(march);
    return;
  }
  if (!base.length) {
    march.trail = next.slice();
    bumpMarchStruct(march);
    return;
  }
  const last = base[base.length - 1];
  const joinIndex = next.findIndex((cell) => sameCell(cell, last));
  // 接不上的旧路不再拼进去，否则地图上会留下跳开的箭头。
  march.trail = joinIndex >= 0 ? base.concat(next.slice(joinIndex + 1)) : next.slice();
  bumpMarchStruct(march);
}

/** 驻军没有在走的路线。留下的历史路会在下次行军时被重新画出来。 */
function clearParkedTrail(march) {
  if (!march || !Array.isArray(march.trail) || !march.trail.length) return false;
  march.trail = [];
  bumpMarchStruct(march);
  return true;
}

function traveledSegment(march, now, stopCell) {
  const path = pathOfMarch(march);
  if (!path.length) return [];
  if (stopCell) {
    const index = path.findIndex((cell) => sameCell(cell, stopCell));
    if (index >= 0) return path.slice(0, index + 1);
  }
  const duration = Math.max(1, (Number(march.arriveAt) || 0) - (Number(march.startAt) || 0));
  const progress = Math.max(0, Math.min(1, (now - (Number(march.startAt) || now)) / duration));
  const index = marchIndexAtProgress(path, progress, marchStepWeights(march, path));
  return path.slice(0, index + 1);
}

function resumeMarchTowardCity(march, troops, now, cell) {
  const map = api.roomMap();
  if (!map || !cell || !march.targetCityId) return false;
  const city = api.mapCities().find((c) => c.id === march.targetCityId) || null;
  const dest = city ? cityCore(map, city) : null;
  if (!city || !dest) return false;
  const path = pacedPath(map, cell, dest, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
  if (!path || path.length < 2) return false;

  // 先保存交战前已经走过的路线，避免续行后旧路线被新 path 覆盖
  appendMarchTrail(march, traveledSegment(march, now, cell));

  const speedMs = carriedMarchSpeed(march);
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.path = path;
  bumpMarchStruct(march);
  stampMarchTiming(march, path, now, speedMs);
  march.troops = troops;
  march.initialTroops = troops;
  march.target = dest;
  bumpMarchStruct(march);
  march.targetCityId = city.id;
  bumpMarchStruct(march);
  march.targetCityName = city.name;
  return true;
}

/** 攻城部队在空格打完还有兵：从当前格继续走向原来的目标城。返程和驻军不改道。 */
function resumeAttackMarch(march, troops, now, cell) {
  if (!march || march.role !== 'attack' || !march.targetCityId) return false;
  const motion = march.motionBeforeBattle || '';
  if (motion === 'returning' || motion === 'garrison' || march.status === 'returning') return false;
  if (motion && motion !== 'marching') return false;
  march.motionBeforeBattle = '';
  return resumeMarchTowardCity(march, troops, now, cell);
}

function finishBattle(battle, attackerTroops, defenderTroops, now, options) {
  if (!state.battles.has(battle.id)) return;
  archiveFinishedBattle(battle, now);
  const conscriptMarchIds = conscriptBattleMarchIds(battle);
  state.battles.delete(battle.id);

  const attackerMarch = state.marches.get(battle.attackerMarchId);
  const defenderMarch = battle.defenderMarchId ? state.marches.get(battle.defenderMarchId) : null;
  const defender = battle.defender || {};
  // 折损后的残兵照留。一方归零时兵多的一方胜；双方同时归零算守方守住。
  const settled = settleBattleTroops(attackerTroops, defenderTroops);
  const attackerWon = settled.attackerWon;
  attackerTroops = settled.attacker;
  defenderTroops = settled.defender;

  const preview = previewGroupArmies(battle, { attacker: attackerTroops, defender: defenderTroops });
  if (battle.fortress) {
    finishFortressBattle(battle, preview, now);
    return;
  }
  if (battle.estate) {
    finishEstateBattle(battle, preview, now, attackerWon);
    return;
  }
  if (!battle.lossesNoted) {
    rememberArmyLosses(battle, battle.attackerArmies, preview.attacker.troops);
    rememberArmyLosses(battle, battle.defenderArmies, preview.defender.troops);
    battle.lossesNoted = true;
  }
  sendBattleLossNotices(battle);
  const groupTroops = (side, marchId) => {
    const armies = side === 'attacker' ? battle.attackerArmies : battle.defenderArmies;
    const pack = side === 'attacker' ? preview.attacker : preview.defender;
    const index = armyIndex(armies, marchId);
    return index >= 0 ? Math.max(0, pack.troops[index] || 0) : 0;
  };
  const occupyCity = claimTargetCity(battle);
  const canTake = occupyCity
    ? (battle.attackerArmies || []).map((army) => armyCanOccupy(army, occupyCity))
    : null;
  const takerIndex = !battle.field && attackerWon
    ? cityTakerIndex(
      preview.attacker.troops,
      preview.attacker.lastHitIndex >= 0
        ? preview.attacker.lastHitIndex
        : armyIndex(battle.attackerArmies, battle.lastHitMarchId),
      canTake,
    )
    : -1;
  const takerArmy = takerIndex >= 0 ? battle.attackerArmies[takerIndex] : null;
  const takerMarch = takerArmy && takerArmy.marchId ? state.marches.get(takerArmy.marchId) : null;
  const attackerShare = groupTroops('attacker', battle.attackerMarchId);
  const attackerSupportShare = (battle.attackerSupportMarchIds || []).reduce((sum, id) => sum + groupTroops('attacker', id), 0);
  const attackerSupportTotal = Math.max(0, Number(battle.attackerSupportTotal) || 0);
  const claimCandidates = [
    takerMarch && (takerMarch.claimUid || takerMarch.uid),
    attackerMarch && (attackerMarch.claimUid || attackerMarch.uid),
    battle.claimUid,
    battle.attacker && battle.attacker.uid,
  ];
  let claimUid = '';
  if (occupyCity) {
    claimUid = claimCandidates.find((uid) => factionCanOccupy(uid, occupyCity)) || '';
  } else {
    claimUid = claimCandidates.find((uid) => uid !== undefined && uid !== null && uid !== '') || '';
  }
  const holdForChoice = attackerWon && !!claimUid && seizeChoicePending(battle);
  const garrisonMarchIds = [];
  battle.garrisonMarchIds = garrisonMarchIds;
  /** 占领窗口还开着时，胜利方有兵的部队都留在城下，窗口关闭后才返程。 */
  function routeSeizeMarch(march, troops) {
    if (!march) return;
    const count = Math.max(0, Math.round(Number(troops) || 0));
    if (count <= 0) {
      state.marches.delete(march.id);
      return;
    }
    if (holdForChoice) {
      const fromOwn = marchFromOwnCity(march, claimUid) && !conscriptedMarch(march);
      holdAttackerForSeize(march, count, battle.target);
      if (fromOwn) garrisonMarchIds.push(march.id);
      else {
        if (!Array.isArray(battle.waitingReturnMarchIds)) battle.waitingReturnMarchIds = [];
        battle.waitingReturnMarchIds.push(march.id);
      }
      return;
    }
    beginReturn(march, count, now, attackerWon ? 'capture' : 'battle');
  }

  const garrisonStacksLeft = [];
  let garrisonLeft = 0;
  if (!defenderMarch) {
    (battle.defenderArmies || []).forEach((army, index) => {
      if (!army || !army.garrison) return;
      const troops = Math.max(0, Math.round(Number(preview.defender.troops[index]) || 0));
      garrisonLeft += troops;
      if (troops > 0) garrisonStacksLeft.push({ unitType: army.unitType || 'infantry', troops });
    });
  }
  const defenderShare = defenderMarch
    ? groupTroops('defender', defenderMarch.id)
    : garrisonLeft;

  let defenderContinues = false;
  let defenderStayed = false;
  let resumedChaseName = '';
  let survivorMotion = '';
  let continuedCityName = '';
  const noteChaseResume = (march, result) => {
    if (result === 'resumed') resumedChaseName = (march && march.chaseTargetPlayerName) || '目标';
    return result === 'resumed' || result === 'returning';
  };
  const foughtChaser = (march, opponent) => !!(
    march && opponent && opponent.role === 'chase' && march.role !== 'chase'
  );
  if (defenderMarch) {
    // 野外行军被追上后还有兵，继续奔向原目标；被追击的驻军留在原地。
    // 城池战中的守军和援军按原规则返程。
    if (battle.field) {
      if (battle.encounter || battle.defenderWasGarrison || foughtChaser(defenderMarch, attackerMarch)) {
        // 非核心格遭遇，以及被追击的驻军：还有兵就留在原地，不返程。
        // 途中撞上追击部队时，被撞上的部队按交战前的驻扎或行军继续。
        const resumed = defenderShare > 0
          && noteChaseResume(defenderMarch, resumeParkedChase(defenderMarch, defenderShare, now, battle.target));
        const motion = !resumed && defenderShare > 0 && foughtChaser(defenderMarch, attackerMarch)
          ? resumeInterruptedMarch(defenderMarch, defenderShare, now, battle.target)
          : '';
        if (resumed || motion === 'marching' || motion === 'returning') {
          defenderContinues = true;
          if (motion) survivorMotion = motion;
        } else if (motion === 'garrison') {
          defenderStayed = true;
          survivorMotion = motion;
        } else if (defenderShare > 0 && battle.encounter && resumeAttackMarch(defenderMarch, defenderShare, now, battle.target)) {
          defenderContinues = true;
          survivorMotion = 'marching';
          continuedCityName = defenderMarch.targetCityName || '';
        } else if (defenderShare > 0) {
          const placeName = cityNameAtCell(battle.target) || '驻守点';
          garrisonMarchAtCell(defenderMarch, battle.target, defenderShare, now, placeName);
          defenderStayed = true;
        } else {
          state.marches.delete(defenderMarch.id);
        }
      } else if (defenderShare > 0) {
        defenderContinues = resumeMarchTowardCity(defenderMarch, defenderShare, now, battle.target);
        if (!defenderContinues) beginReturn(defenderMarch, defenderShare, now, 'battle');
      } else {
        state.marches.delete(defenderMarch.id);
      }
    } else if (defenderShare > 0) {
      beginReturn(defenderMarch, defenderShare, now, 'battle');
    } else {
      state.marches.delete(defenderMarch.id);
    }
  } else if (defender.uid && battle.cityId) {
    const returned = Math.max(0, Math.round(Number(battle.pendingReturnTroops) || 0));
    replaceCityGarrison(battle.cityId, garrisonStacksLeft);
    if (!attackerWon && returned > 0) api.addCityTroopKind(battle.cityId, 'infantry', returned);
    if (attackerWon && returned > 0) api.addTroopsToPlayer(defender.uid, returned);
  } else if (battle.neutral) {
    // 无主城的守军是城池自带的兵：战败后要把剩余守军写回城里，不能永远保持满兵
    const neutral = state.neutralCities.get(battle.cityId);
    if (neutral) {
      const units = { infantry: 0, archer: 0, cavalry: 0 };
      for (const stack of garrisonStacksLeft) {
        const type = unitTypeOf(stack.unitType) || 'infantry';
        units[type] += stack.troops;
      }
      neutral.units = units;
      neutral.troops = units.infantry + units.archer + units.cavalry;
    }
  }
  if (
    attackerWon
    && !battle.field
    && battle.cityId
    && claimUid
    && !(options && options.skipCapture)
    && typeof api.claimFallenCityRecruits === 'function'
  ) {
    api.claimFallenCityRecruits(battle.cityId, claimUid, now);
  }
  if (!battle.field && battle.cityId && battle.defenseStart !== undefined) {
    const fresh = battleCountsAt(battle, now);
    const left = attackerWon ? 0 : Math.max(0, Math.round(Number(fresh.defenseLeft) || 0));
    const kept = api.cityDefenseState(battle.cityId);
    const origin = battle.defenseOrigin !== undefined ? battle.defenseOrigin : battle.defenseStart;
    const split = attackerWon
      ? { extraLeft: 0, wallLeft: 0 }
      : { extraLeft: fresh.extraLeft, wallLeft: fresh.wallLeft };
    if (typeof api.settleLordWallShield === 'function') api.settleLordWallShield(battle.cityId, kept, origin, left, split);
    else api.writeCityDefense(battle.cityId, kept.level, split.wallLeft);
  }

  if (attackerMarch && state.marches.has(attackerMarch.id)) {
    if (attackerWon && attackerShare > 0) {
      const resumed = noteChaseResume(
        attackerMarch,
        resumeParkedChase(attackerMarch, attackerShare, now, battle.target),
      );
      const motion = !resumed && foughtChaser(attackerMarch, defenderMarch)
        ? resumeInterruptedMarch(attackerMarch, attackerShare, now, battle.target)
        : '';
      if (motion) survivorMotion = motion;
      if (!resumed && !motion) {
        if (battle.encounter && resumeAttackMarch(attackerMarch, attackerShare, now, battle.target)) {
          survivorMotion = 'marching';
          continuedCityName = attackerMarch.targetCityName || '';
        } else if (battle.encounter) garrisonMarchAtCell(attackerMarch, battle.target, attackerShare, now);
        else routeSeizeMarch(attackerMarch, attackerShare);
      }
    } else state.marches.delete(attackerMarch.id);
  }

  const supportIds = Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [];
  const supportMarches = supportIds.map((id) => state.marches.get(id)).filter(Boolean);
  for (const march of supportMarches) {
    const share = groupTroops('defender', march.id);
    if (share <= 0) {
      state.marches.delete(march.id);
      continue;
    }
    beginReturn(march, share, now, 'battle');
  }

  const attackerSupportIds = Array.isArray(battle.attackerSupportMarchIds) ? battle.attackerSupportMarchIds : [];
  const attackerSupportMarches = attackerSupportIds.map((id) => state.marches.get(id)).filter(Boolean);
  for (const march of attackerSupportMarches) {
    const share = groupTroops('attacker', march.id);
    if (!attackerWon || share <= 0) {
      state.marches.delete(march.id);
      continue;
    }
    if (battle.encounter && resumeAttackMarch(march, share, now, battle.target)) {
      survivorMotion = 'marching';
      continuedCityName = march.targetCityName || continuedCityName;
      continue;
    }
    routeSeizeMarch(march, share);
  }
  if (battle.field) releaseGroupedFieldMarches(battle, preview, now);

  const winner = takerMarch ? (takerMarch.playerName || '攻方') : (attackerWon ? battle.attacker?.name || '攻方' : battle.defender?.name || '守方');
  let text;
  if (battle.encounter) {
    const place = battle.target ? `(${battle.target.x}, ${battle.target.y})` : '野外';
    const armyLeft = (armies, pack) => (armies || []).reduce(
      (sum, _army, index) => sum + Math.max(0, Math.round(Number(pack.troops[index]) || 0)),
      0,
    );
    const survivor = attackerWon
      ? armyLeft(battle.attackerArmies, preview.attacker)
      : armyLeft(battle.defenderArmies, preview.defender);
    text = resumedChaseName
      ? `野外遭遇战结束：${winner}剩余 ${survivor} 兵，继续追击${resumedChaseName}的部队`
      : survivorMotion === 'marching'
        ? (continuedCityName
          ? `野外遭遇战结束：${winner}剩余 ${survivor} 兵，继续向「${continuedCityName}」行军`
          : `野外遭遇战结束：${winner}剩余 ${survivor} 兵，继续行军`)
        : survivorMotion === 'returning'
          ? `野外遭遇战结束：${winner}剩余 ${survivor} 兵，继续返程`
          : `野外遭遇战结束：${winner}在${place}获胜，剩余 ${survivor} 兵驻守该格`;
  } else if (attackerWon && options && options.skipCapture) {
    text = `「${battle.cityName}」交战结束：守军兵力清零，攻方剩余 ${attackerTroops} 兵撤离`;
  } else if (attackerWon && claimUid && seizeChoicePending(battle)) {
    api.holdInboundOwnCitiesForSeize(battle.cityId, claimUid, battle.target, garrisonMarchIds);
    const waiting = garrisonMarchIds.reduce((sum, id) => {
      const march = state.marches.get(id);
      return sum + Math.max(0, Math.round(Number(march && march.troops) || 0));
    }, 0);
    text = waiting > 0
      ? `「${battle.cityName}」交战结束：${winner}的部队打出最后一击，获得这座城，${waiting} 兵留在城下。占领窗口关闭前，胜利方部队不返程`
      : `「${battle.cityName}」交战结束：${winner}的部队打出最后一击，但没有剩余兵力可留守。占领窗口关闭前，胜利方部队不返程`;
  } else if (attackerWon) {
    text =
      attackerSupportTotal > 0
        ? `「${battle.cityName}」交战结束：${winner}攻下守军，剩余 ${attackerTroops} 兵返程（攻方 ${attackerShare}、援军 ${attackerSupportShare}）`
        : `「${battle.cityName}」交战结束：${winner}攻下守军，剩余 ${attackerTroops} 兵返程${defenderShare > 0 ? `，守军剩余 ${defenderShare} 兵` : ''}`;
  } else if (battle.field && defenderStayed) {
    const place = battle.target ? `(${battle.target.x}, ${battle.target.y})` : '原地';
    text = `追击结束：驻军剩余 ${defenderShare} 兵，留在${place}`;
  } else if (battle.field && defenderContinues) {
    text = defenderMarch.status === 'returning'
      ? `追击结束：${winner}剩余 ${defenderShare} 兵，继续返程`
      : `野外遭遇战结束：${winner}剩余 ${defenderShare} 兵，继续向「${defenderMarch.targetCityName || '目标'}」行军`;
  } else {
    text = `「${battle.cityName}」交战结束：${winner}守住了城池，守军剩余 ${defenderShare} 兵`;
  }
  api.sendTo(api.roundPlayerList(), { t: 'sys', text });
  if (!battle.field && !attackerWon) eliminateCommittedAttackers(battle);
  if (!battle.field) settleInboundRelief(battle, attackerWon, now);
  if (attackerWon && claimUid && !battle.field && !(options && options.skipCapture)) {
    if (battle.cityId && typeof api.cancelTasksOfCity === 'function') {
      api.cancelTasksOfCity(battle.cityId, `「${battle.cityName || '城池'}」被攻破，该城的任务已取消`);
    }
    if (battle.neutral) api.openVassalOffer(battle, claimUid);
    else api.settlePlayerCityCapture(battle, claimUid);
  }
  releaseFinishedConscriptMarches(battle, conscriptMarchIds);
  api.broadcastResources();
  broadcastMarchState();
  if (!battle.field && battle.cityId && typeof api.noteReliefBattleEnded === 'function') {
    api.noteReliefBattleEnded(battle.cityId);
  }
}

function inboundCityRelief(battle) {
  if (!battle || !battle.cityId || battle.field) return [];
  return [...state.marches.values()].filter((march) =>
    march
    && march.status === 'marching'
    && !march.battleId
    && march.targetCityId === battle.cityId
    && march.id !== battle.attackerMarchId
    && isDefenderReliefMarch(march)
  );
}

function eliminateCommittedAttackers(battle) {
  const attackerUid = battle.attacker && battle.attacker.uid;
  const rows = [...state.marches.values()].filter((march) =>
    march
    && !march.battleId
    && march.id !== battle.attackerMarchId
    && march.status !== 'marching'
    && march.status === 'garrison'
    && march.targetCityId === battle.cityId
    && isCommittedAttackerMarch(march, attackerUid)
  );
  if (!rows.length) return;
  for (const march of rows) state.marches.delete(march.id);
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `「${battle.cityName}」守军已守住城池，尚未交战的攻方部队被消灭`,
  });
}

function arriveAfterBattleDecided(march, battle, counts, now) {
  const disposition = lateArrivalDisposition(march, {
    attackerUid: battle.attacker && battle.attacker.uid,
    attackerTroops: counts.attacker,
    defenderTroops: counts.defender,
  });
  finishBattle(battle, counts.attacker, counts.defender, now);
  if (!state.marches.has(march.id)) return;
  if (disposition === 'continue') {
    startBattle(march, now);
    return;
  }
  if (disposition === 'eliminate') {
    state.marches.delete(march.id);
    return;
  }
  beginReturn(march, march.troops, now);
}

function settleInboundRelief(battle, attackerWon, now) {
  const rows = inboundCityRelief(battle);
  if (!rows.length) return;
  for (const march of rows) beginReturn(march, march.troops, now);
  const held = attackerWon ? '交战结束' : '守军已守住城池';
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `「${battle.cityName}」${held}，尚未抵达的援军回撤`,
  });
}

function parkReturningAttackerAsGarrison(march) {
  const returning = march.reliefAttackerMarchId ? state.marches.get(march.reliefAttackerMarchId) : null;
  if (!returning || returning.id === march.id) return;
  if (returning.status === 'fighting') return;
  if (returning.targetCityId && returning.targetCityId !== march.targetCityId) return;
  const troops = Math.max(0, Math.round(Number(returning.troops) || 0));
  if (troops <= 0) return;
  api.addCityStock(march.targetCityId, 'troops', troops);
  if (typeof api.refundVassalAssist === 'function') api.refundVassalAssist(returning.id, troops);
  state.marches.delete(returning.id);
}

function engageReliefCounterattack(march, now) {
  const owner = cityOwnerOf(march.targetCityId);
  const attackerUid = march.reliefAttackerUid || '';
  const heldByAttacker = !!(
    owner
    && attackerUid
    && (
      owner.uid === attackerUid
      || api.factionRootUid(owner.uid) === api.factionRootUid(attackerUid)
    )
  );
  if (!heldByAttacker || (owner && owner.uid === march.uid)) {
    march.reliefCounterattack = false;
    beginReturn(march, march.troops, now);
    return;
  }
  const existing = [...state.battles.values()].find(
    (b) => b.cityId === march.targetCityId && b.target && march.target,
  );
  march.role = 'attack';
  march.supportSide = '';
  bumpMarchStruct(march);
  if (
    existing
    && existing.attacker
    && api.factionRootUid(existing.attacker.uid) === api.factionRootUid(march.uid)
  ) {
    march.reliefCounterattack = false;
    addAttackerSupportToBattle(march, existing, now);
    return;
  }
  startBattle(march, now);
  march.reliefCounterattack = false;
}

function spawnSupportForBattle(battle, defenderUid, now) {
  // 领主、附庸、内阁都不会因为关系城被打而自动出兵。列表恒为空。
  if (!defenderUid) return;
  const vassalUids = [];
  const ownVassals = state.vassals && state.vassals.get ? state.vassals.get(defenderUid) : null;
  if (ownVassals) for (const uid of ownVassals) vassalUids.push(uid);
  const lordUids = [];
  if (state.vassals) {
    for (const [lordUid, set] of state.vassals) {
      if (set && set.has && set.has(defenderUid)) lordUids.push(lordUid);
    }
  }
  const relations = autoReinforceUids({ vassalUids, lordUids });
  if (!relations.length) return;

  const map = api.roomMap();
  if (!map) return;
  for (const uid of relations) {
    const p = state.players.get(uid);
    if (!p || uid === battle.attacker?.uid || boatsActive(uid)) continue;
    const city = api.playerCity(p);
    const from = cityCore(map, city);
    if (!from) continue;
    const available = api.freeTroopsOfCity(uid, city.id);
    const sendCount = Math.max(1, Math.floor(available * 0.5));
    if (sendCount <= 0 || sendCount > available) continue;
    const path = pacedPath(map, from, battle.target, uid, city && city.id, 'attack');
    if (!path) continue;
    const timing = marchTiming(path, uid, marchTileMs(), city && city.id);
    const duration = timing.duration;
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'support',
      supportSide: 'defender',
      status: 'marching',
      targetCityId: battle.cityId,
      targetCityName: battle.cityName,
      target: battle.target,
      home: from,
      homeCityName: city.name || '',
      originCityId: city.id,
      from,
      path,
      speedMs: timing.speedMs,
      stepMs: timing.stepMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: sendCount,
      initialTroops: sendCount,
      battleId: '',
    };
    stampCityArmyName(march, city);
    api.addCityStock(city.id, 'troops', -sendCount);
    state.marches.set(id, march);
    send(p.ws, { t: 'toast', text: `「${battle.cityName}」遭到攻击，你的城池已派出 ${sendCount} 兵支援` });
  }
}

function rejectLordReinforcement(uid, march, now) {
  if (typeof api.lordRejectsReinforcement !== 'function' || !api.lordRejectsReinforcement(uid)) return false;
  if (march) beginReturn(march, march.troops, now, 'battle');
  const owner = state.players.get(uid);
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${owner ? owner.name : '该玩家'} 正处于破釜沉舟，不能被增援`,
  });
  return true;
}

function boatsActive(uid) {
  return typeof api.lordRejectsReinforcement === 'function' && api.lordRejectsReinforcement(uid);
}

function rejectBoatsMarch(march, now) {
  if (!march || !boatsActive(march.uid)) return false;
  beginReturn(march, march.troops, now, 'battle');
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${march.playerName || '该玩家'} 正处于破釜沉舟，部队不能作为援军或进入混战`,
  });
  return true;
}

/**
 * 破釜沉舟生效时，持有者的部队不能加入已有交战。
 * 第三方不能站到持有者一边：只攻打持有者；两边都在破釜沉舟时单独成为一方。
 * 返回 true 表示这次到达已经处理完。
 */
function placeBoatsArrival(march, battle, now, alliedSide) {
  if (rejectBoatsMarch(march, now)) return true;
  if (alliedSide === 'party') {
    const party = (battle.parties || []).find((item) => item && sameBattleFaction(march.uid, item.uid) && boatsActive(item.uid));
    if (party) {
      rejectLordReinforcement(party.uid, march, now);
      return true;
    }
  }
  if (alliedSide) return false;
  const attackerBoats = !!(battle.attacker && boatsActive(battle.attacker.uid));
  const defenderBoats = !!(battle.defender && boatsActive(battle.defender.uid));
  if (attackerBoats && defenderBoats) {
    addPartyToBattle(march, battle, now);
    return true;
  }
  if (attackerBoats) {
    addSupportToBattle(march, battle, now);
    return true;
  }
  if (defenderBoats) {
    march.reliefCounterattack = false;
    addAttackerSupportToBattle(march, battle, now);
    return true;
  }
  return false;
}

function revealHiddenMarch(march) {
  if (!march || march.hidden !== true) return;
  march.hidden = false;
  bumpMarchStruct(march);
}

function prepareMarchContact(march) {
  if (!march) return 0;
  revealHiddenMarch(march);
  const decoy = Math.max(0, Math.round(Number(march.decoyTroops) || 0));
  if (decoy > 0) {
    march.decoyTroops = 0;
    march.troops = Math.max(0, Math.round(Number(march.troops) || 0) - decoy);
    march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0) - decoy);
    bumpMarchStruct(march);
  }
  return Math.max(0, Math.round(Number(march.troops) || 0));
}

function addSupportToBattle(march, battle, now) {
  if (rejectBoatsMarch(march, now)) return;
  if (battle && battle.defender && rejectLordReinforcement(battle.defender.uid, march, now)) return;
  const counts = battleCountsAt(battle, now);
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = counts.defender;
  if (counts.done || battleSideCount(counts) < 2) {
    arriveAfterBattleDecided(march, battle, counts, now);
    return;
  }
  freezeBattleCounts(battle, counts, now);

  const defenderBefore = counts.defender;
  battle.supportBase = defenderBefore;
  battle.supportTotal = (Number(battle.supportTotal) || 0) + march.troops;
  applyBattleLossRule(battle);
  battle.supportMarchIds.push(march.id);
  appendGroupArmy(battle, 'defender', march);
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
  revealHiddenMarch(march);
  march.status = 'fighting';
  bumpMarchStruct(march);
  march.battleId = battle.id;
  bumpMarchStruct(march);
  march.chaseTargetId = '';
  bumpMarchStruct(march);
  const where = battle.field ? `「野战」(${battle.target?.x},${battle.target?.y})` : `「${battle.cityName}」`;
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `援军抵达${where}，${march.playerName} 的 ${march.troops} 兵加入守军，折损按新兵力继续`,
  });
  broadcastMarchState();
}

function addAttackerSupportToBattle(march, battle, now) {
  if (rejectBoatsMarch(march, now)) return;
  if (battle && battle.attacker && rejectLordReinforcement(battle.attacker.uid, march, now)) return;
  const counts = battleCountsAt(battle, now);
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = counts.defender;
  if (counts.done || battleSideCount(counts) < 2) {
    arriveAfterBattleDecided(march, battle, counts, now);
    return;
  }
  freezeBattleCounts(battle, counts, now);

  const attackerBefore = counts.attacker;
  if (!Number(battle.attackerSplitBase)) battle.attackerSplitBase = attackerBefore;
  battle.attackerSupportTotal = (Number(battle.attackerSupportTotal) || 0) + march.troops;
  applyBattleLossRule(battle);
  if (!Array.isArray(battle.attackerSupportMarchIds)) battle.attackerSupportMarchIds = [];
  battle.attackerSupportMarchIds.push(march.id);
  appendGroupArmy(battle, 'attacker', march);
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
  revealHiddenMarch(march);
  march.status = 'fighting';
  bumpMarchStruct(march);
  march.battleId = battle.id;
  bumpMarchStruct(march);
  march.chaseTargetId = '';
  bumpMarchStruct(march);
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `攻方援军抵达「${battle.cityName}」，${march.playerName} 的 ${march.troops} 兵加入进攻，折损按新兵力继续`,
  });
  broadcastMarchState();
}

function joinBattleWithAttackerSupport(march, now) {
  const battle =
    [...state.battles.values()].find((b) => b.cityId === march.targetCityId && b.target && march.target) || null;
  if (!battle) {
    if (march.reliefCounterattack) {
      engageReliefCounterattack(march, now);
      return;
    }
    beginReturn(march, march.troops, now);
    return;
  }
  if (!absorbCityAmbush(march)) return;
  addAttackerSupportToBattle(march, battle, now);
}

function joinBattleWithSupport(march, now) {
  const battle =
    [...state.battles.values()].find((b) => b.cityId === march.targetCityId && b.target && march.target) || null;
  if (!battle) {
    if (march.reliefCounterattack) {
      engageReliefCounterattack(march, now);
      return;
    }
    beginReturn(march, march.troops, now);
    return;
  }
  if (
    march.reliefCounterattack
    && battle.attacker
    && api.factionRootUid(battle.attacker.uid) === api.factionRootUid(march.uid)
  ) {
    march.role = 'attack';
    march.supportSide = '';
    bumpMarchStruct(march);
    march.reliefCounterattack = false;
    if (!absorbCityAmbush(march)) return;
    addAttackerSupportToBattle(march, battle, now);
    return;
  }
  addSupportToBattle(march, battle, now);
}

function battleSideCount(counts) {
  let total = (Number(counts && counts.attacker) > 0 ? 1 : 0) + (Number(counts && counts.defender) > 0 ? 1 : 0);
  if (counts && counts.defenseHolds) total += 1;
  for (const troops of (counts && counts.parties) || []) {
    if (Number(troops) > 0) total += 1;
  }
  return total;
}

function freezeBattleCounts(battle, counts, now) {
  commitGroupArmies(battle, counts, now);
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  parties.forEach((party, index) => {
    const next = Math.max(0, Number((counts.parties || [])[index]) || 0);
    const prev = Math.max(0, Math.round(Number(party.initial) || 0));
    addCombatLoss(battle, party.uid, prev - next);
    if (prev > 0 && next <= 0) notifyPartyWiped(battle, party);
    party.initial = next;
    party.troops = party.initial;
  });
}

function sameBattleFaction(uid, other) {
  if (uid === undefined || uid === null || uid === '') return false;
  if (other === undefined || other === null || other === '') return false;
  return api.factionRootUid(uid) === api.factionRootUid(other);
}

function battleFactionOf(battle, march) {
  if (!battle || !march) return '';
  if (battle.attacker && sameBattleFaction(march.uid, battle.attacker.uid)) return 'attacker';
  if (march.claimUid && battle.attacker && sameBattleFaction(march.claimUid, battle.attacker.uid)) return 'attacker';
  if (battle.defender && sameBattleFaction(march.uid, battle.defender.uid)) return 'defender';
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  if (parties.some((party) => sameBattleFaction(march.uid, party.uid))) return 'party';
  return '';
}

function rememberPartyTroops(battle, counts) {
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  parties.forEach((party, index) => {
    party.troops = Math.max(0, Number((counts.parties || [])[index]) || 0);
  });
}

function deleteMarchIds(ids) {
  for (const id of ids || []) {
    if (state.marches.has(id)) state.marches.delete(id);
  }
}

function sideMarchIds(battle, side) {
  if (side === 'attacker') {
    return [battle.attackerMarchId, ...(battle.attackerSupportMarchIds || [])].filter(Boolean);
  }
  if (side === 'defender') {
    return [battle.defenderMarchId, ...(battle.supportMarchIds || [])].filter(Boolean);
  }
  return [];
}

function continueMultiBattle(battle, counts, now) {
  // 先把各支部队收成当前剩余，再清掉归零的一方。只改总数并重开计时的话，
  // 下一拍仍按原来的初始兵力重算，已经打掉的兵会被加回去。
  commitGroupArmies(battle, counts, now);
  const names = [];
  if (counts.eliminatedAttacker) {
    names.push(battle.attacker && battle.attacker.name || '攻方');
    noteEliminatedSide(battle, counts, 'attacker');
    deleteMarchIds(sideMarchIds(battle, 'attacker'));
    battle.attackerMarchId = '';
    battle.attackerSupportMarchIds = [];
    battle.attackerSupportTotal = 0;
    battle.attackerOwnInitial = 0;
    battle.attackerSplitBase = 0;
  }
  if (counts.eliminatedDefender) {
    names.push(battle.defender && battle.defender.name || '守方');
    noteEliminatedSide(battle, counts, 'defender');
    deleteMarchIds(sideMarchIds(battle, 'defender'));
    battle.defenderMarchId = '';
    battle.supportMarchIds = [];
    battle.supportTotal = 0;
    battle.supportBase = 0;
    if (!battle.field && battle.cityId) api.setCityTroops(battle.cityId, 0);
  }
  const kept = [];
  (battle.parties || []).forEach((party, index) => {
    if ((counts.eliminatedParties || [])[index]) {
      names.push(party.name || '第三方');
      addCombatLoss(battle, party.uid, Math.max(0, Math.round(Number(party.initial) || 0)));
      notifyPartyWiped(battle, party);
      deleteMarchIds(party.marchIds);
      return;
    }
    const nextParty = Math.max(0, Number((counts.parties || [])[index]) || 0);
    addCombatLoss(battle, party.uid, Math.max(0, Math.round(Number(party.initial) || 0)) - nextParty);
    party.initial = nextParty;
    party.troops = party.initial;
    kept.push(party);
  });
  battle.parties = kept;
  battle.initialAttacker = counts.eliminatedAttacker ? 0 : Math.max(0, Number(counts.attacker) || 0);
  battle.initialDefender = counts.eliminatedDefender ? 0 : Math.max(0, Number(counts.defender) || 0);
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
  battle.startedAt = now;
  if (names.length) {
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `${names.join('、')} 兵力归零，退出交战，其余各方继续`,
    });
  }
}

function promotePartyToAttacker(battle, party, troops) {
  deleteMarchIds(sideMarchIds(battle, 'attacker'));
  if (battle.field) deleteMarchIds(sideMarchIds(battle, 'defender'));
  const marches = (party.marchIds || []).map((id) => state.marches.get(id)).filter(Boolean);
  const primary = marches[0] || null;
  const support = marches.slice(1);
  const supportTroops = support.reduce((sum, march) => sum + Math.max(0, Math.round(Number(march.troops) || 0)), 0);
  const ownTroops = Math.max(0, troops - supportTroops);
  battle.attacker = { uid: party.uid, id: party.playerId || '', name: party.name || '第三方' };
  battle.attackerMarchId = primary ? primary.id : '';
  battle.claimUid = primary ? (primary.claimUid || primary.uid) : party.uid;
  battle.attackerSupportMarchIds = support.map((march) => march.id);
  battle.attackerSupportTotal = supportTroops;
  battle.attackerOwnInitial = ownTroops;
  battle.attackerSplitBase = ownTroops;
  battle.initialAttacker = troops;
  battle.attackerTroops = troops;
  battle.initialDefender = 0;
  battle.defenderTroops = 0;
  if (primary) primary.troops = ownTroops;
}

function dropOtherParties(battle, keep) {
  for (const party of battle.parties || []) {
    if (party === keep) continue;
    deleteMarchIds(party.marchIds);
  }
  battle.parties = [];
}

function concludeMultiBattle(battle, counts, now) {
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  if (!battle.lossesNoted) {
    const preview = previewGroupArmies(battle, counts);
    rememberArmyLosses(battle, battle.attackerArmies, preview.attacker.troops);
    rememberArmyLosses(battle, battle.defenderArmies, preview.defender.troops);
    parties.forEach((party, index) => {
      const left = Math.max(0, Number((counts.parties || [])[index]) || 0);
      addCombatLoss(battle, party.uid, Math.max(0, Math.round(Number(party.initial) || 0)) - left);
    });
    battle.lossesNoted = true;
  }
  let winner = null;
  let winnerTroops = 0;
  parties.forEach((party, index) => {
    const troops = Math.max(0, Number((counts.parties || [])[index]) || 0);
    if (troops > 0 && !winner) {
      winner = party;
      winnerTroops = troops;
    }
  });
  if (counts.attacker > 0) {
    dropOtherParties(battle, null);
    finishBattle(battle, counts.attacker, 0, now);
    return;
  }
  if (counts.defender > 0) {
    dropOtherParties(battle, null);
    finishBattle(battle, 0, counts.defender, now);
    return;
  }
  if (winner) {
    dropOtherParties(battle, winner);
    promotePartyToAttacker(battle, winner, winnerTroops);
    finishBattle(battle, winnerTroops, 0, now);
    return;
  }
  dropOtherParties(battle, null);
  finishBattle(battle, 0, 0, now);
}

function addPartyToBattle(march, battle, now) {
  if (rejectBoatsMarch(march, now)) return;
  const counts = battleCountsAt(battle, now);
  battle.attackerTroops = counts.attacker;
  battle.defenderTroops = counts.defender;
  rememberPartyTroops(battle, counts);
  if (counts.done || battleSideCount(counts) < 2) {
    arriveAfterBattleDecided(march, battle, counts, now);
    return;
  }
  freezeBattleCounts(battle, counts, now);
  if (!Array.isArray(battle.parties)) battle.parties = [];
  let party = battle.parties.find((item) => sameBattleFaction(march.uid, item.uid));
  const fresh = !party;
  if (!party) {
    party = {
      id: `S-${march.id}`,
      uid: march.uid,
      playerId: march.playerId || '',
      name: march.playerName || '第三方',
      initial: 0,
      troops: 0,
      marchIds: [],
    };
    battle.parties.push(party);
  }
  party.initial = Math.max(0, Number(party.initial) || 0) + Math.max(0, Math.round(Number(march.troops) || 0));
  party.troops = party.initial;
  party.marchIds.push(march.id);
  revealHiddenMarch(march);
  march.status = 'fighting';
  bumpMarchStruct(march);
  march.battleId = battle.id;
  bumpMarchStruct(march);
  march.chaseTargetId = '';
  bumpMarchStruct(march);
  battle.startedAt = now;
  const sides = battleSideCount(battleCountsAt(battle, now));
  const where = battle.field
    ? `在 (${battle.target?.x}, ${battle.target?.y})`
    : `「${battle.cityName || '城池'}」`;
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: fresh
      ? `${where}${march.playerName} 的 ${march.troops} 兵加入交战，现在 ${sides} 方，各方按间隔各减 1 兵`
      : `${where}${march.playerName} 的 ${march.troops} 兵加入 ${party.name} 一方，折损按各方兵力继续`,
  });
  broadcastMarchState();
}

function joinOpenBattle(march, battle, now) {
  if (rejectBoatsMarch(march, now)) return;
  notifyCombatJoin(march, battle);
  ensureGroupArmies(battle);
  const sameAttacker = !!(battle.attacker && sameBattleFaction(march.uid, battle.attacker.uid));
  const sameDefender = !!(battle.defender && sameBattleFaction(march.uid, battle.defender.uid));
  if (!sameAttacker && !sameDefender && placeBoatsArrival(march, battle, now, '')) return;
  const group = hostileGroup(battle, march);
  if (group === 'defender') {
    addSupportToBattle(march, battle, now);
    return;
  }
  march.reliefCounterattack = false;
  addAttackerSupportToBattle(march, battle, now);
}

function joinPassingBattles(now) {
  let changed = false;
  const map = api.roomMap();
  const battles = snapshotValues(scanBattles, state.battles);
  for (let b = 0; b < battles.length; b += 1) {
    const battle = battles[b];
    if (!battle || !battle.field || !battle.target || battle.estate) continue;
    const marches = snapshotValues(scanMarches, state.marches);
    for (let m = 0; m < marches.length; m += 1) {
      const march = marches[m];
      if (!state.battles.has(battle.id) || !state.marches.has(march.id)) continue;
      if (!canMeetOnCell(march)) continue;
      const cell = encounterCell(march, now, map);
      if (!cell || !sameCell(cell, battle.target)) continue;
      joinOpenBattle(march, battle, now);
      changed = true;
    }
  }
  return changed;
}

function garrisonStacks(cityId, defender, total) {
  const fallback = Math.max(0, Math.round(Number(total) || 0));
  if (!defender) {
    const units = typeof api.neutralCityUnits === 'function' ? api.neutralCityUnits(cityId) : null;
    if (units) {
      const ranks = { infantry: 0, archer: 1, cavalry: 2 };
      return ['infantry', 'archer', 'cavalry']
        .filter((type) => (units[type] || 0) > 0)
        .map((type) => ({
          marchId: '',
          garrison: true,
          unitType: type,
          joinedAt: ranks[type],
          initial: units[type],
        }));
    }
    return fallback > 0
      ? [{ marchId: '', garrison: true, unitType: 'infantry', joinedAt: 0, initial: fallback }]
      : [];
  }
  const counts = typeof api.troopCountsOfCity === 'function'
    ? api.troopCountsOfCity(cityId)
    : { infantry: fallback, archer: 0, cavalry: 0 };
  const ranks = { infantry: 0, archer: 1, cavalry: 2 };
  const stacks = ['infantry', 'archer', 'cavalry']
    .filter((type) => (counts[type] || 0) > 0)
    .map((type) => ({
      marchId: '',
      garrison: true,
      unitType: type,
      joinedAt: ranks[type],
      initial: counts[type],
    }));
  if (stacks.length) return stacks;
  return fallback > 0
    ? [{ marchId: '', garrison: true, unitType: 'infantry', joinedAt: 0, initial: fallback }]
    : [];
}

function absorbCityAmbush(march) {
  if (!march || typeof api.triggerCityAttackAmbush !== 'function') return true;
  api.triggerCityAttackAmbush(march);
  if ((Number(march.troops) || 0) > 0) return true;
  state.marches.delete(march.id);
  broadcastMarchState();
  return false;
}

function startBattle(march, now) {
  const map = api.roomMap();
  if (!map) {
    beginReturn(march, march.troops, now);
    return;
  }
  prepareMarchContact(march);
  if ((Number(march.troops) || 0) <= 0) {
    state.marches.delete(march.id);
    broadcastMarchState();
    return;
  }
  const claimUid = march.claimUid || march.uid;
  const pending = api.pendingCityBreakOffer(march.targetCityId, claimUid);
  if (pending && shouldRecallOnCityBreak(march, claimUid)) {
    if (pending.canVassal === false) {
      holdAttackerForSeize(march, march.troops, march.target);
      march.seizeOfferId = pending.id;
      if (api.marchFromOwnCity(march, pending.attackerUid) && !conscriptedMarch(march)) {
        api.attachMarchToSeizeOffer(pending, march, march.target);
      } else {
        if (!Array.isArray(pending.waitingReturnMarchIds)) pending.waitingReturnMarchIds = [];
        if (!pending.waitingReturnMarchIds.includes(march.id)) pending.waitingReturnMarchIds.push(march.id);
      }
      return;
    }
    if (!api.attachMarchToSeizeOffer(pending, march, march.target)) {
      beginReturn(march, march.troops, now, 'capture');
    }
    return;
  }
  // 双城出征时两路部队到达时间可能不同：后到的一路并入已开启的攻方战斗。
  const existingBattle = [...state.battles.values()].find(
    (b) => b.cityId === march.targetCityId && b.target && march.target,
  );
  if (existingBattle) {
    // 直接攻打已经开打的城：并进攻方。追击不走这里，按被追的部队决定攻守。
    let side = battleFactionOf(existingBattle, march);
    if (!side) side = 'attacker';
    const sameSide = side === 'attacker' || joinsOngoingAttack(
      march,
      existingBattle.attacker && existingBattle.attacker.uid,
      side === 'attacker',
    );
    const allied = sameSide ? 'attacker' : side === 'defender' ? 'defender' : side === 'party' ? 'party' : '';
    if (sameSide && !absorbCityAmbush(march)) {
      api.cancelCapitalMoveOnCityAttack(march.targetCityId);
      return;
    }
    if (placeBoatsArrival(march, existingBattle, now, allied)) {
      api.cancelCapitalMoveOnCityAttack(march.targetCityId);
      return;
    }
    if (sameSide) {
      march.reliefCounterattack = false;
      addAttackerSupportToBattle(march, existingBattle, now);
    } else if (side === 'defender') {
      addSupportToBattle(march, existingBattle, now);
    } else {
      addPartyToBattle(march, existingBattle, now);
    }
    api.cancelCapitalMoveOnCityAttack(march.targetCityId);
    return;
  }
  // 先到的一路可能已经攻下该城；后到的一路不再攻打自己的新领地。
  // 守方驰援是来打原攻方的，城已归攻方时不能按友军把他们送回去。
  const currentOwner = cityOwnerOf(march.targetCityId);
  if (!march.reliefCounterattack && currentOwner && api.factionRootUid(currentOwner.uid) === api.factionRootUid(march.uid)) {
    beginReturn(march, march.troops, now);
    return;
  }
  const shieldBlock = api.occupationShieldBlock(march.targetCityId);
  if (shieldBlock) {
    beginReturn(march, march.troops, now);
    const ws = sessions.get(String(march.uid))?.ws;
    if (ws && ws.readyState === 1) send(ws, { t: 'toast', text: shieldBlock });
    api.sendTo(api.roundPlayerList(), { t: 'sys', text: `${march.playerName} 的部队抵达「${march.targetCityName}」，${shieldBlock}` });
    broadcastMarchState();
    return;
  }
  const defender = cityOwnerOf(march.targetCityId);
  const neutral = !defender ? state.neutralCities.get(march.targetCityId) || null : null;
  if (march.reliefCounterattack) parkReturningAttackerAsGarrison(march);
  api.cancelCapitalMoveOnCityAttack(march.targetCityId);
  if (typeof api.discardMainCityDecoys === 'function') api.discardMainCityDecoys(march.targetCityId);
  if (!absorbCityAmbush(march)) return;
  // 守军只算被打这座城自己的兵，不把玩家其他城的兵力算进来
  const defenderTroops = defender ? api.troopsOfCity(march.targetCityId) : api.neutralCityTroops(march.targetCityId);
  const wall = api.cityDefenseState(march.targetCityId);
  const usesExtra = typeof api.cityHasWallShield === 'function' && api.cityHasWallShield(march.targetCityId);
  const extraHp = usesExtra && typeof api.lordWallShield === 'function'
    ? Math.max(0, Math.round(Number(api.lordWallShield(march.targetCityId)) || 0))
    : 0;
  const wallHp = Math.max(0, Math.round(Number(wall.hp) || 0));
  const defenseHp = wallHp + extraHp;
  if (!defender && defenderTroops <= 0 && defenseHp <= 0) {
    const claimUid = march.claimUid || march.uid;
    const ownCity = marchFromOwnCity(march, claimUid) && !conscriptedMarch(march);
    holdAttackerForSeize(march, march.troops, march.target);
    let opened = false;
    try {
      opened = api.openVassalOffer({
        neutral: true,
        cityId: march.targetCityId,
        cityName: march.targetCityName,
        target: march.target,
        attackerMarchId: march.id,
        garrisonMarchIds: ownCity ? [march.id] : [],
        waitingReturnMarchIds: ownCity ? [] : [march.id],
        defender: null,
      }, claimUid) === true;
    } catch (err) {
      console.error(`[城破] 「${march.targetCityName}」打开选择失败：${err.message}`);
    }
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: opened
        ? `「${march.targetCityName}」无守军，已抵达的部队留在城下，请选择劫掠或占领。占领窗口关闭前，胜利方部队不返程`
        : `「${march.targetCityName}」没有守军，${march.playerName} 的部队抵达后未遇抵抗，开始返程`,
    });
    api.broadcastResources();
    broadcastMarchState();
    return;
  }

  const id = `B-${String(state.nextBattleId++).padStart(3, '0')}`;
  const battle = {
    id,
    cityId: march.targetCityId,
    cityName: march.targetCityName,
    target: march.target,
    attacker: { uid: march.uid, id: march.playerId, name: march.playerName },
    defender: defender
      ? { uid: defender.uid, id: defender.id, name: defender.name }
      : { uid: null, id: 'NEUTRAL', name: neutral ? `${neutral.name}中立守军` : '中立守军' },
    neutral: !defender,
    attackerMarchId: march.id,
    attackerTroops: march.troops,
    defenderTroops,
    defenseStart: defenseHp,
    defenseOrigin: defenseHp,
    defenseLeft: defenseHp,
    ...(usesExtra ? {
      defenseExtraStart: extraHp,
      defenseWallStart: wallHp,
      defenseExtraLeft: extraHp,
      defenseWallLeft: wallHp,
    } : {}),
    initialAttacker: march.troops,
    initialDefender: defenderTroops,
    attackerOwnInitial: march.troops,
    attackerSupportMarchIds: [],
    attackerSupportTotal: 0,
    attackerSplitBase: 0,
    attackerArmies: [{
      marchId: march.id,
      initial: march.troops,
      unitType: unitTypeOf(march.unitType) || 'infantry',
      joinedAt: now,
    }],
    attackerCursor: 0,
    defenderArmies: garrisonStacks(march.targetCityId, defender, defenderTroops),
    defenderCursor: 0,
    startedAt: now,
    lossIntervalMs: battleLossIntervalMs(),
    lossTiers: battleLossTiersOf(),
    damageLevels: battleDamageLevelsOf(),
    supportMarchIds: [],
    supportBase: 0,
    supportTotal: 0,
  };
  state.battles.set(id, battle);
  notifyBattleOpened(battle, 'siege');
  march.status = 'fighting';
  bumpMarchStruct(march);
  march.battleId = id;
  bumpMarchStruct(march);
  if (defenderTroops <= 0 && defenseHp <= 0) {
    // 玩家城 0 兵且没有城防：不等交战计时，直接判攻方获胜并进入劫掠/附庸选择
    finishBattle(battle, march.troops, 0, now);
    return;
  }
  const defenseText = usesExtra
    ? `，额外城防 ${extraHp}，城防 ${wallHp}`
    : (defenseHp > 0 ? `，城防可抵消 ${defenseHp} 兵` : '');
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `「${march.targetCityName}」交战开始：${march.playerName} ${march.troops} 兵 对阵 ${
      defender ? defender.name : battle.defender.name
    } ${defenderTroops} 兵${defenseText}`,
  });
  if (defender) spawnSupportForBattle(battle, defender.uid, now);
  broadcastMarchState();
  api.broadcastResources();
}

function retargetChase(chase, cell, now, changedFlag) {
  const map = api.roomMap();
  const own = marchCellAt(chase, now) || chase.from;
  if (!map || !own || !cell) {
    beginReturn(chase, chase.troops, now);
    if (changedFlag) changedFlag.value = true;
    return false;
  }
  const path = pacedPath(map, own, cell, chase.uid, chase.originCityId || marchOriginCityId(chase), 'attack');
  if (!path || path.length < 1) {
    beginReturn(chase, chase.troops, now);
    if (changedFlag) changedFlag.value = true;
    return false;
  }
  chase.from = own;
  chase.path = path;
  chase.target = { x: cell.x, y: cell.y };
  const base = Number(chase.baseSpeedMs) > 0 ? carriedMarchSpeed(chase) : marchTileMs();
  stampMarchTiming(chase, path, now, base);
  if (changedFlag) changedFlag.value = true;
  return true;
}

function tickChases(now, changed) {
  const marches = snapshotValues(scanMarches, state.marches);
  for (let i = 0; i < marches.length; i += 1) {
    const chase = marches[i];
    if (!state.marches.has(chase.id)) continue;
    if (chase.role !== 'chase' || chase.status !== 'marching') continue;

    const target = chase.chaseTargetId ? state.marches.get(chase.chaseTargetId) : null;
    if (!target) {
      // 目标已被消灭 / 已回城：追击部队回撤（规则 6）
      chase.chaseTargetId = '';
      beginReturn(chase, chase.troops, now);
      changed.value = true;
      continue;
    }

    const ownCell = marchCellAt(chase, now);

    // 已经进入的空地，包括两次采样之间跨过的格子。下一格还没走进去就不开战。
    const block = chasePathBlock(chase, now);
    if (block && startFieldBattle(chase, block.other, block.cell, now, true)) {
      changed.value = true;
      continue;
    }

    // 目标正在交战：追击攻方则加入守方，追击守方或守方驰援则加入攻方。
    if (target.status === 'fighting') {
      const battle = target.battleId ? state.battles.get(target.battleId) : null;
      if (!battle) {
        chase.chaseTargetId = '';
        beginReturn(chase, chase.troops, now);
        changed.value = true;
        continue;
      }
      if (ownCell && hexDistance(ownCell, battle.target) <= CHASE_CONTACT_DISTANCE) {
        if (boatsActive(chase.uid)) rejectBoatsMarch(chase, now);
        else {
          ensureGroupArmies(battle);
          let group = hostileGroup(battle, chase);
          const attackerBoats = !!(
            battle.attacker
            && boatsActive(battle.attacker.uid)
            && !sameBattleFaction(chase.uid, battle.attacker.uid)
          );
          const defenderBoats = !!(
            battle.defender
            && boatsActive(battle.defender.uid)
            && !sameBattleFaction(chase.uid, battle.defender.uid)
          );
          if (group === 'defender' && defenderBoats) group = 'attacker';
          else if (group === 'attacker' && attackerBoats) group = 'defender';
          if (group === 'defender') addSupportToBattle(chase, battle, now);
          else {
            chase.reliefCounterattack = false;
            addAttackerSupportToBattle(chase, battle, now);
          }
        }
        changed.value = true;
        continue;
      }
      if (!chase.target || chase.target.x !== battle.target.x || chase.target.y !== battle.target.y) {
        retargetChase(chase, battle.target, now, changed);
      }
      continue;
    }

    if (!chaseableMarchStatus(chase, target)) {
      chase.chaseTargetId = '';
      beginReturn(chase, chase.troops, now);
      changed.value = true;
      continue;
    }

    // 规则 6：目标被召回并即将抵达出发点。若两者同时到达，就在出发点交战
    if (target.status === 'returning' && now >= (Number(target.arriveAt) || 0) - 1000) {
      const targetPath = pathOfMarch(target);
      const targetDest = targetPath[targetPath.length - 1];
      const chasePath = pathOfMarch(chase);
      const chaseDest = chasePath[chasePath.length - 1];
      const sameDest =
        targetDest && chaseDest && targetDest.x === chaseDest.x && targetDest.y === chaseDest.y;
      if (
        sameDest &&
        Math.abs((Number(chase.arriveAt) || 0) - (Number(target.arriveAt) || 0)) <= 1000
      ) {
        if (!startFieldBattle(chase, target, targetDest, now)) beginReturn(chase, chase.troops, now);
        changed.value = true;
        continue;
      }
    }

    const targetCell = marchCellAt(target, now);
    if (!targetCell) continue;

    // 同格 / 相邻格 = 追上（规则 3、5）：被追击部队停下，就地交战
    if (ownCell && hexDistance(ownCell, targetCell) <= CHASE_CONTACT_DISTANCE) {
      if (!startFieldBattle(chase, target, targetCell, now)) beginReturn(chase, chase.troops, now);
      changed.value = true;
      continue;
    }

    // 目标换格子就重算途径格子，并广播新的追击路线
    if (!chase.target || chase.target.x !== targetCell.x || chase.target.y !== targetCell.y) {
      retargetChase(chase, targetCell, now, changed);
    }
  }
}

function marchSampleSince(now) {
  if (lastMarchTickAt > 0 && now - lastMarchTickAt < 2000 && lastMarchTickAt <= now) return lastMarchTickAt;
  return now;
}

/** 当前所在的空地，以及上次采样之后已经走进的格子。还没进入的下一格不算。核心格不算空地。 */
function encounterCells(march, now, map, since) {
  const out = [];
  if (!march || !map) return out;
  if (march.status === 'garrison') {
    const cell = encounterCell(march, now, map);
    if (cell && !isCityCoreCell(map, cell)) out.push(cell);
    return out;
  }
  const here = marchHopState(march, now);
  const prev = marchHopState(march, since == null ? now : since);
  const path = here.path.length ? here.path : prev.path;
  if (!path.length) return out;
  const lo = Math.min(prev.index, here.index);
  const hi = Math.max(prev.index, here.index);
  for (let i = lo; i <= hi; i += 1) {
    const cell = path[i];
    if (!cell || isCityCoreCell(map, cell)) continue;
    if (!out.some((item) => sameCell(item, cell))) out.push(cell);
  }
  return out;
}

/** 追击已经进入的空地上，有没有追击目标以外的非己方部队。 */
function chasePathBlock(chase, now) {
  const map = api.roomMap();
  if (!map || !chase) return null;
  const since = marchSampleSince(now);
  const cells = encounterCells(chase, now, map, since);
  if (!cells.length) return null;
  for (const other of state.marches.values()) {
    if (!other || other.id === chase.id || other.id === chase.chaseTargetId) continue;
    if (!canMeetOnCell(other) || marchesAreFriendly(chase, other)) continue;
    const otherCells = encounterCells(other, now, map, since);
    for (let i = 0; i < cells.length; i += 1) {
      if (otherCells.some((cell) => sameCell(cell, cells[i]))) return { other, cell: cells[i] };
    }
  }
  return null;
}

function tickNonCoreEncounters(now) {
  const map = api.roomMap();
  if (!map) return false;
  const since = marchSampleSince(now);
  scanMarchesB.length = 0;
  for (const m of state.marches.values()) {
    if (canMeetOnCell(m)) scanMarchesB.push(m);
  }
  const marches = scanMarchesB;
  let started = false;
  for (let i = 0; i < marches.length; i++) {
    const a = marches[i];
    if (!state.marches.has(a.id) || a.battleId) continue;
    const cellsA = encounterCells(a, now, map, since);
    if (!cellsA.length) continue;
    for (let j = i + 1; j < marches.length; j++) {
      const b = marches[j];
      if (!state.marches.has(b.id) || b.battleId) continue;
      if (marchesAreFriendly(a, b)) continue;
      const cellsB = encounterCells(b, now, map, since);
      const cell = cellsA.find((left) => cellsB.some((right) => sameCell(left, right)));
      if (!cell) continue;
      if (!startFieldBattle(a, b, cell, now, true)) continue;
      started = true;
      break;
    }
  }
  return started;
}

function estateBattleOn(cell) {
  if (!cell) return null;
  const key = `${cell.x},${cell.y}`;
  return [...state.battles.values()].find((item) => item && item.estate && item.estateKey === key) || null;
}

function rebaseEstateBattle(battle, now) {
  battleCountsAt(battle, now);
  const sum = (armies) => (armies || []).reduce((total, army) => {
    const live = Number.isFinite(Number(army && army.live)) ? Number(army.live) : Number(army && army.initial) || 0;
    army.initial = Math.max(0, Math.round(live));
    return total + army.initial;
  }, 0);
  battle.initialAttacker = sum(battle.attackerArmies);
  battle.initialDefender = sum(battle.defenderArmies);
  battle.attackerTroops = battle.initialAttacker;
  battle.defenderTroops = battle.initialDefender;
  battle.startedAt = now;
}

function rememberEstateDefense(battle) {
  const army = (battle.defenderArmies || []).find((item) => item && item.structure);
  if (!army || !battle.target || typeof api.setEstateDefense !== 'function') return;
  const left = Number.isFinite(Number(army.live)) ? army.live : army.initial;
  api.setEstateDefense(battle.target.x, battle.target.y, left);
}

function ownerGarrisonsOn(row, cell, now) {
  const list = [];
  for (const other of state.marches.values()) {
    if (!other || other.battleId || other.status !== 'garrison') continue;
    const at = marchCellAt(other, now);
    if (!at || at.x !== cell.x || at.y !== cell.y) continue;
    if (typeof api.estateFriendly !== 'function' || !api.estateFriendly(other, row.ownerUid)) continue;
    list.push(other);
  }
  return list;
}

function estateDefenderIdentity(cityId, uid) {
  const player = uid ? (state.players.get(uid) || state.players.get(Number(uid))) : null;
  if (player) return { uid: player.uid, id: player.id, name: player.name || '城主' };
  return { uid: uid || null, id: '', name: '城主' };
}

function openEstateBattle(march, row, cell, now) {
  const label = row.kind === 'market' ? '市场' : '农庄';
  const defenders = ownerGarrisonsOn(row, cell, now);
  const defenderArmies = defenders.map((item) => ({
    marchId: item.id,
    initial: Math.max(0, Math.round(Number(item.troops) || 0)),
    unitType: unitTypeOf(item.unitType) || 'infantry',
    joinedAt: now,
    uid: item.uid,
  }));
  // 建筑防御不吃粮。整场不吃人数倍伤，也不形成克制。有同势力部队时排在建筑前面。
  defenderArmies.push({
    marchId: '',
    structure: true,
    unitType: row.kind,
    initial: Math.max(0, Math.round(Number(row.defenseLeft) || 0)),
    joinedAt: 0,
    uid: row.ownerUid,
  });
  const defenderTroops = defenderArmies.reduce((sum, army) => sum + army.initial, 0);
  const id = `E-${state.nextBattleId++}`;
  march.motionBeforeBattle = march.status;
  march.status = 'fighting';
  march.battleId = id;
  for (const item of defenders) {
    item.motionBeforeBattle = item.status;
    item.status = 'fighting';
    item.battleId = id;
  }
  const battle = {
    id,
    estate: true,
    estateKind: row.kind,
    estateKey: `${cell.x},${cell.y}`,
    estateOwnerUid: row.ownerUid,
    field: true,
    cityId: '',
    estateCityId: row.cityId,
    cityName: label,
    target: { x: cell.x, y: cell.y },
    attacker: { uid: march.uid, id: march.playerId, name: march.playerName || '' },
    defender: estateDefenderIdentity(row.cityId, row.ownerUid),
    attackerMarchId: march.id,
    defenderMarchId: defenders[0] ? defenders[0].id : '',
    attackerTroops: march.troops,
    defenderTroops,
    initialAttacker: march.troops,
    initialDefender: defenderTroops,
    attackerSupportMarchIds: [],
    parties: [],
    attackerArmies: [{
      marchId: march.id,
      initial: march.troops,
      unitType: unitTypeOf(march.unitType) || 'infantry',
      uid: march.uid,
      joinedAt: now,
    }],
    defenderArmies,
    defenseStart: 0,
    startedAt: now,
    lossIntervalMs: battleLossIntervalMs(),
    lossTiers: battleLossTiersOf(),
    damageLevels: battleDamageLevelsOf(),
  };
  state.battles.set(id, battle);
  notifyBattleOpened(battle, 'plunder');
  bumpMarchStruct(march);
  return battle;
}

function joinEstatePlunder(battle, march, now) {
  // 和攻城一样：直接来打的并进攻方，和建筑持有者同势力的并进守方。
  const side = battleFactionOf(battle, march);
  if (side === 'defender') {
    joinEstateDefender(battle, march, now);
    return;
  }
  if (side === 'party') {
    addPartyToBattle(march, battle, now);
    return;
  }
  addAttackerSupportToBattle(march, battle, now);
}

function joinEstateDefender(battle, march, now) {
  rebaseEstateBattle(battle, now);
  const army = {
    marchId: march.id,
    initial: Math.max(0, Math.round(Number(march.troops) || 0)),
    unitType: unitTypeOf(march.unitType) || 'infantry',
    uid: march.uid,
    joinedAt: now,
  };
  const index = (battle.defenderArmies || []).findIndex((item) => item && item.structure);
  if (index >= 0) battle.defenderArmies.splice(index, 0, army);
  else battle.defenderArmies.push(army);
  battle.initialDefender += army.initial;
  battle.defenderTroops = battle.initialDefender;
  battle.startedAt = now;
  march.motionBeforeBattle = march.status;
  march.status = 'fighting';
  march.battleId = battle.id;
  bumpMarchStruct(march);
}

function startEstatePlunder(march, cell, now) {
  if (!march || !cell || typeof api.estateShouldFight !== 'function' || typeof api.estateAt !== 'function') return false;
  const row = api.estateAt(cell.x, cell.y);
  if (!api.estateShouldFight(march, row)) {
    march.plunderKey = '';
    return false;
  }
  const battle = estateBattleOn(cell);
  if (battle) joinEstatePlunder(battle, march, now);
  else openEstateBattle(march, row, cell, now);
  return true;
}

function joinEstateDefense(march, cell, now) {
  const battle = estateBattleOn(cell);
  if (!battle || !march || march.battleId || march.plunderKey) return false;
  if (typeof api.estateFriendly !== 'function' || !api.estateFriendly(march, battle.estateOwnerUid)) return false;
  joinEstateDefender(battle, march, now);
  return true;
}

function rewardText(reward) {
  const parts = [];
  if (reward.money) parts.push(`钱 ${reward.money}`);
  if (reward.food) parts.push(`粮 ${reward.food}`);
  if (reward.troops) parts.push(`兵 ${reward.troops}`);
  if (reward.honor) parts.push(`荣誉 ${reward.honor}`);
  if (reward.premium) parts.push(`元宝 ${reward.premium}`);
  return parts.length ? parts.join('、') : '没有奖励';
}

function marchOfPrizeRow(battle, row) {
  const id = String(row && row.id || '');
  if (id.startsWith('attacker:')) {
    const mark = id.slice('attacker:'.length);
    const direct = state.marches.get(mark);
    if (direct) return direct;
    const army = (battle.attackerArmies || [])[Number(mark)];
    return army && army.marchId ? state.marches.get(army.marchId) : null;
  }
  const parties = battle.parties || [];
  const party = parties.find((item, index) => (item.id || `party:${index}`) === id);
  const marchId = party && (party.marchIds || []).find((item) => state.marches.has(item));
  return marchId ? state.marches.get(marchId) : null;
}

/** 打出最后一拍的部队还有兵就由它领奖；归零则顺延给同一方后面还有兵的部队。 */
function plunderPrizeMarch(battle) {
  const prize = battle && battle.estatePrize;
  const rows = prize && Array.isArray(prize.troops) ? prize.troops : [];
  const killer = rows.find((row) => row.id === prize.id);
  if (!killer || killer.side === 'defender') return null;
  const sideRows = rows.filter((row) => row.side === killer.side);
  const index = sideRows.findIndex((row) => row.id === prize.id);
  const taker = cityTakerIndex(sideRows.map((row) => row.troops), index);
  if (taker < 0) return null;
  return marchOfPrizeRow(battle, sideRows[taker]);
}

function onlinePlayer(uid) {
  if (uid === null || uid === undefined || uid === '') return null;
  return state.players.get(uid) || state.players.get(Number(uid)) || null;
}

function estateHostName(cityId) {
  const map = typeof api.roomMap === 'function' ? api.roomMap() : null;
  const city = map && Array.isArray(map.cities)
    ? map.cities.find((item) => item && String(item.id) === String(cityId))
    : null;
  return (city && city.name) || '城池';
}

function sendLossNotice(player, text) {
  if (!player || !player.ws || !text) return;
  send(player.ws, { t: 'toast', tone: 'danger', category: 'loss', text });
  send(player.ws, { t: 'player-notice', kind: 'loss', at: Date.now(), text });
}

/** 市场被劫走钱粮时，持有方和得手方都记一条折损，并弹出提示。 */
function notifyMarketPlunder(battle, march, reward) {
  const place = estateHostName(battle.estateCityId);
  const amount = rewardText(reward);
  const gained = amount === '没有奖励' ? '' : amount;
  sendLossNotice(
    onlinePlayer(battle.estateOwnerUid),
    gained ? `「${place}」的市场被劫掠，折损${gained}` : `「${place}」的市场被劫掠`,
  );
  sendLossNotice(
    onlinePlayer(march.uid),
    gained ? `劫掠「${place}」的市场成功，获得 ${gained}` : `劫掠「${place}」的市场成功`,
  );
}

/** 建筑防御归零后，奖励只发给最后一拍那支部队出发的城。 */
function grantEstatePlunderIfRuined(battle) {
  if (!battle || !battle.estate || battle.estateRewardPaid || typeof api.grantEstateReward !== 'function') return;
  const army = (battle.defenderArmies || []).find((item) => item && item.structure);
  if (!army) return;
  const left = Number.isFinite(Number(army.live))
    ? Math.round(Number(army.live))
    : Math.round(Number(army.initial) || 0);
  if (left > 0) return;
  const march = plunderPrizeMarch(battle);
  battle.estateRewardPaid = true;
  if (!march) return;
  const cityId = marchOriginCityId(march);
  if (!cityId) return;
  const reward = api.grantEstateReward(cityId, battle.estateKind, battle.estateCityId);
  if (battle.estateKind === 'market') {
    notifyMarketPlunder(battle, march, reward);
  } else {
    const cityName = march.homeCityName || cityId;
    const text = `${battle.cityName || '建筑'}被劫掠，${cityName}获得 ${rewardText(reward)}`;
    const ws = sessions.get(String(march.uid))?.ws;
    if (ws && ws.readyState === 1) send(ws, { t: 'toast', text });
  }
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
}

function absorbPromotedEstateAttacker(battle, attackerTroops) {
  const ids = [battle.attackerMarchId, ...(battle.attackerSupportMarchIds || [])].filter(Boolean);
  const known = new Set((battle.attackerArmies || []).map((army) => army && army.marchId).filter(Boolean));
  if (!ids.length || ids.every((id) => known.has(id))) return false;
  assignMarchPortions(ids, attackerTroops);
  const marches = ids.map((id) => state.marches.get(id)).filter(Boolean);
  battle.attackerArmies = marches.map((march) => ({
    marchId: march.id,
    initial: Math.max(0, Math.round(Number(march.troops) || 0)),
    unitType: unitTypeOf(march.unitType) || 'infantry',
    uid: march.uid,
  }));
  battle.initialAttacker = Math.max(0, Math.round(Number(attackerTroops) || 0));
  return true;
}

function finishEstateBattle(battle, preview, now, attackerWon) {
  const attackerTotal = (preview.attacker.troops || []).reduce((sum, n) => sum + (Number(n) || 0), 0);
  if (absorbPromotedEstateAttacker(battle, attackerTotal)) {
    preview = {
      attacker: { troops: battle.attackerArmies.map((army) => army.initial), cursor: 0, lastHitIndex: -1 },
      defender: preview.defender,
    };
  }
  const cell = battle.target || { x: 0, y: 0 };
  const structure = (battle.defenderArmies || []).find((army) => army && army.structure);
  const index = structure ? battle.defenderArmies.indexOf(structure) : -1;
  const left = index >= 0 ? Math.max(0, Math.round(Number(preview.defender.troops[index]) || 0)) : 0;
  if (typeof api.setEstateDefense === 'function') api.setEstateDefense(cell.x, cell.y, attackerWon ? 0 : left);
  const settleSide = (armies, pack) => {
    (armies || []).forEach((army, armyIndex) => {
      if (!army || !army.marchId) return;
      const march = state.marches.get(army.marchId);
      if (!march) return;
      const troops = Math.max(0, Math.round(Number(pack.troops[armyIndex]) || 0));
      if (troops <= 0) {
        state.marches.delete(march.id);
        return;
      }
      garrisonMarchAtCell(march, cell, troops, now, battle.cityName || '驻扎点');
      march.plunderKey = '';
      march.battleId = '';
    });
  };
  settleSide(battle.attackerArmies, preview.attacker);
  settleSide(battle.defenderArmies, preview.defender);
  if (!battle.estateRewardPaid && attackerWon) grantEstatePlunderIfRuined(battle);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
}

function finishFortressBattle(battle, preview, now) {
  const counts = battleCountsAt(battle, now);
  const left = Math.max(0, Math.round(Number(counts.defenseLeft) || 0));
  const cell = battle.target || { x: 0, y: 0 };
  if (typeof api.setFortressAbsorb === 'function') api.setFortressAbsorb(cell.x, cell.y, left);
  const armies = Array.isArray(battle.attackerArmies) ? battle.attackerArmies : [];
  armies.forEach((army, index) => {
    const march = army && army.marchId ? state.marches.get(army.marchId) : null;
    const troops = Math.max(0, Math.round(Number(preview.attacker.troops[index]) || 0));
    if (!march) return;
    if (troops <= 0) {
      state.marches.delete(march.id);
      return;
    }
    resumeFortressMarch(march, troops, now, cell);
  });
}

function resumeFortressMarch(march, troops, now, cell) {
  const count = Math.max(0, Math.round(Number(troops) || 0));
  const motion = march.motionBeforeBattle || 'marching';
  march.motionBeforeBattle = '';
  march.battleId = '';
  march.troops = count;
  if (motion === 'garrison') {
    garrisonMarchAtCell(march, cell, count, now, march.targetCityName || '驻守点');
    march.fortressSeenKey = `${cell.x},${cell.y}`;
    return;
  }
  const full = motion === 'returning'
    ? (Array.isArray(march.returnPath) ? march.returnPath : [])
    : (Array.isArray(march.path) ? march.path : []);
  const index = full.findIndex((item) => item && item.x === cell.x && item.y === cell.y);
  const rest = index >= 0 ? full.slice(index) : [{ x: cell.x, y: cell.y }];
  const steps = Array.isArray(march.stepMs) ? march.stepMs.slice(index >= 0 ? index : 0) : [];
  if (rest.length < 2) {
    garrisonMarchAtCell(march, cell, count, now, march.targetCityName || '驻扎点');
    march.fortressSeenKey = `${cell.x},${cell.y}`;
    return;
  }
  march.status = motion === 'returning' ? 'returning' : 'marching';
  if (motion === 'returning') march.returnPath = rest;
  else march.path = rest;
  march.from = { x: cell.x, y: cell.y };
  march.stepMs = steps;
  march.startAt = now;
  const duration = steps.reduce((sum, ms) => sum + Math.max(0, Math.round(Number(ms) || 0)), 0);
  march.arriveAt = now + duration;
  march.travelMs = duration;
  march.fortressSeenKey = `${cell.x},${cell.y}`;
  bumpMarchStruct(march);
}

function openFortressBattle(march, row, cell, now) {
  const absorb = Math.max(0, Math.round(Number(row.absorbLeft) || 0));
  const id = `F-${state.nextBattleId++}`;
  march.motionBeforeBattle = march.status;
  march.status = 'fighting';
  march.battleId = id;
  const battle = {
    id,
    fortress: true,
    fortressKey: `${cell.x},${cell.y}`,
    fortressOwnerUid: row.ownerUid,
    field: false,
    cityId: row.cityId,
    cityName: '堡垒',
    target: { x: cell.x, y: cell.y },
    attacker: { uid: march.uid, id: march.playerId, name: march.playerName || '' },
    defender: fortressDefenderIdentity(row.cityId, row.ownerUid),
    attackerMarchId: march.id,
    defenderMarchId: '',
    attackerTroops: march.troops,
    defenderTroops: 0,
    initialAttacker: march.troops,
    initialDefender: 0,
    attackerArmies: [{
      marchId: march.id,
      initial: march.troops,
      unitType: unitTypeOf(march.unitType) || 'infantry',
      uid: march.uid,
    }],
    defenderArmies: [],
    defenseStart: absorb,
    defenseOrigin: absorb,
    defenseLeft: absorb,
    defenseExtraStart: 0,
    defenseWallStart: absorb,
    defenseExtraLeft: 0,
    defenseWallLeft: absorb,
    startedAt: now,
    lossIntervalMs: battleLossIntervalMs(),
    lossTiers: battleLossTiersOf(),
    damageLevels: battleDamageLevelsOf(),
  };
  state.battles.set(id, battle);
  notifyBattleOpened(battle, 'encounter');
  march.fortressSeenKey = battle.fortressKey;
  bumpMarchStruct(march);
  return battle;
}

function joinFortressAttack(battle, march, now) {
  const counts = battleCountsAt(battle, now);
  const absorbLeft = Math.max(0, Math.round(Number(counts.defenseLeft) || 0));
  const preview = previewGroupArmies(battle, counts);
  battle.attackerArmies = (Array.isArray(battle.attackerArmies) ? battle.attackerArmies : []).map((army, index) => ({
    ...army,
    initial: Math.max(0, Math.round(Number(preview.attacker.troops[index]) || 0)),
  }));
  const add = Math.max(0, Math.round(Number(march.troops) || 0));
  battle.attackerArmies.push({
    marchId: march.id,
    initial: add,
    unitType: unitTypeOf(march.unitType) || 'infantry',
    uid: march.uid,
  });
  const attacker = battle.attackerArmies.reduce((sum, army) => sum + Math.max(0, Math.round(Number(army.initial) || 0)), 0);
  battle.initialAttacker = attacker;
  battle.attackerTroops = attacker;
  battle.initialDefender = 0;
  battle.defenderTroops = 0;
  battle.defenseStart = absorbLeft;
  battle.defenseOrigin = absorbLeft;
  battle.defenseLeft = absorbLeft;
  battle.defenseExtraStart = 0;
  battle.defenseWallStart = absorbLeft;
  battle.defenseExtraLeft = 0;
  battle.defenseWallLeft = absorbLeft;
  battle.startedAt = now;
  march.motionBeforeBattle = march.status;
  march.status = 'fighting';
  march.battleId = battle.id;
  march.fortressSeenKey = battle.fortressKey;
  bumpMarchStruct(march);
}

function considerFortressMarch(march, now, allowGarrison) {
  if (!march || march.battleId || march.status === 'fighting' || march.seizeHold) return false;
  if (march.status !== 'marching' && march.status !== 'returning' && !(allowGarrison && march.status === 'garrison')) return false;
  const cell = marchCellAt(march, now);
  if (!cell || typeof api.fortressAt !== 'function') return false;
  const key = `${cell.x},${cell.y}`;
  if (march.fortressSeenKey && march.fortressSeenKey !== key) march.fortressSeenKey = '';
  if (march.fortressSeenKey === key) return false;
  const row = api.fortressAt(cell.x, cell.y);
  if (!row || row.repairing || row.absorbLeft <= 0) return false;
  const owner = row.inBattle
    ? ([...state.battles.values()].find((item) => item && item.fortressKey === key) || {}).fortressOwnerUid
    : row.ownerUid;
  if (api.fortressFriendly(march, owner || row.ownerUid)) return false;
  if (row.inBattle) {
    const battle = [...state.battles.values()].find((item) => item && item.fortress && item.fortressKey === key);
    if (!battle) return false;
    notifyCombatJoin(march, battle);
    joinFortressAttack(battle, march, now);
    return true;
  }
  openFortressBattle(march, row, cell, now);
  return true;
}

function tickFortressEntries(now) {
  let started = false;
  for (const march of [...state.marches.values()]) {
    if (considerFortressMarch(march, now, false)) started = true;
  }
  return started;
}

function engageFortressAt(x, y, now) {
  let started = false;
  for (const march of [...state.marches.values()]) {
    const cell = marchCellAt(march, now);
    if (!cell || cell.x !== x || cell.y !== y) continue;
    march.fortressSeenKey = '';
    if (considerFortressMarch(march, now, true)) started = true;
  }
  return started;
}

function tickMarchEngine() {
  if (state.phase !== 'playing') {
    stopMarchTimer();
    return;
  }
  const epochs = api.stockChangeEpochs();
  const economyBefore = epochs.economy;
  const garrisonBefore = epochs.garrison;
  const now = Date.now();
  tickChanged.value = false;
  if (absorbExpiredBridges(now)) tickChanged.value = true;
  if (typeof api.applyLordAmbushes === 'function' && api.applyLordAmbushes(now)) tickChanged.value = true;
  if (repairMarchesOntoCities(now)) tickChanged.value = true;

  // 0) 追击：跟踪目标位置、重算路线、追上就开战（必须在到达结算之前）
  tickChases(now, tickChanged);
  let changed = tickChanged.value;

  if (typeof api.settleFortressRepairs === 'function' && api.settleFortressRepairs(now)) changed = true;
  if (typeof api.settleEstateRepairs === 'function' && api.settleEstateRepairs(now)) changed = true;
  if (tickFortressEntries(now)) changed = true;

  // 1) 到达目的地的部队：攻方进入交战，援军加入守方

  const dueMarches = snapshotValues(scanMarches, state.marches);
  for (let i = 0; i < dueMarches.length; i += 1) {
    const march = dueMarches[i];
    if (!state.marches.has(march.id)) continue;
    if (!bridgeDelayApplies(march) && normalizeMarchClock(march, now)) changed = true;
    if (march.status === 'marching' && march.tutorialWaitOwn) continue;
    if (march.status === 'marching' && marchArrivalDue(march, now)) {
      if (march.role === 'move') arriveMarchAtTile(march, now);
      else if (march.role === 'support' && march.supportSide === 'attacker') joinBattleWithAttackerSupport(march, now);
      else if (march.role === 'support') joinBattleWithSupport(march, now);
      else startBattle(march, now);
      changed = true;
    } else if (march.status === 'returning' && marchArrivalDue(march, now)) {
      creditReturningTroops(march);
      state.marches.delete(march.id);
      changed = true;
    }
  }

  // 2) 非同势力部队同处一个非核心格：行军路过或抵达后都触发遭遇战
  if (tickNonCoreEncounters(now)) changed = true;
  if (joinPassingBattles(now)) changed = true;

  // 3) 交战折损：双方各减 1；有第三方时每方各减 1，归零的一方退出，只剩一方才结束
  const dueBattles = snapshotValues(scanBattles, state.battles);
  for (let i = 0; i < dueBattles.length; i += 1) {
    const battle = dueBattles[i];
    if (!state.battles.has(battle.id)) continue;
    const counts = battleCountsAt(battle, now);
    const partySame = (battle.parties || []).every((party, index) => party.troops === (counts.parties[index] || 0));
    const same = battle.attackerTroops === counts.attacker
      && battle.defenderTroops === counts.defender
      && partySame;
    const defenseBefore = defenseFields(battle);
    battle.attackerTroops = counts.attacker;
    battle.defenderTroops = counts.defender;
    if (battle.estate) rememberEstateDefense(battle);
    if (counts.defenseLeft !== undefined) battle.defenseLeft = counts.defenseLeft;
    if (battle.defenseExtraStart !== undefined || battle.defenseWallStart !== undefined) {
      battle.defenseExtraLeft = Math.max(0, Math.round(Number(counts.extraLeft) || 0));
      battle.defenseWallLeft = Math.max(0, Math.round(Number(counts.wallLeft) || 0));
    }
    const defenseAfter = defenseFields(battle);
    const defenseChanged = defenseBefore.defenseLeft !== defenseAfter.defenseLeft
      || (defenseBefore.defenseExtraLeft ?? null) !== (defenseAfter.defenseExtraLeft ?? null)
      || (defenseBefore.defenseWallLeft ?? null) !== (defenseAfter.defenseWallLeft ?? null);
    rememberPartyTroops(battle, counts);
    if (battle.estate) grantEstatePlunderIfRuined(battle);
    syncBattleMarchTroops(battle, counts);
    const multi = Array.isArray(battle.parties) && battle.parties.length > 0;
    if (multi && counts.done) concludeMultiBattle(battle, counts, now);
    else if (multi && (counts.eliminatedAttacker || counts.eliminatedDefender || (counts.eliminatedParties || []).some(Boolean))) {
      continueMultiBattle(battle, counts, now);
    } else if (counts.done) finishBattle(battle, counts.attacker, counts.defender, now);
    if (!same || counts.done || defenseChanged) changed = true;
  }

  // 4) 兜底清扫：粮耗裁兵、快照导入等路径留下的零兵部队，每秒扫一次出征队列，
  //    命中即移除并广播，避免“士兵贴图仍在、兵力为 0”的幽灵部队长期挂在地图上。
  if (pruneEmptyMarches('主循环') > 0) changed = true;
  for (const march of state.marches.values()) {
    if (march && march.status === 'garrison' && clearParkedTrail(march)) changed = true;
  }
  if (typeof api.sweepVassalAssist === 'function' && api.sweepVassalAssist()) changed = true;

  if (changed) {
    const economyChanged = epochs.economy !== economyBefore;
    const garrisonChanged = epochs.garrison !== garrisonBefore;
    if (economyChanged) api.queueResourceFlush();
    const sentFullMarch = broadcastMarchProgress();
    // 守军库存变了、但路线也变了：小包不会发出，补一次资源，城池兵力才不会停在旧数字
    if (garrisonChanged && !economyChanged && sentFullMarch) api.queueResourceFlush();
  }
  broadcastMarchPlaces(now);
  lastMarchTickAt = now;
  if (typeof api.tutorialPulse === 'function') api.tutorialPulse();
}

/** 弃城派出的部队对原势力视为非己方。同一次弃城留下的部队彼此仍算同一边，避免叠在一格就自己开打。 */
function marchesAreFriendly(a, b) {
  if (!a || !b) return false;
  if (a.abandoned && b.abandoned && String(a.uid) === String(b.uid)) return true;
  if (a.abandoned || b.abandoned) return false;
  return String(a.uid) === String(b.uid) || api.factionRootUid(a.uid) === api.factionRootUid(b.uid);
}

/** 只追非己方势力的行军、返程和驻军。弃城后从该城派出的部队，包括驻军，可以追击。 */
function chaseableMarchStatus(chaser, target) {
  if (!target || target.status === 'fighting') return false;
  if (target.status !== 'marching' && target.status !== 'returning' && target.status !== 'garrison') return false;
  if (target.status === 'garrison' && (target.battleId || target.seizeHold)) return false;
  if (target.abandoned) return !marchesAreFriendly(chaser, target);
  return api.factionRootUid(target.uid) !== api.factionRootUid(chaser.uid);
}

function chaseOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const targetId = String(msg.targetId || msg.id || '');
  const target = state.marches.get(targetId);
  if (!target || (!target.abandoned && target.uid === p.uid)) {
    return send(p.ws, { t: 'toast', text: '这支部队不在可追击列表中' });
  }
  if (target.status === 'fighting') return send(p.ws, { t: 'toast', text: '该部队正在交战，无法追击' });
  if (!chaseableMarchStatus(p, target)) {
    const sameFaction = !target.abandoned && api.factionRootUid(target.uid) === api.factionRootUid(p.uid);
    const text = sameFaction
      ? (target.status === 'garrison' ? '不能追击同一势力的驻军' : '不能追击同一势力的部队')
      : '该部队当前状态无法追击';
    return send(p.ws, { t: 'toast', text });
  }
  if ([...state.marches.values()].some((m) => m.uid === p.uid && m.chaseTargetId === target.id)) {
    return send(p.ws, { t: 'toast', text: '你已经派出部队追击这支部队了' });
  }

  const now = Date.now();
  const targetCell = marchCellAt(target, now);
  if (!targetCell) return send(p.ws, { t: 'toast', text: '无法定位被追击部队' });
  if (!fieldActionAllowed({ action: 'attack-troops', factionTouches: false })) {
    return send(p.ws, { t: 'toast', text: '不能攻击这支部队' });
  }

  const requested = Array.isArray(msg.sources) && msg.sources.length
    ? msg.sources
    : (msg.marchId
      ? [{ type: 'garrison', marchId: msg.marchId }]
      : [{ type: 'city', cityId: msg.cityId, troops: msg.troops }]);
  const seenCity = new Set();
  const seenMarch = new Set();
  const plans = [];
  for (const src of requested) {
    const type = String((src && src.type) || (src && src.marchId ? 'garrison' : 'city'));
    if (type === 'garrison') {
      const garrisonId = String((src && src.marchId) || '');
      if (!garrisonId || seenMarch.has(garrisonId)) {
        return send(p.ws, { t: 'toast', text: '同一支驻军只能选择一次' });
      }
      seenMarch.add(garrisonId);
      const garrison = state.marches.get(garrisonId);
      if (!garrison || garrison.abandoned || garrison.uid !== p.uid || garrison.status !== 'garrison' || garrison.battleId || garrison.seizeHold) {
        return send(p.ws, { t: 'toast', text: '这支驻军不能用来追击' });
      }
      const from = garrison.target || garrison.from;
      const decoyHome = garrison.decoyArmy === true;
      if (!from || (isCityCoreCell(map, from) && !decoyHome)) {
        return send(p.ws, { t: 'toast', text: '这支驻军的位置不能作为追击起点' });
      }
      const stock = Math.max(0, Math.round(Number(garrison.troops) || 0));
      const want = decoyHome ? Math.round(Number(src && src.troops)) : stock;
      if (!Number.isFinite(want) || want < 1 || want > stock) {
        return send(p.ws, {
          t: 'toast',
          text: decoyHome ? `疑军只有 ${stock} 兵，派出数量需在 1 到 ${stock} 之间` : '这支驻军没有可出的兵',
        });
      }
      const path = pacedPath(map, from, targetCell, p.uid, garrison.originCityId || marchOriginCityId(garrison), 'attack');
      if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到追击路线' });
      plans.push({
        garrisonId,
        from,
        home: garrison.home || from,
        homeCityName: garrison.homeCityName || '',
        originCityId: garrison.originCityId || marchOriginCityId(garrison),
        sourceName: decoyHome ? (garrison.name || '疑军') : `驻军 (${from.x + 1}, ${from.y + 1})`,
        want,
        unitType: unitTypeOf(garrison.unitType) || unitTypeOf(src && src.unitType) || 'infantry',
        decoyArmy: decoyHome,
        path,
      });
      continue;
    }
    const cityId = String((src && src.cityId) || '');
    const kind = unitTypeOf(src && src.unitType) || 'infantry';
    const cityKind = `${cityId}:${kind}`;
    if (!cityId || seenCity.has(cityKind)) {
      return send(p.ws, { t: 'toast', text: '同一座城池的同一兵种只能选择一次' });
    }
    seenCity.add(cityKind);
    const owned = api.ownedCityIdsOf(p.uid).map(String);
    if (!owned.includes(cityId)) {
      return send(p.ws, { t: 'toast', text: '只能从自己的主城、副城或驻军出兵' });
    }
    const ownCity = (map.cities || []).find((item) => item && String(item.id) === cityId);
    if (!ownCity) return send(p.ws, { t: 'toast', text: '选择的城池不存在' });
    if ([...state.battles.values()].some((b) => String(b.cityId) === cityId)) {
      return send(p.ws, { t: 'toast', text: `「${ownCity.name || '城池'}」正在交战，不能派出守军` });
    }
    const from = cityCore(map, ownCity);
    if (!from) return send(p.ws, { t: 'toast', text: `「${ownCity.name || '城池'}」没有设置核心点` });
    const want = Math.round(Number(src && src.troops));
    const withDecoys = src && src.decoys === true && !(Number(src.decoyCount) > 0);
    const stock = (api.troopCountsOfCity(cityId) || {})[kind] || 0;
    const reserved = kind === 'infantry' ? api.conscriptReservedTroops(p.uid, cityId) : 0;
    const available = Math.max(0, stock - reserved);
    if (!Number.isFinite(want) || want < 0 || (want < 1 && !withDecoys && !(Number(src.decoyCount) > 0))) return send(p.ws, { t: 'toast', text: '追击兵力至少为 1' });
    if (want > available) {
      const text = reserved > 0
        ? `「${ownCity.name || '城池'}」已有 ${reserved} 兵被征召，还可出兵 ${available}`
        : `「${ownCity.name || '城池'}」只有 ${available} 兵，不能超出城池兵力出兵`;
      return send(p.ws, { t: 'toast', text });
    }
    const path = pacedPath(map, from, targetCell, p.uid, cityId, 'attack');
    if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到追击路线' });
    const plan = {
      cityId,
      from,
      home: from,
      homeCityName: ownCity.name || '',
      originCityId: ownCity.id,
      sourceName: ownCity.name || '本方城池',
      want: Math.max(0, want),
      unitType: kind,
      decoys: withDecoys,
      path,
    };
    const decoyError = bindRequestedDecoys(p.uid, plan, src.decoyCount, cityId);
    if (decoyError) return send(p.ws, { t: 'toast', text: decoyError });
    plans.push(plan);
  }
  if (!plans.length) return send(p.ws, { t: 'toast', text: '请先选择出兵来源' });
  const chasePlans = foldHomeDecoyPlans(plans);

  const names = [];
  let total = 0;
  for (const plan of chasePlans) {
    const kind = unitTypeOf(plan.unitType) || 'infantry';
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const chase = {
      id,
      uid: p.uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'chase',
      status: 'marching',
      targetCityId: target.targetCityId || '',
      targetCityName: target.targetCityName || '追击目标',
      target: targetCell,
      chaseTargetId: target.id,
      chaseTargetPlayerName: target.playerName || '',
      chasedBy: [],
      home: plan.home,
      homeCityName: plan.homeCityName,
      originCityId: plan.originCityId,
      from: plan.from,
      path: plan.path,
      troops: plan.want,
      initialTroops: plan.want,
      unitType: kind,
      battleId: '',
    };
    stampMarchTiming(chase, plan.path, now, marchTileMs(), { unitType: kind });
    if (plan.garrisonId) {
      const garrison = state.marches.get(plan.garrisonId);
      const have = Math.max(0, Math.round(Number(garrison && garrison.troops) || 0));
      if (!garrison || have < plan.want) {
        return send(p.ws, { t: 'toast', text: '可出兵的兵力已经变化，请重新设置' });
      }
      if (plan.decoyArmy === true) {
        const peeled = takeDecoyParty(garrison, plan.want);
        if (peeled.error) return send(p.ws, { t: 'toast', text: peeled.error });
        chase.decoyTroops = peeled.take;
      } else {
        if (String(garrison.name || '').trim()) chase.name = garrison.name;
        state.marches.delete(garrison.id);
      }
    } else {
      stampCityArmyName(chase, { id: plan.cityId, name: plan.homeCityName });
      if (!(plan.decoyAdd > 0) && plan.decoys === true && typeof api.attachLordDecoys === 'function') api.attachLordDecoys(chase, true);
      const decoyError = takeHomeDecoys(plan, chase);
      if (decoyError) return send(p.ws, { t: 'toast', text: decoyError });
      if ((Number(chase.troops) || 0) < 1) return send(p.ws, { t: 'toast', text: '没有可加入的疑兵' });
      if (plan.want > 0) api.addCityTroopKind(plan.cityId, kind, -plan.want);
    }
    if (!String(chase.name || '').trim()) stampCityArmyName(chase, { id: plan.originCityId, name: plan.homeCityName });
    target.chasedBy = Array.isArray(target.chasedBy) ? target.chasedBy : [];
    bumpMarchStruct(target);
    target.chasedBy.push(id);
    bumpMarchStruct(target);
    state.marches.set(id, chase);
    const shown = (plan.garrisonId ? plan.want : plan.want) + (plan.decoyAdd || 0);
    names.push(plan.garrisonId ? `${plan.sourceName} ${shown} 兵` : `「${plan.sourceName}」${shown} 兵`);
    total += shown;
  }
  send(p.ws, {
    t: 'toast',
    text: `已追击 ${target.playerName || '对方'} 的部队：${names.join('、')}`,
  });
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${p.name} 派出 ${total} 兵追击 ${target.playerName || '对方'} 的部队`,
  });
  broadcastMarchState();
  api.broadcastResources();
}

/** 途中遭遇先收起追击。对手不是追击目标时记下原目标，打完还有兵再继续追。 */
function parkChaseForBattle(march, opponent) {
  if (!march || march.role !== 'chase' || !march.chaseTargetId) return;
  const targetId = march.chaseTargetId;
  march.resumeChaseTargetId = opponent && opponent.id === targetId ? '' : targetId;
  const old = state.marches.get(targetId);
  if (old) {
    old.chasedBy = Array.isArray(old.chasedBy) ? old.chasedBy.filter((id) => id !== march.id) : [];
    bumpMarchStruct(old);
  }
  march.chaseTargetId = '';
  march.chaseTargetPlayerName = '';
}

/** 空格遭遇结束后，还有兵就从当前格重新追上原来的目标。返回 resumed / returning / ''。 */
function resumeParkedChase(march, troops, now, cell) {
  const targetId = march && march.resumeChaseTargetId;
  if (!march || !targetId) return '';
  march.resumeChaseTargetId = '';
  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (count <= 0) return '';
  const target = state.marches.get(targetId);
  if (!target) return '';
  const fighting = target.status === 'fighting' && target.battleId && state.battles.has(target.battleId);
  if (!fighting && !chaseableMarchStatus(march, target)) return '';
  const liveBattle = fighting ? state.battles.get(target.battleId) : null;
  const dest = (liveBattle && liveBattle.target) || marchCellAt(target, now) || target.target || target.from || cell;
  if (!dest) return '';
  march.troops = count;
  march.initialTroops = count;
  march.role = 'chase';
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.chaseTargetId = target.id;
  march.chaseTargetPlayerName = target.playerName || '';
  target.chasedBy = Array.isArray(target.chasedBy) ? target.chasedBy : [];
  if (!target.chasedBy.includes(march.id)) {
    target.chasedBy.push(march.id);
    bumpMarchStruct(target);
  }
  return retargetChase(march, dest, now, null) ? 'resumed' : 'returning';
}

/** 和追击部队打完还有兵：驻扎的留在原地，行军的继续走向原目标，返程的继续回城。 */
function resumeInterruptedMarch(march, troops, now, cell) {
  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (!march || count <= 0 || !cell) return '';
  const motion = march.motionBeforeBattle || '';
  march.motionBeforeBattle = '';
  if (motion === 'garrison') {
    const placeName = march.targetCityName || cityNameAtCell(cell) || '驻守点';
    garrisonMarchAtCell(march, cell, count, now, placeName);
    return 'garrison';
  }
  if (motion === 'returning') {
    beginReturn(march, count, now, march.returnReason || 'battle');
    return state.marches.has(march.id) && march.status === 'returning' ? 'returning' : '';
  }
  if (motion !== 'marching') return '';
  const dest = march.target;
  const map = api.roomMap();
  const path = map && dest
    ? pacedPath(map, cell, dest, march.uid, march.originCityId || marchOriginCityId(march), 'attack')
    : null;
  if ((!path || path.length < 2) && march.role === 'attack' && resumeMarchTowardCity(march, count, now, cell)) {
    return 'marching';
  }
  if (!path || path.length < 2) {
    garrisonMarchAtCell(march, (path && path[0]) || dest || cell, count, now, march.targetCityName || '驻扎点');
    return 'garrison';
  }
  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = carriedMarchSpeed(march);
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.path = path;
  bumpMarchStruct(march);
  march.troops = count;
  march.initialTroops = count;
  march.target = { x: dest.x, y: dest.y };
  bumpMarchStruct(march);
  stampMarchTiming(march, path, now, speedMs);
  return 'marching';
}

/** 同一空格上、同一边还没进交战的部队。多支驻军并进一场，按攻城那样轮流交手。 */
function fieldAlliesOnCell(seed, cell, now) {
  const map = api.roomMap();
  const rows = [];
  for (const other of state.marches.values()) {
    if (!other || !canMeetOnCell(other)) continue;
    if (other.id !== seed.id && !marchesAreFriendly(seed, other)) continue;
    const at = encounterCell(other, now, map);
    if (!sameCell(at, cell)) continue;
    rows.push(other);
  }
  rows.sort((a, b) => {
    if (a.id === seed.id) return -1;
    if (b.id === seed.id) return 1;
    return String(a.id).localeCompare(String(b.id));
  });
  return rows.length ? rows : [seed];
}

function fieldArmyFromMarch(march, now) {
  const type = unitTypeOf(march && march.unitType) || 'infantry';
  const ranks = { infantry: 0, archer: 1, cavalry: 2 };
  return {
    marchId: march.id,
    initial: Math.max(0, Math.round(Number(march.troops) || 0)),
    unitType: type,
    joinedAt: march.status === 'garrison' ? ranks[type] : now,
  };
}

function enterFieldBattle(march, battleId, opponent) {
  march.motionBeforeBattle = march.status;
  parkChaseForBattle(march, opponent);
  march.status = 'fighting';
  bumpMarchStruct(march);
  march.battleId = battleId;
  bumpMarchStruct(march);
}

/** 同格并进来的部队不走援军返程。打完按交战前的驻扎或行军离开。 */
function releaseJoinedFieldMarch(march, troops, battle, now) {
  if (!march || !state.marches.has(march.id)) return;
  const count = Math.max(0, Math.round(Number(troops) || 0));
  if (count <= 0) {
    state.marches.delete(march.id);
    return;
  }
  if (resumeParkedChase(march, count, now, battle.target)) return;
  const motion = resumeInterruptedMarch(march, count, now, battle.target);
  if (motion) return;
  if (battle.encounter && resumeAttackMarch(march, count, now, battle.target)) return;
  garrisonMarchAtCell(march, battle.target, count, now, cityNameAtCell(battle.target) || '驻守点');
}

function releaseGroupedFieldMarches(battle, preview, now) {
  const handled = new Set([
    battle.attackerMarchId || '',
    battle.defenderMarchId || '',
    ...(battle.supportMarchIds || []),
    ...(battle.attackerSupportMarchIds || []),
  ]);
  const sides = [
    [battle.attackerArmies, preview && preview.attacker],
    [battle.defenderArmies, preview && preview.defender],
  ];
  for (const [armies, pack] of sides) {
    (armies || []).forEach((army, index) => {
      if (!army || !army.marchId || handled.has(army.marchId)) return;
      const march = state.marches.get(army.marchId);
      if (!march || march.status !== 'fighting') return;
      const troops = Math.max(0, Math.round(Number(pack && pack.troops && pack.troops[index]) || 0));
      releaseJoinedFieldMarch(march, troops, battle, now);
    });
  }
}

function fortressContact(cell) {
  if (!cell || typeof api.fortressAt !== 'function' || typeof api.fortressFriendly !== 'function') return null;
  const row = api.fortressAt(cell.x, cell.y);
  if (!row || row.repairing || Math.round(Number(row.absorbLeft) || 0) <= 0) return null;
  return row;
}

function enterFortressFight(march, row, cell, now, battleRef) {
  if (!march || march.battleId || march.status === 'fighting' || march.seizeHold) return false;
  if (Math.round(Number(march.troops) || 0) <= 0) return false;
  if (api.fortressFriendly(march, row.ownerUid)) return false;
  if (!battleRef.battle) {
    const key = `${cell.x},${cell.y}`;
    const existing = [...state.battles.values()].find((item) => item && item.fortress && item.fortressKey === key);
    if (existing) {
      notifyCombatJoin(march, existing);
      joinFortressAttack(existing, march, now);
      battleRef.battle = existing;
      return true;
    }
    battleRef.battle = openFortressBattle(march, row, cell, now);
    return !!battleRef.battle;
  }
  notifyCombatJoin(march, battleRef.battle);
  joinFortressAttack(battleRef.battle, march, now);
  return true;
}

/** 野战所在的空格还有堡垒时，非友方先打堡垒。友方驻军留在格子上，堡垒打完再交战。 */
function preemptFieldWithFortress(chase, target, cell, now) {
  const row = fortressContact(cell);
  if (!row) return false;
  const seen = new Set();
  const marches = [];
  for (const march of [...fieldAlliesOnCell(chase, cell, now), ...fieldAlliesOnCell(target, cell, now)]) {
    if (!march || seen.has(march.id)) continue;
    seen.add(march.id);
    marches.push(march);
  }
  const battleRef = { battle: null };
  let sent = false;
  for (const march of marches) {
    if (enterFortressFight(march, row, cell, now, battleRef)) sent = true;
  }
  return sent;
}

function startFieldBattle(chase, target, cell, now, encounter = false) {
  if (!chase || !target || !cell) return false;
  prepareMarchContact(chase);
  prepareMarchContact(target);
  if ((Number(chase.troops) || 0) <= 0 || (Number(target.troops) || 0) <= 0) {
    if ((Number(chase.troops) || 0) <= 0) state.marches.delete(chase.id);
    if ((Number(target.troops) || 0) <= 0) state.marches.delete(target.id);
    return false;
  }
  if (chase.battleId || target.battleId) return false;
  if (chase.status === 'fighting' || target.status === 'fighting') return false;
  if (marchesAreFriendly(chase, target)) return false;
  if (preemptFieldWithFortress(chase, target, cell, now)) {
    broadcastMarchState();
    api.broadcastResources();
    return true;
  }
  const attackers = fieldAlliesOnCell(chase, cell, now);
  const defenders = fieldAlliesOnCell(target, cell, now);
  const attackerTroops = attackers.reduce((sum, march) => sum + Math.max(0, Math.round(Number(march.troops) || 0)), 0);
  const defenderTroops = defenders.reduce((sum, march) => sum + Math.max(0, Math.round(Number(march.troops) || 0)), 0);
  const id = `B-${String(state.nextBattleId++).padStart(3, '0')}`;
  const battle = {
    id,
    cityId: '',
    cityName: '野外',
    field: true,
    encounter: encounter === true,
    defenderWasGarrison: target.status === 'garrison',
    target: { x: cell.x, y: cell.y },
    attacker: { uid: chase.uid, id: chase.playerId, name: chase.playerName },
    defender: { uid: target.uid, id: target.playerId, name: target.playerName },
    attackerMarchId: chase.id,
    defenderMarchId: target.id,
    attackerTroops,
    defenderTroops,
    initialAttacker: attackerTroops,
    initialDefender: defenderTroops,
    attackerArmies: attackers.map((march) => fieldArmyFromMarch(march, now)),
    attackerCursor: 0,
    defenderArmies: defenders.map((march) => fieldArmyFromMarch(march, now)),
    defenderCursor: 0,
    startedAt: now,
    lossIntervalMs: battleLossIntervalMs(),
    lossTiers: battleLossTiersOf(),
    damageLevels: battleDamageLevelsOf(),
    supportMarchIds: [],
    supportBase: 0,
    supportTotal: 0,
  };
  state.battles.set(id, battle);
  for (const march of attackers) enterFieldBattle(march, id, target);
  for (const march of defenders) enterFieldBattle(march, id, chase);
  target.recallUsed = target.recallUsed === true; // 保留召回状态，仅用于 UI 展示
  bumpMarchStruct(target);
  notifyBattleOpened(battle, encounter ? 'encounter' : 'chase');

  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: encounter
      ? `在 (${cell.x}, ${cell.y}) 非核心格遭遇：${chase.playerName} ${attackerTroops} 兵 对阵 ${target.playerName} ${defenderTroops} 兵，交战开始`
      : `在 (${cell.x}, ${cell.y}) 追上 ${target.playerName} 的部队：${chase.playerName} ${attackerTroops} 兵 对阵 ${target.playerName} ${defenderTroops} 兵，交战开始`,
  });
  broadcastMarchState();
  api.broadcastResources();
  return true;
}

function garrisonAttackCandidates(p, map, target) {
  const list = [];
  for (const march of state.marches.values()) {
    if (!march || march.uid !== p.uid || march.status !== 'garrison' || march.battleId || march.seizeHold) continue;
    const cell = march.target || march.from;
    if (!cell || isCityCoreCell(map, cell)) continue;
    const routePace = marchPace(map, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
    const route = shortestPath(map, cell, target, routePace);
    if (!route || route.length < 2) continue;
    list.push({ garrison: march, path: route, ms: pathPaceMs(route, routePace) });
  }
  return list;
}

function homeDecoyGarrison(uid, cityId) {
  const id = String(cityId || '');
  for (const march of state.marches.values()) {
    if (!march || Number(march.uid) !== Number(uid) || march.decoyArmy !== true) continue;
    if (march.status !== 'garrison' || march.battleId) continue;
    const origin = String(march.originCityId || marchOriginCityId(march) || '');
    const target = String(march.targetCityId || '');
    if (origin === id || target === id) return march;
  }
  return null;
}

function bindRequestedDecoys(uid, plan, count, cityId) {
  const add = Math.max(0, Math.round(Number(count) || 0));
  if (add < 1) return '';
  const army = homeDecoyGarrison(uid, cityId);
  const have = Math.max(0, Math.round(Number(army && army.troops) || 0));
  if (!army || have < 1) return '没有可加入的疑军';
  if (add > have) return `疑军只有 ${have}，派出数量需在 0 到 ${have} 之间`;
  plan.decoyAdd = add;
  plan.decoyGarrison = army;
  return '';
}

function attachDecoyCount(march, count) {
  const add = Math.max(0, Math.round(Number(count) || 0));
  if (!march || add < 1) return;
  march.decoyArmy = false;
  march.decoyTroops = Math.max(0, Math.round(Number(march.decoyTroops) || 0)) + add;
  march.troops = Math.max(0, Math.round(Number(march.troops) || 0)) + add;
  march.initialTroops = Math.max(0, Math.round(Number(march.initialTroops) || 0)) + add;
}

/** 同一座城的守军和疑军一起派出时，并成一支新部队。疑军单独派出时仍是一支新部队。 */
function foldHomeDecoyPlans(plans) {
  const cities = new Map();
  for (const plan of plans) {
    if (plan.garrison || plan.garrisonId) continue;
    const id = plan.city && plan.city.id ? String(plan.city.id) : String(plan.cityId || '');
    if (id) cities.set(id, plan);
  }
  const kept = [];
  for (const plan of plans) {
    const garrison = plan.garrison || (plan.garrisonId ? state.marches.get(plan.garrisonId) : null);
    if (!garrison || garrison.decoyArmy !== true) {
      kept.push(plan);
      continue;
    }
    const origin = String(garrison.originCityId || marchOriginCityId(garrison) || '');
    const cityPlan = cities.get(origin);
    const count = Math.round(Number(plan.troops ?? plan.want) || 0);
    if (!cityPlan || count < 1) {
      plan.soloDecoy = true;
      kept.push(plan);
      continue;
    }
    cityPlan.decoyAdd = (cityPlan.decoyAdd || 0) + count;
    cityPlan.decoyGarrison = garrison;
  }
  return kept;
}

function takeHomeDecoys(plan, march) {
  const add = Math.max(0, Math.round(Number(plan && plan.decoyAdd) || 0));
  if (!add || !plan.decoyGarrison) return '';
  const peeled = takeDecoyParty(plan.decoyGarrison, add);
  if (peeled.error) return peeled.error;
  attachDecoyCount(march, peeled.take);
  return '';
}

function takeDecoyParty(garrison, count) {
  const have = Math.max(0, Math.round(Number(garrison && garrison.troops) || 0));
  const take = Math.round(Number(count) || 0);
  if (!garrison || garrison.decoyArmy !== true) return { error: '这不是疑军' };
  if (!Number.isFinite(take) || take < 1 || take > have) {
    return { error: `疑军只有 ${have} 兵，派出数量需在 1 到 ${have} 之间` };
  }
  const name = String(garrison.name || '').trim();
  const remain = have - take;
  if (remain > 0) {
    garrison.troops = remain;
    garrison.initialTroops = remain;
    garrison.decoyTroops = remain;
    bumpMarchStruct(garrison);
  } else {
    state.marches.delete(garrison.id);
  }
  return { name, take };
}

function createGarrisonAttackOrder(p, city, target, source, route, want, speedMs, now) {
  const garrison = source.garrison;
  const count = Math.round(Number(want));
  if (!Number.isFinite(count) || count < 1) {
    return { error: '出兵数量至少为 1' };
  }
  if (count > Math.max(0, Number(garrison.troops) || 0)) {
    return { error: `当前驻军只有 ${garrison.troops} 兵，不能超出驻军数量出兵` };
  }

  const decoyHome = garrison.decoyArmy === true;
  const remainder = Math.max(0, Number(garrison.troops) || 0) - count;
  const fromCell = route[0];
  const timing = marchTiming(route, p.uid, speedMs, garrison.originCityId || marchOriginCityId(garrison));
  const duration = timing.duration;
  const inherited = String(garrison.name || '').trim();
  const originCity = cityLabelOf(garrison.originCityId || marchOriginCityId(garrison), garrison.homeCityName);
  let departingName = remainder > 0 ? '' : inherited;
  if (decoyHome) {
    const peeled = takeDecoyParty(garrison, count);
    if (peeled.error) return peeled;
    departingName = '';
  } else if (remainder > 0) {
    garrison.troops = remainder;
    stampCityArmyName(garrison, originCity);
  } else {
    state.marches.delete(garrison.id);
  }
  if (typeof api.refundVassalAssist === 'function') api.refundVassalAssist(garrison.id, count);

  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'attack',
    status: 'marching',
    targetCityId: city.id,
    targetCityName: city.name,
    target,
    // 保留原主城作为战后/召回的 home；当前行军的实际起点单独记录在 from/path
    home: garrison.home || fromCell,
    homeCityName: garrison.homeCityName || '',
    name: departingName,
    decoyArmy: false,
    originCityId: garrison.originCityId || marchOriginCityId(garrison),
    from: fromCell,
    path: route,
    trail: [],
    speedMs: timing.speedMs,
    stepMs: timing.stepMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops: count,
    initialTroops: count,
    unitType: unitTypeOf(garrison.unitType) || 'infantry',
    decoyTroops: decoyHome ? count : 0,
    battleId: '',
  };
  stampCityArmyName(march, originCity);
  state.marches.set(id, march);
  return { march, duration };
}

function cityHostileAttackLive(cityId, ignoreMarchId = '') {
  const id = String(cityId || '');
  if (!id) return false;
  for (const battle of state.battles.values()) {
    if (!battle || battle.field || battle.fortress || battle.estate) continue;
    if (String(battle.cityId || '') === id) return true;
  }
  for (const march of state.marches.values()) {
    if (!march || march.id === ignoreMarchId || march.role !== 'attack') continue;
    if (march.reliefCounterattack || march.supportSide === 'defender') continue;
    if (String(march.targetCityId || '') !== id) continue;
    if (march.status === 'returning') continue;
    return true;
  }
  return false;
}

function isPlayerMainCity(city) {
  if (!city || typeof api.mainCityIdOf !== 'function') return false;
  const owner = cityOwnerOf(city.id);
  if (!owner) return false;
  return String(api.mainCityIdOf(owner.uid) || '') === String(city.id);
}

/** 玩家主城第一次被敌方出征时，只给这座城的主人弹公屏。驰援和已经在打的城不再重复提示。 */
function announceMainCityAttack(city, attacker) {
  if (!city || !attacker || !isPlayerMainCity(city)) return;
  const owner = cityOwnerOf(city.id);
  if (!owner || !owner.ws) return;
  if (api.factionRootUid(attacker.uid) === api.factionRootUid(owner.uid)) return;
  api.sendTo([owner], {
    t: 'room-broadcast',
    tone: 'danger',
    text: `【${city.name}】被${attacker.name}攻击`,
  });
}

function dispatchAttackFromGarrison(p, city, target, source, route, want, speedMs, now) {
  const freshAttack = !cityHostileAttackLive(city.id);
  const result = createGarrisonAttackOrder(p, city, target, source, route, want, speedMs, now);
  if (result.error) {
    return send(p.ws, { t: 'toast', text: result.error });
  }
  state.marches.set(result.march.id, result.march);
  send(p.ws, {
    t: 'toast',
    text: `已从非核心格驻军出征「${city.name}」：${want} 兵，沿 ${route.length} 格路线前进，预计 ${Math.round(result.duration / 1000)} 秒抵达`,
  });
  api.cancelCapitalMoveOnCityAttack(city.id);
  if (freshAttack) announceMainCityAttack(city, p);
  redirectCaptureReturns(p, city, target, now);
  broadcastMarchState();
  api.broadcastResources();
}

function normalizeAttackSources(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const troops = Math.round(Number(item.troops));
    const decoyCount = Math.max(0, Math.round(Number(item.decoyCount) || 0));
    const decoys = item.decoys === true && decoyCount < 1;
    if (!Number.isFinite(troops) || troops < 0) continue;
    if (troops < 1 && !decoys && decoyCount < 1) continue;
    if (String(item.type || '') === 'garrison') {
      const marchId = String(item.marchId || item.id || '');
      if (marchId && troops > 0) out.push({ type: 'garrison', marchId, troops });
    } else {
      const cityId = String(item.cityId || '');
      if (cityId) {
        out.push({
          type: 'city',
          cityId,
          unitType: unitTypeOf(item.unitType),
          troops: Math.max(0, troops),
          decoys,
          decoyCount,
        });
      }
    }
  }
  return out;
}

function createCityAttackMarch(p, city, target, origin, route, troops, speedMs, now, includeDecoys = false, pendingDecoys = 0, unitType = 'infantry') {
  const kind = unitTypeOf(unitType) || 'infantry';
  const timing = marchTiming(route, p.uid, speedMs, origin.id, { unitType: kind });
  const duration = timing.duration;
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'attack',
    status: 'marching',
    targetCityId: city.id,
    targetCityName: city.name,
    target,
    home: route[0],
    homeCityName: origin.name || '',
    originCityId: origin.id,
    from: route[0],
    path: route,
    trail: [],
    speedMs: timing.speedMs,
    stepMs: timing.stepMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops,
    initialTroops: troops,
    unitType: kind,
    battleId: '',
  };
  stampCityArmyName(march, origin);
  if (includeDecoys && typeof api.attachLordDecoys === 'function') api.attachLordDecoys(march, true);
  if ((Number(march.troops) || 0) < 1 && !(Number(pendingDecoys) > 0)) {
    state.marches.delete(id);
    return { error: '没有可加入的疑兵' };
  }
  state.marches.set(id, march);
  return { march, duration };
}

function redirectCaptureReturns() {
  // 返程中的部队保持原路线回城。玩家改打新城时，不把它们改成向新目标行军。
  return [];
}

function markDefenderRelief(march) {
  if (!march) return;
  march.role = 'support';
  march.supportSide = 'defender';
  march.reliefCounterattack = false;
  bumpMarchStruct(march);
}

function markAttackerAssist(march) {
  if (!march) return;
  march.supportSide = 'attacker';
  march.reliefCounterattack = false;
  bumpMarchStruct(march);
}

function dispatchAttackFromSources(p, ctx) {
  const { map, city, target, sources, occupiedCityIds, factionTouchesTarget } = ctx;
  const speedMs = marchTileMs();
  const now = Date.now();
  const ownIds = api.ownedCityIdsOf(p.uid);
  const plans = [];
  const seenCity = new Set();
  const seenMarch = new Set();

  for (const src of sources) {
    if (src.type === 'garrison') {
      if (seenMarch.has(src.marchId)) return send(p.ws, { t: 'toast', text: '同一支野外驻军只能选择一次' });
      seenMarch.add(src.marchId);
      const garrison = state.marches.get(src.marchId);
      if (!garrison || garrison.uid !== p.uid) {
        return send(p.ws, { t: 'toast', text: '选择的野外驻军不存在或不属于你' });
      }
      if (garrison.status !== 'garrison' || garrison.battleId) {
        return send(p.ws, { t: 'toast', text: '该野外驻军当前无法出征' });
      }
      const cell = garrison.target || garrison.from;
      const decoyHome = garrison.decoyArmy === true;
      if (!cell || (isCityCoreCell(map, cell) && !decoyHome)) {
        return send(p.ws, { t: 'toast', text: '该野外驻军的位置不能作为出兵起点' });
      }
      const route = pacedPath(map, cell, target, p.uid, garrison.originCityId || marchOriginCityId(garrison), 'attack');
      if (!route || route.length < 2) {
        return send(p.ws, { t: 'toast', text: '野外驻军找不到进攻路线' });
      }
      const stock = Math.max(0, Math.round(Number(garrison.troops) || 0));
      if (src.troops > stock) {
        return send(p.ws, { t: 'toast', text: `野外驻军只有 ${stock} 兵，不能超出驻军数量出兵` });
      }
      plans.push({ type: 'garrison', garrison, route, troops: src.troops });
      continue;
    }

    if (!src.unitType) return send(p.ws, { t: 'toast', text: '请选择出征兵种' });
    const cityKind = `${src.cityId}:${src.unitType}`;
    if (seenCity.has(cityKind)) return send(p.ws, { t: 'toast', text: '同一座城池的同一兵种只能选择一次' });
    seenCity.add(cityKind);
    const origin = map.cities.find((item) => item && item.id === src.cityId);
    if (!origin) return send(p.ws, { t: 'toast', text: '选择的城池不存在' });
    if (!ownIds.includes(src.cityId)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」不是你的城池，不能从这里出兵` });
    }
    if (occupiedCityIds.has(src.cityId)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」正在交战，不能派出守军` });
    }
    if (!factionTouchesTarget) {
      return send(p.ws, { t: 'toast', text: `「${city.name}」与你的势力都不接壤，无法进攻` });
    }
    const from = cityCore(map, origin);
    if (!from) return send(p.ws, { t: 'toast', text: `「${origin.name}」没有设置核心点` });
    const route = pacedPath(map, from, target, p.uid, origin.id, 'attack');
    if (!route || route.length < 2) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」找不到通往「${city.name}」的行军路线` });
    }
    const stock = api.troopCountsOfCity(src.cityId)[src.unitType] || 0;
    const reserved = src.unitType === 'infantry' ? api.conscriptReservedTroops(p.uid, src.cityId) : 0;
    const free = Math.max(0, stock - reserved);
    if (src.troops > free) {
      return send(p.ws, {
        t: 'toast',
        text: reserved > 0
          ? `「${origin.name}」已有 ${reserved} 兵被征召，还可出征 ${free} 兵`
          : `「${origin.name}」只有 ${stock} 兵，不能超出城池兵力出兵`,
      });
    }
    if (src.troops < 1 && src.decoys !== true && !(src.decoyCount > 0)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」出兵数量至少为 1` });
    }
    const plan = { type: 'city', city: origin, route, troops: src.troops, unitType: src.unitType, decoys: src.decoys === true && !(src.decoyCount > 0) };
    const decoyError = bindRequestedDecoys(p.uid, plan, src.decoyCount, origin.id);
    if (decoyError) return send(p.ws, { t: 'toast', text: decoyError });
    plans.push(plan);
  }
  if (!plans.length) return send(p.ws, { t: 'toast', text: '请先选择出兵城池并填写数量' });
  const attackPlans = foldHomeDecoyPlans(plans);
  const freshAttack = !ctx.defenderRelief && !ctx.assist && !cityHostileAttackLive(city.id);

  let longestDuration = 0;
  const dispatched = [];
  let assistOpened = false;
  const rememberAssist = (march, troops) => {
    if (!march) return;
    if (!assistOpened && typeof api.beginVassalAssist === 'function' && api.beginVassalAssist(p.uid)) {
      assistOpened = true;
    }
    if (assistOpened && typeof api.trackVassalAssistMarch === 'function') {
      api.trackVassalAssistMarch(march.id, p.uid, troops);
    }
  };
  for (const plan of attackPlans) {
    if (plan.type === 'garrison') {
      const result = createGarrisonAttackOrder(
        p,
        city,
        target,
        { garrison: plan.garrison, path: plan.route },
        plan.route,
        plan.troops,
        speedMs,
        now,
      );
      if (result.error) return send(p.ws, { t: 'toast', text: result.error });
      if (ctx.defenderRelief) markDefenderRelief(result.march);
      else if (ctx.assist) markAttackerAssist(result.march);
      if (ctx.assist) rememberAssist(result.march, plan.troops);
      longestDuration = Math.max(longestDuration, result.duration);
      dispatched.push(`野外驻军 ${plan.troops}`);
      continue;
    }
    const result = createCityAttackMarch(p, city, target, plan.city, plan.route, plan.troops, speedMs, now, plan.decoyAdd > 0 ? false : plan.decoys === true, plan.decoyAdd || 0, plan.unitType);
    if (result.error) return send(p.ws, { t: 'toast', text: result.error });
    const decoyError = takeHomeDecoys(plan, result.march);
    if (decoyError) {
      state.marches.delete(result.march.id);
      return send(p.ws, { t: 'toast', text: decoyError });
    }
    if (ctx.defenderRelief) markDefenderRelief(result.march);
    else if (ctx.assist) markAttackerAssist(result.march);
    if (ctx.assist) rememberAssist(result.march, plan.troops);
    api.addCityTroopKind(plan.city.id, plan.unitType || 'infantry', -plan.troops);
    longestDuration = Math.max(longestDuration, result.duration);
    const sent = plan.troops + (plan.decoyAdd || 0);
    dispatched.push(plan.decoyAdd > 0 ? `${plan.city.name} ${sent}（疑军 ${plan.decoyAdd}）` : `${plan.city.name} ${plan.troops}`);
  }

  const verb = ctx.defenderRelief ? '驰援' : ctx.assist ? '助战' : '出征';
  send(p.ws, {
    t: 'toast',
    text: `已${verb}「${city.name}」：${dispatched.join('、')} 兵，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
  });
  if (verb === '出征' && typeof api.tutorialNote === 'function') {
    const citySources = (sources || []).filter((item) => item.type === 'city');
    const from = citySources.length === 1 ? citySources[0] : null;
    if (from) {
      api.tutorialNote(p.uid, {
        kind: 'march',
        fromCityId: from.cityId,
        targetCityId: city.id,
        unitType: from.unitType,
        qty: from.troops,
        departed: true,
      });
    }
  }
  api.cancelCapitalMoveOnCityAttack(city.id);
  if (freshAttack) announceMainCityAttack(city, p);
  redirectCaptureReturns(p, city, target, now);
  broadcastMarchState();
  api.broadcastResources();
}

function releaseConscriptIfDefenseShort(cityId) {
  const id = String(cityId || '');
  if (!id || !cityBattleOf(id)) return;
  const stock = api.troopsOfCity(id);
  for (const order of [...state.vassalOrders.values()]) {
    if (!order || (order.status !== 'ready' && order.status !== 'obeyed')) continue;
    const sources = Array.isArray(order.sources) ? order.sources : [];
    const kept = [];
    let dropped = false;
    for (const src of sources) {
      if (String(src.cityId || '') !== id) {
        kept.push(src);
        continue;
      }
      const pledged = Math.max(0, Math.round(Number(src.troops) || 0));
      const decoyCount = Math.max(0, Math.round(Number(src.decoyCount) || 0));
      if (stock - pledged >= 1 || (pledged < 1 && decoyCount > 0)) {
        kept.push(src);
        continue;
      }
      dropped = true;
    }
    if (!dropped) continue;
    order.sources = kept;
    const vassal = api.relationProfile(order.vassalUid);
    const map = api.roomMap();
    const city = map && map.cities.find((item) => item && item.id === id);
    const cityName = (city && city.name) || '城池';
    const text = `${vassal ? vassal.name : '附庸'} 的「${cityName}」未被征召的兵已损耗完，防御兵力不足，不再参与这次征召`;
    api.sendTo(api.roundPlayerList(), { t: 'sys', text });
    if (!kept.length) {
      api.notifyVassalOrderStatus(order, 'cancelled');
      api.dropVassalOrder(order.id);
    } else {
      api.notifyVassalOrderStatus(order, order.status);
    }
    api.notifyConscriptReserve(order.vassalUid);
    api.saveRoundSnapshotNow();
  }
}

function normalizeConscriptGroup(msg) {
  const group = String(msg && msg.conscriptGroup || '');
  return group === 'cabinet' || group === 'vassal' ? group : '';
}

function conscriptOrderIsCabinet(order) {
  return typeof api.isCabinetMember === 'function' && api.isCabinetMember(order && order.vassalUid);
}

function pledgedOrdersFor(lordUid, cityId, group) {
  return [...state.vassalOrders.values()].filter((order) => {
    if (!order || (order.status !== 'obeyed' && order.status !== 'ready')) return false;
    if (order.lordUid !== lordUid || order.cityId !== cityId) return false;
    if (!group) return true;
    const cabinet = conscriptOrderIsCabinet(order);
    return group === 'cabinet' ? cabinet : !cabinet;
  });
}

function spawnStockGarrison(order, profile, map, cityId, troops, includeDecoys = false, decoyCount = 0, unitType = 'infantry') {
  const city = map.cities.find((item) => item && item.id === cityId);
  const core = cityCore(map, city);
  const kind = unitTypeOf(unitType) || 'infantry';
  const have = Math.max(0, Math.floor(Number(api.troopCountsOfCity(cityId)[kind]) || 0));
  const take = Math.min(Math.max(0, Math.round(Number(troops) || 0)), have);
  const add = Math.max(0, Math.round(Number(decoyCount) || 0));
  if (!city || !core || !profile) return null;
  if (take < 1 && !includeDecoys && add < 1) return null;
  if (take > 0) api.addCityTroopKind(cityId, kind, -take);
  const now = Date.now();
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const cell = { x: core.x, y: core.y };
  const march = {
    id,
    uid: order.vassalUid,
    playerId: profile.id || '',
    playerName: profile.name || '',
    color: profile.color || '#3fe0c8',
    role: 'move',
    status: 'garrison',
    targetCityId: city.id,
    targetCityName: city.name || '',
    target: cell,
    home: cell,
    homeCityName: city.name || '',
    originCityId: city.id,
    from: cell,
    path: [cell],
    speedMs: marchTileMs(),
    stepMs: [],
    startAt: now,
    arriveAt: now,
    travelMs: 0,
    troops: take,
    initialTroops: take,
    unitType: kind,
    battleId: '',
    vassalOrderId: order.id,
    stockGarrison: true,
  };
  stampCityArmyName(march, city);
  if (add > 0) {
    const plan = {};
    const missing = bindRequestedDecoys(order.vassalUid, plan, add, cityId) || takeHomeDecoys(plan, march);
    if (missing) {
      if (take > 0) api.addCityTroopKind(cityId, kind, take);
      return null;
    }
  } else if (includeDecoys && typeof api.attachLordDecoys === 'function') {
    api.attachLordDecoys(march, true);
  }
  if ((Number(march.troops) || 0) < 1) {
    if (take > 0) api.addCityTroopKind(cityId, kind, take);
    return null;
  }
  state.marches.set(id, march);
  return march;
}

/** 筹备超时：每座城的守军变成一支停在该城核心上的征调部队。 */
function liftConscriptCityStock(order) {
  const map = api.roomMap();
  const sources = Array.isArray(order && order.sources) ? order.sources.slice() : [];
  if (!map || !order) return sources;
  const profile = state.players.get(order.vassalUid) || api.relationProfile(order.vassalUid);
  const next = [];
  let lifted = false;
  for (const src of sources) {
    if (!src || src.type !== 'city') {
      next.push(src);
      continue;
    }
    const march = spawnStockGarrison(order, profile, map, src.cityId, src.troops, src.decoys === true, src.decoyCount, src.unitType || 'infantry');
    if (!march) {
      next.push(src);
      continue;
    }
    lifted = true;
    next.push({
      type: 'garrison',
      marchId: march.id,
      troops: Math.max(0, Math.round(Number(march.troops) || 0)),
      stockGarrison: true,
    });
  }
  if (lifted && typeof api.broadcastResources === 'function') api.broadcastResources();
  return next;
}

function foldStockGarrison(march) {
  if (!march) return;
  creditReturningTroops(march);
  state.marches.delete(march.id);
}

/** 已经替宗主出发的征召部队。取消征召时不能收回指挥权，兵仍不算附庸自己的。 */
function conscriptMarchDispatched(march) {
  if (!march || march.forLord !== true) return false;
  if (march.battleId) return true;
  return march.status === 'marching' || march.status === 'fighting';
}

function releaseConscriptHold(order) {
  if (!order) return;
  const liftedIds = new Set();
  for (const src of order.sources || []) {
    if (src && src.stockGarrison && src.marchId) liftedIds.add(String(src.marchId));
  }
  const folding = [];
  for (const march of state.marches.values()) {
    if (!march || String(march.vassalOrderId || '') !== String(order.id)) continue;
    if (conscriptMarchDispatched(march)) continue;
    if (march.status !== 'garrison') {
      endConscriptCommand(march);
      continue;
    }
    if (march.stockGarrison === true || liftedIds.has(String(march.id))) {
      folding.push(march);
      continue;
    }
    endConscriptCommand(march);
  }
  for (const src of order.sources || []) {
    const linked = src && src.marchId ? state.marches.get(String(src.marchId)) : null;
    if (!linked || folding.includes(linked)) continue;
    if (conscriptMarchDispatched(linked)) continue;
    if (linked.stockGarrison === true || liftedIds.has(String(linked.id))) continue;
    endConscriptCommand(linked);
  }
  if (!folding.length) return;
  for (const march of folding) foldStockGarrison(march);
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
}

function launchPledgedGarrison(order, march, city, target, map, now) {
  if (!march || march.status !== 'garrison' || march.battleId || march.seizeHold) return null;
  if (String(march.vassalOrderId || '') !== String(order.id)) return null;
  const cell = marchCellAt(march, now) || march.from || march.target;
  if (!cell) return null;
  const path = pacedPath(map, cell, target, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
  if (!path || path.length < 2) return null;
  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = carriedMarchSpeed(march) || marchTileMs();
  march.role = 'attack';
  march.status = 'marching';
  march.forLord = true;
  march.claimUid = order.lordUid;
  march.vassalOrderId = order.id;
  bumpMarchStruct(march);
  march.battleId = '';
  march.from = { x: cell.x, y: cell.y };
  march.path = path;
  march.target = { x: target.x, y: target.y };
  march.targetCityId = city.id;
  march.targetCityName = city.name || '';
  stampMarchTiming(march, path, now, speedMs);
  return march;
}

function launchConscriptOnlyAttack(p, map, city, target, msg) {
  const shieldBlock = api.occupationShieldBlock(city.id);
  if (shieldBlock) return send(p.ws, { t: 'toast', text: shieldBlock });
  const group = normalizeConscriptGroup(msg);
  const pledged = pledgedOrdersFor(p.uid, city.id, group);
  const label = group === 'cabinet' ? '内阁' : group === 'vassal' ? '附庸' : '征召';
  if (!pledged.length) return send(p.ws, { t: 'toast', text: `没有已就绪的${label}征召部队` });
  const freshAttack = !cityHostileAttackLive(city.id);
  const launched = dispatchPledgedVassalOrders(p, city, target, map, group);
  if (!launched) {
    return send(p.ws, { t: 'toast', text: `${label}征召部队正在防守或没有可出的兵，本次没有出征` });
  }
  api.cancelCapitalMoveOnCityAttack(city.id);
  if (freshAttack) announceMainCityAttack(city, p);
  send(p.ws, { t: 'toast', text: `已出征「${city.name}」，由已就绪的${label}征召部队出战` });
  if (typeof api.tutorialNote === 'function') {
    api.tutorialNote(p.uid, {
      kind: 'march',
      targetCityId: city.id,
      conscript: true,
    });
  }
  if (typeof api.tutorialHoldConscript === 'function') api.tutorialHoldConscript(p.uid, city.id);
  broadcastMarchState();
  api.broadcastResources();
}

function dispatchPledgedVassalOrders(p, city, target, map, group) {
  const pledged = pledgedOrdersFor(p.uid, city.id, group);
  if (!pledged.length) return;
  const speedMs = marchTileMs();
  const now = Date.now();
  let any = false;
  for (const order of pledged) {
    const vassal = state.players.get(order.vassalUid) || api.relationProfile(order.vassalUid);
    if (!vassal) {
      api.dropVassalOrder(order.id);
      continue;
    }
    const owned = api.ownedCityIdsOf(order.vassalUid);
    const occupied = new Set([...state.battles.values()].map((b) => b.cityId));
    const parts = [];
    for (const src of order.sources || []) {
      if (src && src.type === 'garrison') {
        const march = state.marches.get(String(src.marchId || ''));
        const sent = launchPledgedGarrison(order, march, city, target, map, now);
        if (!sent) continue;
        parts.push(`${String(sent.name || '').trim() || '驻军'} ${sent.troops}`);
        any = true;
        continue;
      }
      if (!owned.includes(src.cityId)) continue;
      if (occupied.has(src.cityId)) continue;
      const origin = map.cities.find((item) => item && item.id === src.cityId);
      if (!origin) continue;
      const from = cityCore(map, origin);
      if (!from) continue;
      const route = pacedPath(map, from, target, order.vassalUid, origin.id, 'attack');
      if (!route || route.length < 2) continue;
      const take = Math.min(Math.max(0, Math.round(Number(src.troops) || 0)), api.troopsOfCity(src.cityId));
      const add = Math.max(0, Math.round(Number(src.decoyCount) || 0));
      if (take < 1 && src.decoys !== true && add < 1) continue;
      const result = createCityAttackMarch(vassal, city, target, origin, route, take, speedMs, now, src.decoys === true && add < 1, add);
      if (!result || result.error || !result.march) continue;
      if (add > 0) {
        const plan = {};
        const decoyError = bindRequestedDecoys(order.vassalUid, plan, add, origin.id) || takeHomeDecoys(plan, result.march);
        if (decoyError || (Number(result.march.troops) || 0) < 1) {
          state.marches.delete(result.march.id);
          continue;
        }
      }
      result.march.claimUid = order.lordUid;
      result.march.vassalOrderId = order.id;
      result.march.forLord = true;
      if (take > 0) api.addCityStock(src.cityId, 'troops', -take);
      parts.push(add > 0 ? `「${origin.name}」${take + add}（疑军 ${add}）` : `「${origin.name}」${take}`);
      any = true;
    }
    api.dropVassalOrder(order.id);
    api.notifyVassalOrderStatus(order, 'dispatched');
    api.notifyConscriptReserve(order.vassalUid);
    const online = state.players.get(order.vassalUid);
    if (!parts.length) {
      if (online) send(online.ws, { t: 'toast', text: `宗主出征「${city.name}」时，你的城池没有可出兵的兵力` });
      continue;
    }
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `${vassal.name} 领命出兵：从 ${parts.join('、')} 兵随宗主 ${p.name} 进攻「${city.name}」，攻下的城池归宗主 ${p.name}`,
    });
    if (online) {
      send(online.ws, {
        t: 'vassal-order-result',
        ok: true,
        action: 'obey',
        text: `你的部队已随宗主出征「${city.name}」`,
      });
    }
  }
  if (any) {
    broadcastMarchState();
    api.broadcastResources();
    api.saveRoundSnapshotNow();
  }
  return any;
}

function readBattleExtraDefense(cityId) {
  const battle = cityBattleOf(cityId);
  if (!battle || battle.defenseExtraStart === undefined) return null;
  return Math.max(0, Math.round(Number(battleCountsAt(battle, Date.now()).extraLeft) || 0));
}

function writeBattleExtraDefense(cityId, hp) {
  const battle = cityBattleOf(cityId);
  if (!battle) return false;
  const now = Date.now();
  const counts = battleCountsAt(battle, now);
  commitGroupArmies(battle, counts, now);
  const extra = Math.max(0, Math.round(Number(hp) || 0));
  const wall = Math.max(0, Math.round(Number(counts.wallLeft) || 0));
  battle.defenseExtraStart = extra;
  battle.defenseWallStart = wall;
  battle.defenseExtraLeft = extra;
  battle.defenseWallLeft = wall;
  battle.defenseStart = extra + wall;
  battle.defenseLeft = extra + wall;
  return true;
}

function cityBattleOf(cityId) {
  const id = String(cityId || '');
  if (!id) return null;
  return [...state.battles.values()].find((battle) => battle && !battle.field && String(battle.cityId || '') === id) || null;
}

function tutorialMarchSent(player, cityId) {
  return [...state.marches.values()].some((march) => (
    march && Number(march.uid) === Number(player.uid) && march.targetCityId === cityId
  ));
}

function tutorialDispatchAttack(player, targetCityId, troops) {
  const map = api.roomMap();
  const city = map && map.cities.find((item) => item && item.id === targetCityId);
  const from = player && api.playerCity(player);
  const core = city ? cityCore(map, city) : null;
  if (!player || !city || !from || !core) return false;
  const silent = { readyState: 1, send() {} };
  attackOrder({ ...player, ws: silent }, {
    x: core.x,
    y: core.y,
    cityId: city.id,
    sources: [{ type: 'city', cityId: from.id, unitType: 'infantry', troops }],
  });
  if (tutorialMarchSent(player, city.id)) return true;
  const fromCore = cityCore(map, from);
  const route = fromCore && pacedPath(map, fromCore, core, player.uid, from.id, 'attack');
  const have = Math.max(0, Math.floor(Number(api.troopCountsOfCity(from.id).infantry) || 0));
  const take = Math.min(Math.max(0, Math.floor(Number(troops) || 0)), have);
  if (!route || route.length < 2 || take < 1) {
    console.log(`[教学] 教习没能出兵攻打 ${city.name}${route && route.length >= 2 ? '' : '，没有行军路线'}`);
    return false;
  }
  const result = createCityAttackMarch(player, city, core, from, route, take, marchTileMs(), Date.now(), false, 0, 'infantry');
  if (!result || result.error || !result.march) {
    console.log(`[教学] 教习没能出兵攻打 ${city.name}`);
    return false;
  }
  api.addCityTroopKind(from.id, 'infantry', -take);
  announceMainCityAttack(city, player);
  broadcastMarchState();
  api.broadcastResources();
  console.log(`[教学] 教习出兵攻打 ${city.name}（${take} 兵）`);
  return true;
}

function attackOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  const targetCityId = String(msg.cityId || '');
  const targetIndex = cityIndexAt(map, tx, ty);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || targetIndex < 0) {
    return send(p.ws, { t: 'toast', text: '只能攻打城池核心格子' });
  }
  const city = map.cities[targetIndex];
  if (!city || city.id !== targetCityId) {
    return send(p.ws, { t: 'toast', text: '目标城池不匹配' });
  }
  const tutorialSources = normalizeAttackSources(msg.sources).filter((item) => item.type === 'city');
  const tutorialFrom = tutorialSources.length === 1 ? tutorialSources[0] : null;
  if (typeof api.tutorialGate === 'function') {
    const blocked = api.tutorialGate(p.uid, {
      kind: 'march',
      fromCityId: tutorialFrom ? tutorialFrom.cityId : '',
      targetCityId: city.id,
      unitType: tutorialFrom ? tutorialFrom.unitType : '',
      qty: tutorialFrom ? tutorialFrom.troops : 0,
      conscript: msg.conscriptOnly === true,
    });
    if (blocked) return send(p.ws, { t: 'toast', text: blocked });
  }
  const core = cityCore(map, city);
  if (!core || core.x !== tx || core.y !== ty) {
    return send(p.ws, { t: 'toast', text: '这里不是城池核心格；攻打核心才能发起进攻，领地空格只能行军驻扎' });
  }
  const defender = cityOwnerOf(city.id);
  const attackerRootUid = api.factionRootUid(p.uid);
  const battleNow = cityBattleOf(city.id);
  const sameFaction = !!(defender && api.factionRootUid(defender.uid) === attackerRootUid);
  const defenderRelief = sameFaction && !!battleNow;
  const assisting = !!(
    battleNow
    && !sameFaction
    && battleNow.attacker
    && api.factionRootUid(battleNow.attacker.uid) === attackerRootUid
  );
  if (sameFaction && !battleNow) {
    return send(p.ws, {
      t: 'toast',
      text: defender.uid === p.uid ? '不能攻打自己的城池' : '不能攻打同一势力的城池',
    });
  }
  if (!defenderRelief) {
    const shieldBlock = api.occupationShieldBlock(city.id);
    if (shieldBlock) return send(p.ws, { t: 'toast', text: shieldBlock });
  }
  // 实际扣兵城池只能是发起玩家自己的城池，不能扣领主或附庸的兵力。
  const myLordUid = state.vassalInfo.get(p.uid)?.lordUid;
  const ownCityIds = [];
  const factionCityIds = [];
  for (const [cityId, ownerUid] of state.cityOwners) {
    if (!ownerUid) continue;
    if (ownerUid === p.uid) ownCityIds.push(cityId);
    if (api.factionRootUid(ownerUid) === attackerRootUid) factionCityIds.push(cityId);
  }
  if (!ownCityIds.length) return send(p.ws, { t: 'toast', text: '你还没有城池，不能出征' });

  const occupiedCityIds = new Set([...state.battles.values()].map((b) => b.cityId));
  const target = { x: tx, y: ty };
  const mainCity = api.playerCity(p);
  const mainFrom = mainCity ? cityCore(map, mainCity) : null;

  // 附庸算领主的势力。目标与本势力任一城池接壤即可，兵仍从自己的城池出。
  // 有行军路线（跨海、穿过别城）不算接壤。
  const factionTouchesTarget = attackCitiesTouch(map, factionCityIds, city);
  if (!fieldActionAllowed({ action: 'attack-city', factionTouches: factionTouchesTarget })) {
    const verb = defenderRelief ? '驰援' : assisting ? '助战' : '进攻';
    return send(p.ws, { t: 'toast', text: `「${city.name}」与你的势力都不接壤，无法${verb}` });
  }
  const candidates = [];
  for (const cityId of ownCityIds) {
    if (occupiedCityIds.has(cityId)) continue;
    const origin = map.cities.find((item) => item && item.id === cityId);
    if (!origin) continue;
    const from = cityCore(map, origin);
    if (!from) continue;
    if (!factionTouchesTarget) continue;
    const candidatePace = marchPace(map, p.uid, origin.id, 'attack');
    const candidatePath = shortestPath(map, from, target, candidatePace);
    if (!candidatePath || candidatePath.length < 2) continue;
    candidates.push({ city: origin, path: candidatePath, ms: pathPaceMs(candidatePath, candidatePace) });
  }
  const fieldCandidates = garrisonAttackCandidates(p, map, target);
  // 客户端明确选了出兵城池 / 野外驻军时按选择执行，不再自动分配两路发兵
  const sources = normalizeAttackSources(msg.sources);
  if (sources.length) {
    return dispatchAttackFromSources(p, {
      map,
      city,
      target,
      sources,
      occupiedCityIds,
      factionTouchesTarget,
      defenderRelief,
      assist: assisting,
    });
  }
  if (defenderRelief) return send(p.ws, { t: 'toast', text: '请先选择驰援的出兵来源' });
  if (msg.conscriptOnly) return launchConscriptOnlyAttack(p, map, city, target, msg);
  if (!candidates.length && !fieldCandidates.length) {
    return send(p.ws, { t: 'toast', text: `「${city.name}」与你的势力或野外驻军都不接壤，无法进攻` });
  }
  fieldCandidates.sort((a, b) => a.ms - b.ms || a.path.length - b.path.length);
  const fieldCandidate = fieldCandidates[0] || null;

  // 有已占领的前线城市接壤时，优先从该城出兵；只有主城接壤时才单独从主城出兵。
  // 每城独立库存：无兵的城池不能作为出兵起点，直接跳过，不影响有兵城池正常出征。
  candidates.sort((a, b) => a.ms - b.ms || a.path.length - b.path.length);
  const forwardCandidate =
    candidates.find((item) => api.freeTroopsOfCity(p.uid, item.city.id) > 0 && (!mainCity || item.city.id !== mainCity.id))
    || candidates.find((item) => api.freeTroopsOfCity(p.uid, item.city.id) > 0)
    || null;
  if (!forwardCandidate) {
    if (!fieldCandidate) {
      return send(p.ws, { t: 'toast', text: '接壤的己方城池没有可用兵力，请先从有兵的城池运输兵力' });
    }
    return dispatchAttackFromGarrison(
      p,
      city,
      target,
      fieldCandidate,
      fieldCandidate.path,
      Number(msg.troops),
      marchTileMs(),
      Date.now(),
    );
  }
  const originCity = forwardCandidate.city;
  const path = forwardCandidate.path;
  const forwardStock = api.freeTroopsOfCity(p.uid, originCity.id);
  let twoOriginAttack = false;
  let mainPath = null;
  if (mainCity && mainCity.id !== originCity.id && mainFrom) {
    mainPath = pacedPath(map, mainFrom, target, p.uid, mainCity.id, 'attack');
    // 主城这一路走不通、或主城没有兵时不强行分兵，仍从前线城市正常出征
    if (mainPath && mainPath.length >= 2 && api.freeTroopsOfCity(p.uid, mainCity.id) > 0) {
      twoOriginAttack = true;
    } else {
      mainPath = null;
    }
  }
  // 不能攻打自己的宗主（含上级宗主），避免附庸关系反向成环
  if (defender && (defender.uid === myLordUid || api.isSuzerainOf(defender.uid, p.uid))) {
    return send(p.ws, { t: 'toast', text: '不能攻打自己的宗主' });
  }

  const want = Math.round(Number(msg.troops));
  const cityAvailable = cityTroopsOfPlayer(p.uid);
  const fieldAvailable = fieldCandidate
    ? Math.max(0, Number(fieldCandidate.garrison.troops) || 0)
    : 0;
  if (!Number.isFinite(want) || want < 1) return send(p.ws, { t: 'toast', text: '出兵数量至少为 1' });
  if (want > cityAvailable + fieldAvailable) {
    return send(p.ws, {
      t: 'toast',
      text: `出兵数量不能超过当前兵力 ${cityAvailable + fieldAvailable}`,
    });
  }

  const mainStock = twoOriginAttack ? api.freeTroopsOfCity(p.uid, mainCity.id) : 0;
  const sourceAvailable = forwardStock + mainStock;
  if (want > sourceAvailable && !fieldCandidate) {
    return send(p.ws, {
      t: 'toast',
      text: `接壤城池当前可出兵 ${sourceAvailable}（${originCity.name} ${forwardStock}${twoOriginAttack ? `、${mainCity.name} ${mainStock}` : ''}），请先运输兵力`,
    });
  }

  const speedMs = marchTileMs();
  const now = Date.now();
  const cityWant = Math.min(want, sourceAvailable);
  // 两路都只从各自库存出兵；一路库存不足时由另一路补足，仍然不足则不生成 0 兵部队
  let forwardTroops = cityWant;
  let mainTroops = 0;
  if (twoOriginAttack && cityWant >= 2) {
    forwardTroops = Math.min(forwardStock, Math.ceil(cityWant / 2));
    mainTroops = Math.min(mainStock, cityWant - forwardTroops);
    let rest = cityWant - forwardTroops - mainTroops;
    if (rest > 0) {
      const extraForward = Math.min(forwardStock - forwardTroops, rest);
      forwardTroops += extraForward;
      rest -= extraForward;
      mainTroops += Math.min(mainStock - mainTroops, rest);
    }
  }
  const dispatches = [];
  if (forwardTroops > 0) dispatches.push({ city: originCity, path, troops: forwardTroops });
  if (twoOriginAttack && mainTroops > 0) dispatches.push({ city: mainCity, path: mainPath, troops: mainTroops });
  const dispatchedTotal = dispatches.reduce((sum, item) => sum + item.troops, 0);
  const fieldWant = want - dispatchedTotal;
  if (fieldWant > 0 && fieldWant > fieldAvailable) {
    return send(p.ws, {
      t: 'toast',
      text: `接壤城池可出兵 ${sourceAvailable}、野外驻军可出兵 ${fieldAvailable}，当前总可用 ${sourceAvailable + fieldAvailable}`,
    });
  }

  let longestDuration = 0;
  const freshAttack = !defenderRelief && !assisting && !cityHostileAttackLive(city.id);
  for (const dispatch of dispatches) {
    const route = dispatch.path;
    const timing = marchTiming(route, p.uid, speedMs, dispatch.city.id);
    const duration = timing.duration;
    longestDuration = Math.max(longestDuration, duration);
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid: p.uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'attack',
      status: 'marching',
      targetCityId: city.id,
      targetCityName: city.name,
      target,
      home: route[0],
      homeCityName: dispatch.city.name || '',
      originCityId: dispatch.city.id,
      from: route[0],
      path: route,
      trail: [],
      speedMs: timing.speedMs,
      stepMs: timing.stepMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: dispatch.troops,
      initialTroops: dispatch.troops,
      unitType: 'infantry',
      battleId: '',
    };
    stampCityArmyName(march, dispatch.city);
    state.marches.set(id, march);
  }
  // 每城独立库存：从实际出兵的城池扣兵，不能再用玩家总账按主城优先分摊
  for (const dispatch of dispatches) {
    api.addCityStock(dispatch.city.id, 'troops', -dispatch.troops);
  }

  let fieldResult = null;
  if (fieldWant > 0) {
    fieldResult = createGarrisonAttackOrder(
      p,
      city,
      target,
      fieldCandidate,
      fieldCandidate.path,
      fieldWant,
      speedMs,
      now,
    );
    if (fieldResult.error) {
      return send(p.ws, { t: 'toast', text: fieldResult.error });
    }
    longestDuration = Math.max(longestDuration, fieldResult.duration);
  }

  if (fieldResult) {
    const cityText = dispatches.map((item) => `${item.city.name} ${item.troops}`).join('、');
    send(p.ws, {
      t: 'toast',
      text: `已从城池兵（${cityText}）和野外驻军 ${fieldWant} 出征「${city.name}」，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
    });
  } else if (dispatches.length > 1) {
    send(p.ws, {
      t: 'toast',
      text: `已从「${originCity.name}」和主城「${mainCity.name}」两路出征「${city.name}」：${forwardTroops} + ${mainTroops} 兵，预计 ${Math.round(longestDuration / 1000)} 秒抵达`,
    });
  } else {
    send(p.ws, {
      t: 'toast',
      text: `已从「${dispatches[0].city.name}」出征「${city.name}」：${dispatchedTotal} 兵，沿 ${path.length} 格路线前进，预计 ${Math.round(longestDuration / 1000)} 秒`,
    });
  }
  const fromName = fieldResult
    ? '城池兵和野外驻军'
    : dispatches.length > 1
      ? `${originCity.name}、${mainCity.name}`
      : dispatches[0].city.name;
  replayNote(api.recordReplayAction, p, 'attack', {
    from: fromName,
    to: city.name,
    troops: dispatchedTotal,
  }, target);
  redirectCaptureReturns(p, city, target, now);
  api.cancelCapitalMoveOnCityAttack(city.id);
  if (freshAttack) announceMainCityAttack(city, p);
  broadcastMarchState();
  api.broadcastResources();
}

function marchToTileFromSources(p, map, city, target, sources, options = {}) {
  const plunder = options.plunder === true;
  const placeName = plunder
    ? (options.label || '建筑')
    : (city ? `${city.name} 领地` : `空地 (${target.x}, ${target.y})`);
  const speedMs = marchTileMs();
  const now = Date.now();
  const ownIds = api.ownedCityIdsOf(p.uid);
  const occupied = new Set([...state.battles.values()].map((b) => b.cityId));
  const plans = [];
  const seenCity = new Set();
  const seenMarch = new Set();

  for (const src of sources) {
    if (src.type === 'garrison') {
      if (seenMarch.has(src.marchId)) return send(p.ws, { t: 'toast', text: '同一支驻军只能选择一次' });
      seenMarch.add(src.marchId);
      const garrison = state.marches.get(src.marchId);
      if (!garrison || garrison.abandoned || garrison.uid !== p.uid || garrison.status !== 'garrison' || garrison.battleId || garrison.seizeHold) {
        return send(p.ws, { t: 'toast', text: '选择的驻军不存在或当前不能派出' });
      }
      const cell = garrison.target || garrison.from;
      const decoyHome = garrison.decoyArmy === true;
      if (!cell || (isCityCoreCell(map, cell) && !decoyHome)) {
        return send(p.ws, { t: 'toast', text: '该驻军的位置不能作为出兵起点' });
      }
      const stock = Math.max(0, Math.round(Number(garrison.troops) || 0));
      if (decoyHome) {
        if (src.troops < 1 || src.troops > stock) {
          return send(p.ws, { t: 'toast', text: `疑军只有 ${stock} 兵，派出数量需在 1 到 ${stock} 之间` });
        }
      } else if (stock < 1 || src.troops !== stock) {
        return send(p.ws, { t: 'toast', text: '驻军必须整支出动' });
      }
      const route = pacedPath(map, cell, target, p.uid, garrison.originCityId || marchOriginCityId(garrison), 'attack');
      if (!route || route.length < 2) {
        return send(p.ws, { t: 'toast', text: '这支驻军找不到通往目标空格的路线' });
      }
      plans.push({ type: 'garrison', garrison, cell, route, troops: decoyHome ? src.troops : stock, decoyArmy: decoyHome });
      continue;
    }
    if (!src.unitType) return send(p.ws, { t: 'toast', text: '请选择出征兵种' });
    const cityKind = `${src.cityId}:${src.unitType}`;
    if (seenCity.has(cityKind)) return send(p.ws, { t: 'toast', text: '同一座城池的同一兵种只能选择一次' });
    seenCity.add(cityKind);
    if (!ownIds.includes(src.cityId)) return send(p.ws, { t: 'toast', text: '只能从自己的城池出兵' });
    const origin = map.cities.find((item) => item && item.id === src.cityId);
    if (!origin) return send(p.ws, { t: 'toast', text: '选择的城池不存在' });
    if (occupied.has(src.cityId)) return send(p.ws, { t: 'toast', text: `「${origin.name}」正在交战，不能派出守军` });
    const from = cityCore(map, origin);
    if (!from) return send(p.ws, { t: 'toast', text: `「${origin.name}」没有设置核心点` });
    const route = pacedPath(map, from, target, p.uid, origin.id, 'attack');
    if (!route || route.length < 2) return send(p.ws, { t: 'toast', text: `「${origin.name}」找不到通往目标的行军路线` });
    const stock = api.troopCountsOfCity(src.cityId)[src.unitType] || 0;
    const reserved = src.unitType === 'infantry' ? api.conscriptReservedTroops(p.uid, src.cityId) : 0;
    const free = Math.max(0, stock - reserved);
    if (src.troops > free) {
      return send(p.ws, {
        t: 'toast',
        text: reserved > 0
          ? `「${origin.name}」已有 ${reserved} 兵被征召，还可出兵 ${free}`
          : `「${origin.name}」只有 ${stock} 兵，不能超出城池兵力出兵`,
      });
    }
    if (src.troops < 1 && src.decoys !== true && !(src.decoyCount > 0)) {
      return send(p.ws, { t: 'toast', text: `「${origin.name}」出兵数量至少为 1` });
    }
    const plan = {
      type: 'city',
      city: origin,
      route,
      troops: src.troops,
      unitType: src.unitType,
      decoys: src.decoys === true && !(src.decoyCount > 0),
    };
    const decoyError = bindRequestedDecoys(p.uid, plan, src.decoyCount, origin.id);
    if (decoyError) return send(p.ws, { t: 'toast', text: decoyError });
    plans.push(plan);
  }
  if (!plans.length) return send(p.ws, { t: 'toast', text: '请先选择出兵来源' });
  const movePlans = foldHomeDecoyPlans(plans);

  let longest = 0;
  const dispatched = [];
  for (const plan of movePlans) {
    if (plan.type === 'garrison') {
      const march = plan.garrison;
      if (plan.decoyArmy === true) {
        const peeled = takeDecoyParty(march, plan.troops);
        if (peeled.error) return send(p.ws, { t: 'toast', text: peeled.error });
        const timing = marchTiming(plan.route, p.uid, speedMs, march.originCityId || marchOriginCityId(march));
        const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
        const split = {
          id,
          uid: p.uid,
          playerId: p.id,
          playerName: p.name,
          color: p.color || '#3fe0c8',
          role: 'move',
          status: 'marching',
          decoyArmy: false,
          name: '',
          targetCityId: city ? city.id : '',
          targetCityName: placeName,
          target,
          home: march.home || plan.cell,
          homeCityName: march.homeCityName || '',
          originCityId: march.originCityId || '',
          from: plan.cell,
          path: plan.route,
          trail: [],
          speedMs: timing.speedMs,
          stepMs: timing.stepMs,
          startAt: now,
          arriveAt: now + timing.duration,
          travelMs: timing.duration,
          troops: peeled.take,
          initialTroops: peeled.take,
          decoyTroops: peeled.take,
          battleId: '',
        };
        stampCityArmyName(split, cityLabelOf(split.originCityId, split.homeCityName));
        if (plunder) split.plunderKey = `${target.x},${target.y}`;
        state.marches.set(id, split);
        longest = Math.max(longest, timing.duration);
        dispatched.push(`${split.name} ${peeled.take}`);
        continue;
      }
      appendMarchTrail(march, traveledSegment(march, now, plan.cell));
      const timing = stampMarchTiming(march, plan.route, now, carriedMarchSpeed(march));
      march.role = 'move';
      march.status = 'marching';
      bumpMarchStruct(march);
      march.battleId = '';
      bumpMarchStruct(march);
      march.from = { x: plan.cell.x, y: plan.cell.y };
      bumpMarchStruct(march);
      march.path = plan.route;
      bumpMarchStruct(march);
      march.target = { x: target.x, y: target.y };
      bumpMarchStruct(march);
      march.targetCityId = city ? city.id : '';
      bumpMarchStruct(march);
      march.targetCityName = placeName;
      if (plunder) march.plunderKey = `${target.x},${target.y}`;
      longest = Math.max(longest, timing.duration);
      dispatched.push(`驻军 ${plan.troops}`);
      continue;
    }
    const kind = unitTypeOf(plan.unitType) || 'infantry';
    const timing = marchTiming(plan.route, p.uid, speedMs, plan.city.id, { unitType: kind });
    const duration = timing.duration;
    longest = Math.max(longest, duration);
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid: p.uid,
      playerId: p.id,
      playerName: p.name,
      color: p.color || '#3fe0c8',
      role: 'move',
      status: 'marching',
      targetCityId: city ? city.id : '',
      targetCityName: placeName,
      target,
      home: plan.route[0],
      homeCityName: plan.city.name || '',
      originCityId: plan.city.id,
      from: plan.route[0],
      path: plan.route,
      trail: [],
      speedMs: timing.speedMs,
      stepMs: timing.stepMs,
      startAt: now,
      arriveAt: now + duration,
      travelMs: duration,
      troops: plan.troops,
      initialTroops: plan.troops,
      unitType: kind,
      battleId: '',
    };
    stampCityArmyName(march, plan.city);
    if (plunder) march.plunderKey = `${target.x},${target.y}`;
    if (!(plan.decoyAdd > 0) && plan.decoys === true && typeof api.attachLordDecoys === 'function') api.attachLordDecoys(march, true);
    const decoyError = takeHomeDecoys(plan, march);
    if (decoyError) {
      state.marches.delete(id);
      return send(p.ws, { t: 'toast', text: decoyError });
    }
    if ((Number(march.troops) || 0) < 1) {
      state.marches.delete(id);
      return send(p.ws, { t: 'toast', text: '没有可加入的疑兵' });
    }
    state.marches.set(id, march);
    api.addCityTroopKind(plan.city.id, kind, -plan.troops);
    const sent = plan.troops + (plan.decoyAdd || 0);
    dispatched.push(plan.decoyAdd > 0 ? `${plan.city.name} ${sent}（疑军 ${plan.decoyAdd}）` : `${plan.city.name} ${plan.troops}`);
  }

  send(p.ws, {
    t: 'toast',
    text: plunder
      ? `已向${placeName}出兵劫掠：${dispatched.join('、')} 兵，预计 ${Math.round(longest / 1000)} 秒抵达后交战`
      : (city
        ? `已向「${city.name}」领地驻军：${dispatched.join('、')} 兵，预计 ${Math.round(longest / 1000)} 秒抵达后驻扎`
        : `已向空地 (${target.x}, ${target.y}) 驻军：${dispatched.join('、')} 兵，预计 ${Math.round(longest / 1000)} 秒抵达后驻扎`),
  });
  broadcastMarchState();
  api.broadcastResources();
}

function marchToTileOrder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) {
    return send(p.ws, { t: 'toast', text: '目标格不在地图范围内' });
  }
  const targetIndex = cityIndexAt(map, tx, ty);
  const city = targetIndex >= 0 ? map.cities[targetIndex] : null;
  if (!city) return send(p.ws, { t: 'toast', text: '非城池格子不能驻军' });
  const core = cityCore(map, city);
  if (core && core.x === tx && core.y === ty) {
    return send(p.ws, { t: 'toast', text: '城池核心格请使用「攻打」' });
  }
  if (blocksMarch(cellAttrAt(map.cellAttrs, tx, ty))) {
    return send(p.ws, { t: 'toast', text: '该位置禁止驻军' });
  }
  const defender = cityOwnerOf(city.id);
  if (!fieldActionAllowed({
    action: 'garrison',
    ownCell: !!(defender && defender.uid === p.uid),
  })) {
    return send(p.ws, { t: 'toast', text: '这块空地不能驻军' });
  }
  const placeName = `${city.name} 领地`;
  // 客户端明确选了出兵城池时按选择发兵，不再固定从主城出发
  const sources = normalizeAttackSources(msg.sources);
  if (sources.length) {
    return marchToTileFromSources(p, map, city, { x: tx, y: ty }, sources);
  }
  const ownCity = api.playerCity(p);
  if (!ownCity) return send(p.ws, { t: 'toast', text: '你还没有城池，不能出征' });
  if ([...state.battles.values()].some((b) => b.cityId === ownCity.id)) {
    return send(p.ws, { t: 'toast', text: '你的城池正在交战，不能出征' });
  }
  const from = cityCore(map, ownCity);
  if (!from) return send(p.ws, { t: 'toast', text: '你的城池没有设置核心点' });

  const target = { x: tx, y: ty };
  const path = pacedPath(map, from, target, p.uid, ownCity.id, 'attack');
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往目标的行军路线' });

  const want = Math.round(Number(msg.troops));
  const available = cityTroopsOfPlayer(p.uid);
  if (!Number.isFinite(want) || want < 1) return send(p.ws, { t: 'toast', text: '出兵数量至少为 1' });
  if (want > available) return send(p.ws, { t: 'toast', text: `出兵数量不能超过当前兵力 ${available}` });

  const timing = marchTiming(path, p.uid, marchTileMs(), ownCity && ownCity.id);
  const duration = timing.duration;
  const now = Date.now();
  const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
  const march = {
    id,
    uid: p.uid,
    playerId: p.id,
    playerName: p.name,
    color: p.color || '#3fe0c8',
    role: 'move',
    status: 'marching',
    targetCityId: city ? city.id : '',
    targetCityName: placeName,
    target,
    home: from,
    homeCityName: ownCity.name || '',
    originCityId: ownCity.id,
    from,
    path,
    trail: [],
    speedMs: timing.speedMs,
    stepMs: timing.stepMs,
    startAt: now,
    arriveAt: now + duration,
    travelMs: duration,
    troops: want,
    initialTroops: want,
    battleId: '',
  };
  stampCityArmyName(march, ownCity);
  addTroopsToPlayer(p.uid, -want);
  state.marches.set(id, march);
  send(p.ws, {
    t: 'toast',
    text: `已向${placeName}驻军：${want} 兵，目标 (${tx}, ${ty})，预计 ${Math.round(duration / 1000)} 秒抵达后驻扎`,
  });
  broadcastMarchState();
  api.broadcastResources();
}

function isCityCoreCell(map, cell) {
  if (!map || !cell) return false;
  const index = cityIndexAt(map, cell.x, cell.y);
  if (index < 0) return false;
  const core = cityCore(map, map.cities[index]);
  return !!core && sameCell(core, cell);
}

function garrisonMarchAtCell(march, cell, troops, now, cityName = '驻守点') {
  if (!march || !cell) return;
  march.status = 'garrison';
  bumpMarchStruct(march);
  march.path = [{ x: cell.x, y: cell.y }];
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.target = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.targetCityName = cityName;
  march.startAt = now;
  bumpMarchStruct(march);
  march.arriveAt = now;
  bumpMarchStruct(march);
  march.travelMs = 0;
  march.battleId = '';
  clearParkedTrail(march);
  bumpMarchStruct(march);
  march.troops = Math.max(0, Math.round(Number(troops) || 0));
}

/** 还没进交战、格子上有兵的部队。追击、援军、返程和驻军都算。 */
function canMeetOnCell(march) {
  if (!march || march.battleId || march.seizeHold) return false;
  if (march.status !== 'marching' && march.status !== 'garrison' && march.status !== 'returning') return false;
  return Math.round(Number(march.troops) || 0) >= 1;
}

/**
 * 交战用的落点。驻军若记在核心格上，按城下那一格空格算，
 * 因为核心格本身不发生野外遭遇，部队实际停在旁边的空格。
 */
function encounterCell(march, now, map) {
  const cell = marchCellAt(march, now);
  if (!cell || !map) return null;
  if (march.status === 'garrison' && isCityCoreCell(map, cell)) return cityFootCell(map, cell);
  return cell;
}

function findEnemyMarchOnCell(march, cell, now) {
  if (!march || !cell) return null;
  const map = api.roomMap();
  // 同一势力的驻军可以停在同一空格。弃城派出的部队不算己方，可以被选成目标。
  for (const other of state.marches.values()) {
    if (!other || other.id === march.id || !canMeetOnCell(other)) continue;
    if (marchesAreFriendly(march, other)) continue;
    const otherCell = encounterCell(other, now, map);
    if (sameCell(otherCell, cell)) return other;
  }
  return null;
}

function startNonCoreEncounter(march, opponent, cell, now) {
  const map = api.roomMap();
  if (!map || !march || !opponent || !cell || isCityCoreCell(map, cell)) return false;
  return startFieldBattle(march, opponent, cell, now, true) === true;
}

function arriveMarchAtTile(march, now) {
  const cell = march.target || march.from;
  if (march.plunderKey && startEstatePlunder(march, cell, now)) {
    api.saveRoundSnapshotNow();
    return;
  }
  const map = api.roomMap();
  const targetIndex = cityIndexAt(map, cell.x, cell.y);
  const city = targetIndex >= 0 ? map.cities[targetIndex] : null;
  march.status = 'garrison';
  bumpMarchStruct(march);
  march.path = [{ x: cell.x, y: cell.y }];
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.target = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.targetCityName = city ? `${city.name} 领地` : '驻扎点';
  march.startAt = now;
  bumpMarchStruct(march);
  march.arriveAt = now;
  bumpMarchStruct(march);
  march.travelMs = 0;
  march.battleId = '';
  clearParkedTrail(march);
  bumpMarchStruct(march);
  if (map && blocksMarch(cellAttrAt(map.cellAttrs, cell.x, cell.y))) {
    beginReturn(march, march.troops, now);
    const ws = sessions.get(String(march.uid))?.ws;
    if (ws && ws.readyState === 1) {
      send(ws, { t: 'toast', text: '该位置禁止驻军，部队返程' });
    }
    api.saveRoundSnapshotNow();
    return;
  }
  if (joinEstateDefense(march, cell, now)) {
    api.saveRoundSnapshotNow();
    return;
  }
  // 非核心格上已有敌对部队：不再驻扎，直接就地遭遇战
  const opponent = findEnemyMarchOnCell(march, cell, now);
  if (startNonCoreEncounter(march, opponent, cell, now)) {
    api.saveRoundSnapshotNow();
    return;
  }
  const ws = sessions.get(String(march.uid))?.ws;
  if (ws && ws.readyState === 1) {
    send(ws, { t: 'toast', text: `部队已抵达「${march.targetCityName}」(${cell.x}, ${cell.y}) 并驻扎：${march.troops} 兵` });
  }
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${march.playerName} 的 ${march.troops} 兵抵达「${march.targetCityName}」(${cell.x}, ${cell.y}) 驻扎`,
  });
  api.saveRoundSnapshotNow();
}

function stationMarch(p, id) {
  const march = state.marches.get(String(id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (denyConscriptCommand(p, march, '驻军')) return sendMarches(p.uid);
  if (march.status === 'returning') {
    send(p.ws, { t: 'toast', text: '返程中的部队不能驻军' });
    return sendMarches(p.uid);
  }
  if (march.status !== 'marching') {
    send(p.ws, { t: 'toast', text: '只有行军中的部队可以驻军' });
    return sendMarches(p.uid);
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能驻军' });
    return sendMarches(p.uid);
  }
  const now = Date.now();
  const map = api.roomMap();
  const rawCell = marchCellAt(march, now) || march.from;
  const cell = cityFootCell(map, rawCell);
  if (!cell) {
    send(p.ws, { t: 'toast', text: rawCell && map && isCityCoreCell(map, rawCell) ? '城池核心格不能驻军' : '无法定位部队当前位置' });
    return;
  }
  if (map && cityIndexAt(map, cell.x, cell.y) < 0) {
    send(p.ws, { t: 'toast', text: '非城池格子不能驻军' });
    return;
  }
  if (map && blocksMarch(cellAttrAt(map.cellAttrs, cell.x, cell.y))) {
    send(p.ws, { t: 'toast', text: '该位置禁止驻军' });
    return;
  }
  march.status = 'garrison';
  bumpMarchStruct(march);
  march.path = [{ x: cell.x, y: cell.y }];
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.target = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.targetCityName = '驻军点';
  march.startAt = now;
  bumpMarchStruct(march);
  march.arriveAt = now;
  bumpMarchStruct(march);
  march.travelMs = 0;
  march.battleId = '';
  clearParkedTrail(march);
  bumpMarchStruct(march);
  if (march.chaseTargetId) {
    const oldTarget = state.marches.get(march.chaseTargetId);
    if (oldTarget && Array.isArray(oldTarget.chasedBy)) {
      oldTarget.chasedBy = oldTarget.chasedBy.filter((mid) => mid !== march.id);
      bumpMarchStruct(oldTarget);
    }
    march.chaseTargetId = '';
    bumpMarchStruct(march);
  }
  // 驻军点同格有敌对部队时，立刻转为非核心格遭遇战
  const opponent = findEnemyMarchOnCell(march, cell, now);
  if (startNonCoreEncounter(march, opponent, cell, now)) {
    api.saveRoundSnapshotNow();
    return;
  }
  send(p.ws, { t: 'toast', text: `部队已在 (${cell.x}, ${cell.y}) 驻军：${march.troops} 兵` });
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${march.playerName} 的 ${march.troops} 兵在 (${cell.x}, ${cell.y}) 驻军`,
  });
  broadcastMarchState();
  api.saveRoundSnapshotNow();
}

function changeMarchTarget(p, msg) {
  const march = state.marches.get(String(msg.id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (denyConscriptCommand(p, march, '变更目标')) return sendMarches(p.uid);
  // 出征部队（attack）与野外驻军（move）都可以变更目标；驻军改打城池时下面会转成攻城部队
  if (march.role !== 'attack' && march.role !== 'move') {
    send(p.ws, { t: 'toast', text: '只有出征部队可以变更目标' });
    return;
  }
  if (march.status === 'returning') {
    send(p.ws, { t: 'toast', text: '返程中的部队不能变更目标' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前状态不能变更目标' });
    return;
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能变更目标' });
    return;
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });
  const cityId = String(msg.cityId || '');
  const city = api.mapCities().find((c) => c.id === cityId) || null;
  if (!city) return send(p.ws, { t: 'toast', text: '目标城池不存在' });
  const shieldBlock = api.occupationShieldBlock(city.id);
  if (shieldBlock) return send(p.ws, { t: 'toast', text: shieldBlock });
  const ownCity = api.playerCity(p);
  if (ownCity && ownCity.id === city.id) {
    return send(p.ws, { t: 'toast', text: '不能把己方城池设为新目标' });
  }
  const dest = cityCore(map, city);
  if (!dest) return send(p.ws, { t: 'toast', text: '目标城池没有核心点' });
  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
  if (!isCityCoreCell(map, cell)) {
    const attackerRootUid = api.factionRootUid(p.uid);
    const factionCityIds = [];
    for (const [ownedId, ownerUid] of state.cityOwners) {
      if (ownerUid && api.factionRootUid(ownerUid) === attackerRootUid) factionCityIds.push(ownedId);
    }
    const touches = attackCitiesTouch(map, factionCityIds, city);
    if (!fieldActionAllowed({ action: 'attack-city', factionTouches: touches })) {
      return send(p.ws, { t: 'toast', text: `「${city.name}」与你的势力都不接壤，无法进攻` });
    }
  }
  const path = pacedPath(map, cell, dest, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往新目标的行军路线' });
  const freshAttack = String(march.targetCityId || '') !== String(city.id)
    && march.reliefCounterattack !== true
    && march.supportSide !== 'defender'
    && !cityHostileAttackLive(city.id, march.id);

  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = carriedMarchSpeed(march);
  // 野外驻军（role=move）改为攻打城池：转成攻城部队，抵达后按攻方进入交战
  if (march.role === 'move') {
    march.role = 'attack';
    march.initialTroops = Math.max(0, Math.round(Number(march.troops) || 0));
  }
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.path = path;
  bumpMarchStruct(march);
  march.target = dest;
  bumpMarchStruct(march);
  march.targetCityId = city.id;
  bumpMarchStruct(march);
  march.targetCityName = city.name;
  const timing = stampMarchTiming(march, path, now, speedMs);
  const duration = timing.duration;
  send(p.ws, {
    t: 'toast',
    text: `部队已变更目标为「${city.name}」：从当前格沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒`,
  });
  if (march.role === 'attack') {
    api.cancelCapitalMoveOnCityAttack(city.id);
    if (freshAttack) announceMainCityAttack(city, p);
  }
  broadcastMarchState();
}

function changeMarchCellTarget(p, msg) {
  const march = state.marches.get(String(msg.id || ''));
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (denyConscriptCommand(p, march, '变更目标')) return sendMarches(p.uid);
  if (march.role !== 'attack' && march.role !== 'move') {
    send(p.ws, { t: 'toast', text: '只有出征部队可以变更驻扎点' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前状态不能变更驻扎点' });
    return;
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能变更驻扎点' });
    return;
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });

  const tx = Number(msg.x);
  const ty = Number(msg.y);
  if (!Number.isInteger(tx) || !Number.isInteger(ty) || tx < 0 || ty < 0 || tx >= map.width || ty >= map.height) {
    return send(p.ws, { t: 'toast', text: '目标格不在地图范围内' });
  }
  const cityIndex = cityIndexAt(map, tx, ty);
  const city = cityIndex >= 0 ? map.cities[cityIndex] : null;
  if (!city) return send(p.ws, { t: 'toast', text: '非城池格子不能驻军' });
  const core = cityCore(map, city);
  if (core && core.x === tx && core.y === ty) {
    return send(p.ws, { t: 'toast', text: '城池核心格不能驻军' });
  }
  if (blocksMarch(cellAttrAt(map.cellAttrs, tx, ty))) {
    return send(p.ws, { t: 'toast', text: '该位置禁止驻军' });
  }
  const cellOwner = city ? cityOwnerOf(city.id) : null;
  if (!fieldActionAllowed({
    action: 'garrison',
    ownCell: !!(cellOwner && cellOwner.uid === p.uid),
  })) {
    return send(p.ws, { t: 'toast', text: '这块空地不能驻军' });
  }

  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
  const dest = { x: tx, y: ty };
  const path = pacedPath(map, cell, dest, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
  if (!path || path.length < 2) return send(p.ws, { t: 'toast', text: '找不到通往该格的行军路线' });

  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = carriedMarchSpeed(march);
  march.role = 'move';
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.path = path;
  bumpMarchStruct(march);
  march.target = dest;
  bumpMarchStruct(march);
  march.targetCityId = city ? city.id : '';
  bumpMarchStruct(march);
  march.targetCityName = city ? `${city.name} 领地` : `空地 (${tx}, ${ty})`;
  const timing = stampMarchTiming(march, path, now, speedMs);
  const duration = timing.duration;
  send(p.ws, {
    t: 'toast',
    text: city
      ? `驻扎点已改为 (${tx}, ${ty})「${city.name}」领地：沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒抵达`
      : `驻扎点已改为空地 (${tx}, ${ty})：沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒抵达`,
  });
  broadcastMarchState();
}

function reinforceMarch(p, msg) {
  if (boatsActive(p.uid)) {
    send(p.ws, { t: 'toast', text: '破釜沉舟期间，你的部队不能作为援军' });
    return;
  }
  const march = state.marches.get(String(msg.id || ''));
  if (march && typeof api.lordRejectsReinforcement === 'function' && api.lordRejectsReinforcement(march.uid)) {
    send(p.ws, { t: 'toast', text: '破釜沉舟期间，这支军队不能被增援' });
    return;
  }
  if (!march || march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return sendMarches(p.uid);
  }
  if (march.role !== 'attack' && march.role !== 'move') {
    send(p.ws, { t: 'toast', text: '这支部队不能驰援' });
    return;
  }
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: '当前状态不能驰援' });
    return;
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: '兵力为 0 的部队不能驰援' });
    return;
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });
  const cityId = String(msg.cityId || '');
  const city = api.mapCities().find((c) => c.id === cityId) || null;
  if (!city) return send(p.ws, { t: 'toast', text: '目标城池不存在' });
  const owner = cityOwnerOf(city.id);
  const sameFaction = !!(owner && api.factionRootUid(owner.uid) === api.factionRootUid(p.uid));
  const cityInBattle = [...state.battles.values()].some((b) => b && !b.field && b.cityId === city.id);
  if (!canRelieveCity({ sameFaction, cityInBattle })) {
    return send(p.ws, {
      t: 'toast',
      text: sameFaction ? `「${city.name}」没有交战，不用驰援` : '只能驰援本势力正在交战的城池',
    });
  }
  const dest = cityCore(map, city);
  if (!dest) return send(p.ws, { t: 'toast', text: '目标城池没有核心点' });
  const now = Date.now();
  const cell = marchCellAt(march, now) || march.from || (march.path && march.path[0]);
  if (!cell) return send(p.ws, { t: 'toast', text: '无法定位部队当前位置' });
  const path = pacedPath(map, cell, dest, march.uid, march.originCityId || marchOriginCityId(march), 'attack');
  if (!path || path.length < 2) {
    if (path && path.length === 1 && sameCell(cell, dest)) {
      march.role = 'support';
      march.supportSide = 'defender';
      bumpMarchStruct(march);
      march.reliefCounterattack = false;
      march.targetCityId = city.id;
      bumpMarchStruct(march);
      march.targetCityName = city.name;
      march.target = dest;
      bumpMarchStruct(march);
      joinBattleWithSupport(march, now);
      return;
    }
    return send(p.ws, { t: 'toast', text: '找不到通往该城的路线' });
  }
  appendMarchTrail(march, traveledSegment(march, now, cell));
  const speedMs = carriedMarchSpeed(march);
  march.role = 'support';
  march.supportSide = 'defender';
  bumpMarchStruct(march);
  march.reliefCounterattack = false;
  march.status = 'marching';
  bumpMarchStruct(march);
  march.battleId = '';
  bumpMarchStruct(march);
  march.from = { x: cell.x, y: cell.y };
  bumpMarchStruct(march);
  march.path = path;
  bumpMarchStruct(march);
  march.target = dest;
  bumpMarchStruct(march);
  march.targetCityId = city.id;
  bumpMarchStruct(march);
  march.targetCityName = city.name;
  const timing = stampMarchTiming(march, path, now, speedMs);
  const duration = timing.duration;
  send(p.ws, {
    t: 'toast',
    text: `已驰援「${city.name}」：沿 ${path.length} 格路线前进，预计 ${Math.round(duration / 1000)} 秒抵达`,
  });
  broadcastMarchState();
}

publishBinding('marchBroadcastCache', () => marchBroadcastCache, (value) => { marchBroadcastCache = value; });

function recallFightingMarch(p, march, asLord = false) {
  const now = Date.now();
  const battle = march.battleId ? state.battles.get(march.battleId) : null;
  const alive = api.aliveTroopsOfMarch(march, now);
  if (alive <= 0) {
    send(p.ws, { t: 'toast', text: '交战剩余兵力为 0，不能召回' });
    return api.sendMarches(p.uid);
  }
  if (!battle) {
    api.beginReturn(march, alive, now, 'recall');
    march.recallUsed = true;
    march.recalledAt = now;
    send(p.ws, { t: 'march-recalled', id: march.id, status: march.status, troops: march.troops, arriveAt: march.arriveAt });
    recallToast(p, march, asLord, asLord
      ? `已让被征召部队从交战中返程，剩余 ${alive} 兵开始返回`
      : `已从交战中召回，剩余 ${alive} 兵开始返回`);
    api.broadcastMarchState();
    api.broadcastResources();
    return;
  }

  const counts = api.battleCountsAt(battle, now);
  commitGroupArmies(battle, counts, now);
  dropGroupArmy(battle, march.id);
  const attackerSupportIds = Array.isArray(battle.attackerSupportMarchIds) ? battle.attackerSupportMarchIds : [];
  const defenderSupportIds = Array.isArray(battle.supportMarchIds) ? battle.supportMarchIds : [];
  const parties = Array.isArray(battle.parties) ? battle.parties : [];
  const partyIndex = parties.findIndex((party) => (party.marchIds || []).includes(march.id));
  const nextParties = (counts.parties || []).slice();
  if (partyIndex >= 0) {
    const party = parties[partyIndex];
    party.marchIds = (party.marchIds || []).filter((id) => id !== march.id);
    const left = Math.max(0, (counts.parties[partyIndex] || 0) - alive);
    nextParties[partyIndex] = left;
    party.initial = left;
    party.troops = left;
    if (left <= 0 || !party.marchIds.length) {
      parties.splice(partyIndex, 1);
      nextParties.splice(partyIndex, 1);
    }
    battle.parties = parties;
  }
  const isAttackerPrimary = battle.attackerMarchId === march.id;
  const isAttackerSupport = attackerSupportIds.includes(march.id);
  const isDefenderPrimary = battle.defenderMarchId === march.id;
  const isDefenderSupport = defenderSupportIds.includes(march.id);
  if (march.claimUid) battle.claimUid = battle.claimUid || march.claimUid;
  if (isAttackerPrimary) battle.attackerMarchId = '';
  if (isAttackerSupport) battle.attackerSupportMarchIds = attackerSupportIds.filter((id) => id !== march.id);
  if (isDefenderPrimary) battle.defenderMarchId = '';
  if (isDefenderSupport) battle.supportMarchIds = defenderSupportIds.filter((id) => id !== march.id);
  march.battleId = '';

  const nextAttacker = battle.initialAttacker;
  const nextDefender = battle.initialDefender;
  if (isAttackerPrimary) {
    battle.attackerSplitBase = 0;
    battle.attackerOwnInitial = 0;
  }
  if (isAttackerSupport) {
    const weight = Math.max(0, Math.round(Number(march.initialTroops) || 0));
    battle.attackerSupportTotal = Math.max(0, Number(battle.attackerSupportTotal) - weight);
  }
  if (isDefenderPrimary && battle.field) battle.supportBase = 0;
  if (isDefenderSupport) {
    const weight = Math.max(0, Math.round(Number(march.initialTroops) || 0));
    battle.supportTotal = Math.max(0, Number(battle.supportTotal) - weight);
  }

  api.beginReturn(march, alive, now, 'recall');
  march.recallUsed = true;
  march.recalledAt = now;
  const defenseHolds = cityWallHolds(battle, nextAttacker, nextDefender);
  const nextCounts = { attacker: nextAttacker, defender: nextDefender, parties: nextParties, defenseHolds };
  const partiesRemain = nextParties.some((troops) => troops > 0);
  if (partiesRemain) {
    (battle.parties || []).forEach((party, index) => {
      party.initial = Math.max(0, Number(nextParties[index]) || 0);
      party.troops = party.initial;
    });
    battle.attackerTroops = nextAttacker;
    battle.defenderTroops = nextDefender;
    battle.initialAttacker = nextAttacker;
    battle.initialDefender = nextDefender;
    battle.startedAt = now;
    if (api.battleSideCount(nextCounts) <= 1) api.concludeMultiBattle(battle, nextCounts, now);
    else {
      api.syncBattleMarchTroops(battle, nextCounts);
      api.sendTo(api.roundPlayerList(), {
        t: 'sys',
        text: `${march.playerName} 从交战中召回 ${alive} 兵，其余各方按剩余兵力继续`,
      });
    }
  } else if (!defenseHolds && (nextAttacker <= 0 || nextDefender <= 0)) api.finishBattle(battle, nextAttacker, nextDefender, now);
  else {
    battle.attackerTroops = nextAttacker;
    battle.defenderTroops = nextDefender;
    battle.initialAttacker = nextAttacker;
    battle.initialDefender = nextDefender;
    battle.startedAt = now;
    api.syncBattleMarchTroops(battle, { attacker: nextAttacker, defender: nextDefender });
    api.sendTo(api.roundPlayerList(), {
      t: 'sys',
      text: `${march.playerName} 从交战中召回 ${alive} 兵，战斗按剩余兵力继续`,
    });
  }
  send(p.ws, {
    t: 'march-recalled',
    id: march.id,
    status: 'returning',
    recallUsed: true,
    troops: alive,
    arriveAt: march.arriveAt,
  });
  recallToast(p, march, asLord, asLord
    ? `已让被征召部队从交战中返程，剩余 ${alive} 兵开始返回`
    : `已从交战中召回，剩余 ${alive} 兵开始返回`);
  replayNote(api.recordReplayAction, p, 'recall', { troops: alive }, march.target || march.from);
  api.broadcastMarchState();
  api.broadcastResources();
}

function recallMarch(p, id, options = {}) {
  const asLord = options.asLord === true;
  const march = state.marches.get(String(id || ''));
  if (!march) {
    send(p.ws, { t: 'toast', text: asLord ? '这支被征召部队已不在' : '这支部队已不在你的出征队列中' });
    return api.sendMarches(p.uid);
  }
  if (asLord) {
    if (!conscriptedMarch(march) || Number(march.claimUid) !== Number(p.uid)) {
      send(p.ws, { t: 'toast', text: '只能返程自己征召的部队' });
      return api.sendMarches(p.uid);
    }
  } else if (march.uid !== p.uid) {
    send(p.ws, { t: 'toast', text: '这支部队已不在你的出征队列中' });
    return api.sendMarches(p.uid);
  } else if (conscriptedMarch(march)) {
    send(p.ws, { t: 'toast', text: '被征召部队不能召回，只有自己主动派出的部队可以召回' });
    return api.sendMarches(p.uid);
  }

  // 连续点击 / 已经下令召回：每支部队只允许召回一次
  if (march.status === 'returning') {
    send(p.ws, {
      t: 'march-recall-denied',
      id: march.id,
      reason: '返程中的部队不能操作',
      status: march.status,
      recallUsed: true,
      arriveAt: march.arriveAt,
    });
    send(p.ws, { t: 'toast', text: '返程中的部队不能操作' });
    return api.sendMarches(p.uid);
  }
  if (march.recallUsed) {
    send(p.ws, {
      t: 'march-recall-denied',
      id: march.id,
      reason: asLord ? '这支被征召部队已经返程' : '这支部队已经召回，不能再次召回',
      status: march.status,
      recallUsed: true,
      arriveAt: march.arriveAt,
    });
    send(p.ws, { t: 'toast', text: asLord ? '这支被征召部队已经返程' : '这支部队已经召回，不能再次召回' });
    return api.sendMarches(p.uid);
  }
  if (march.status === 'fighting') return recallFightingMarch(p, march, asLord);
  if (march.status !== 'marching' && march.status !== 'garrison') {
    send(p.ws, { t: 'toast', text: asLord ? '当前被征召部队不能返程' : '当前部队不能召回' });
    return api.sendMarches(p.uid);
  }
  if (Number(march.troops) <= 0) {
    send(p.ws, { t: 'toast', text: asLord ? '兵力为 0 的被征召部队不能返程' : '兵力为 0 的部队不能召回' });
    return api.sendMarches(p.uid);
  }

  const now = Date.now();
  if (march.status === 'garrison') {
    // 驻军状态没有行军路线，直接从驻军格走最短路径回城
    api.beginReturn(march, march.troops, now, 'recall');
    march.recallUsed = true;
    march.recalledAt = now;
    send(p.ws, {
      t: 'march-recalled',
      id: march.id,
      status: march.status,
      troops: march.troops,
      arriveAt: march.arriveAt,
    });
    recallToast(p, march, asLord, asLord ? '被征召的驻军部队已开始返程' : '驻军部队已开始返程');
    api.broadcastMarchState();
    api.broadcastResources();
    return;
  }
  const path = Array.isArray(march.path) ? march.path : [];
  const speedMs = api.carriedMarchSpeed(march);
  const startAt = Number(march.startAt) || now;
  const arriveAt = Number(march.arriveAt) || startAt;
  const progress = Math.max(0, Math.min(1, (now - startAt) / Math.max(1, arriveAt - startAt)));
  const currentIndex = api.marchIndexAtProgress(path, progress, api.marchStepWeights(march, path));
  const here = marchCellAt(march, now) || path[currentIndex] || march.from || path[0];
  // 从当前格子直接回到触发这次出兵的城，不先折回驻扎点
  const map = api.roomMap();
  const origin = march.originCityId || marchOriginCityId(march);
  let home = null;
  if (map && origin && Array.isArray(map.cities)) {
    const city = map.cities.find((item) => item && String(item.id) === String(origin));
    home = city ? cityCore(map, city) : null;
  }
  if (!home) home = march.home;
  let returnPath = map && here && home
    ? pacedPath(map, here, home, march.uid, origin, 'attack')
    : null;
  if (!returnPath || returnPath.length < 2) {
    returnPath = path.slice(0, currentIndex + 1).reverse();
  }
  const returnSteps = Math.max(0, returnPath.length - 1);

  march.returnPath = returnPath;
  march.returnSteps = returnSteps;
  march.status = 'returning';
  march.recallUsed = true;
  march.recalledAt = now;
  march.battleId = '';
  // 召回后不再追击目标，并从目标的 chasedBy 里移除自己
  if (march.chaseTargetId) {
    const oldTarget = state.marches.get(march.chaseTargetId);
    if (oldTarget && Array.isArray(oldTarget.chasedBy)) {
      oldTarget.chasedBy = oldTarget.chasedBy.filter((mid) => mid !== march.id);
      api.bumpMarchStruct(oldTarget);
    }
    march.chaseTargetId = '';
  }
  march.returnReason = 'recall';
  api.stampMarchTiming(march, returnPath, now, speedMs, { mode: 'attack' });

  send(p.ws, {
    t: 'march-recalled',
    id: march.id,
    status: 'returning',
    recallUsed: true,
    arriveAt: march.arriveAt,
    returnPath,
  });
  recallToast(
    p,
    march,
    asLord,
    asLord
      ? `已让被征召部队返程：从当前格子返回「${march.homeCityName || '出发城池'}」`
      : `已下令召回：部队从当前格子返回「${march.homeCityName || '出发城池'}」`,
  );
  replayNote(api.recordReplayAction, p, 'recall', { troops: march.troops }, march.target || march.from);
  api.broadcastMarchState();
}

function lordCommandsMarch(march, lordUid) {
  if (!march || lordUid === undefined || lordUid === null || lordUid === '') return false;
  return Number(march.uid) === Number(lordUid) || Number(march.claimUid) === Number(lordUid);
}

function citiesOfPlayer(uid) {
  const ids = [];
  if (state.cityOwners) {
    for (const [cityId, owner] of state.cityOwners) {
      if (Number(owner) === Number(uid)) ids.push(cityId);
    }
  }
  return ids;
}

function clearChaseLink(chase) {
  const target = chase.chaseTargetId ? state.marches.get(chase.chaseTargetId) : null;
  if (target && Array.isArray(target.chasedBy)) {
    target.chasedBy = target.chasedBy.filter((id) => id !== chase.id);
    bumpMarchStruct(target);
  }
  chase.chaseTargetId = '';
  bumpMarchStruct(chase);
}

/** 追击已经打起来以后会清掉 chaseTargetId，改从交战里找被追的那一支。 */
function chasedMarchOf(chase, vassalUid) {
  if (!chase) return null;
  const named = chase.chaseTargetId ? state.marches.get(chase.chaseTargetId) : null;
  if (named && Number(named.uid) === Number(vassalUid)) return named;
  const battle = chase.battleId ? state.battles.get(chase.battleId) : null;
  if (!battle) return null;
  const onAttacker = battle.attackerMarchId === chase.id
    || (battle.attackerSupportMarchIds || []).includes(chase.id)
    || (battle.parties || []).some((party) => sameBattleFaction(chase.uid, party.uid) && (party.marchIds || []).includes(chase.id));
  const ids = onAttacker
    ? [battle.defenderMarchId, ...(battle.supportMarchIds || [])]
    : [battle.attackerMarchId, ...(battle.attackerSupportMarchIds || [])];
  for (const id of ids) {
    const march = id ? state.marches.get(id) : null;
    if (march && Number(march.uid) === Number(vassalUid)) return march;
  }
  return null;
}

function cityWallHolds(battle, attacker, defender) {
  if (!battle || battle.fortress || battle.field) return false;
  if ((Number(attacker) || 0) <= 0 || (Number(defender) || 0) > 0) return false;
  return defensePools(battle).total > 0;
}

function battleSideCountNow(battle) {
  if (!battle) return 0;
  const parties = (battle.parties || []).filter((party) => Math.round(Number(party.initial) || 0) > 0).length;
  const attacker = Math.round(Number(battle.initialAttacker) || 0);
  const defender = Math.round(Number(battle.initialDefender) || 0);
  const wall = cityWallHolds(battle, attacker, defender);
  return (attacker > 0 ? 1 : 0) + (defender > 0 || wall ? 1 : 0) + parties;
}

/**
 * 把一支部队从当前交战里拿出来，兵力按此刻的剩余计算。
 * holdFinish 为真时不立刻结束战斗，方便同一场里先撤出多支再收尾。
 */
function pullMarchFromBattle(march, now, holdFinish = false) {
  const left = aliveTroopsOfMarch(march, now);
  const battle = march.battleId ? state.battles.get(march.battleId) : null;
  march.troops = left;
  if (!battle) return { left, battle: null, shouldClose: false };
  const counts = battleCountsAt(battle, now);
  freezeBattleCounts(battle, counts, now);
  ensureGroupArmies(battle);
  const inArmies = armyIndex(battle.attackerArmies, march.id) >= 0
    || armyIndex(battle.defenderArmies, march.id) >= 0;
  if (inArmies) dropGroupArmy(battle, march.id);
  if (battle.attackerMarchId === march.id) {
    const rest = (battle.attackerSupportMarchIds || []).filter((id) => id !== march.id && state.marches.has(id));
    battle.attackerMarchId = rest[0] || '';
    battle.attackerSupportMarchIds = rest.slice(1);
  } else {
    battle.attackerSupportMarchIds = (battle.attackerSupportMarchIds || []).filter((id) => id !== march.id);
  }
  if (battle.defenderMarchId === march.id) battle.defenderMarchId = '';
  battle.supportMarchIds = (battle.supportMarchIds || []).filter((id) => id !== march.id);
  const keptParties = [];
  for (const party of battle.parties || []) {
    const ids = Array.isArray(party.marchIds) ? party.marchIds : [];
    if (!ids.includes(march.id)) {
      keptParties.push(party);
      continue;
    }
    party.marchIds = ids.filter((id) => id !== march.id);
    party.initial = Math.max(0, Math.round(Number(party.initial) || 0) - left);
    party.troops = party.initial;
    if (party.marchIds.length && party.initial > 0) keptParties.push(party);
  }
  battle.parties = keptParties;
  march.battleId = '';
  bumpMarchStruct(march);
  const shouldClose = battleSideCountNow(battle) < 2;
  if (shouldClose && !holdFinish && state.battles.has(battle.id)) {
    finishBattle(battle, battle.initialAttacker, battle.initialDefender, now);
  }
  return { left, battle, shouldClose };
}

function closeBattleIfThin(battle, now) {
  if (!battle || !state.battles.has(battle.id)) return;
  if (battleSideCountNow(battle) >= 2) return;
  finishBattle(battle, battle.initialAttacker, battle.initialDefender, now);
}

/** 攻方已经没人了，但第三方还在打：把第三方升成攻方，守军继续守。 */
function promoteForeignParty(battle, now) {
  const party = (battle.parties || []).find((item) => Math.round(Number(item.initial) || 0) > 0 && (item.marchIds || []).length);
  if (!party || Math.round(Number(battle.initialAttacker) || 0) > 0) return;
  const ids = party.marchIds.filter((id) => state.marches.has(id));
  const marches = ids.map((id) => state.marches.get(id)).filter(Boolean);
  assignMarchPortions(ids, party.initial);
  battle.attacker = { uid: party.uid, id: party.playerId || '', name: party.name || '第三方' };
  battle.attackerMarchId = ids[0] || '';
  battle.attackerSupportMarchIds = ids.slice(1);
  battle.attackerSupportTotal = marches.slice(1).reduce((sum, march) => sum + Math.max(0, Math.round(Number(march.troops) || 0)), 0);
  battle.attackerOwnInitial = marches[0] ? Math.max(0, Math.round(Number(marches[0].troops) || 0)) : 0;
  battle.attackerSplitBase = battle.attackerOwnInitial;
  battle.initialAttacker = Math.max(0, Math.round(Number(party.initial) || 0));
  battle.attackerTroops = battle.initialAttacker;
  battle.attackerArmies = marches.map((march) => ({ marchId: march.id, initial: Math.max(0, Math.round(Number(march.troops) || 0)) }));
  battle.attackerCursor = 0;
  battle.parties = (battle.parties || []).filter((item) => item !== party);
  battle.claimUid = party.uid;
  battle.startedAt = now || Date.now();
}

function foreignBattleOnCity(cityId, lordUid) {
  for (const battle of state.battles.values()) {
    if (!battle || battle.field || String(battle.cityId) !== String(cityId)) continue;
    const attackerForeign = Math.round(Number(battle.initialAttacker) || Number(battle.attackerTroops) || 0) > 0
      && battle.attacker
      && !sameBattleFaction(battle.attacker.uid, lordUid);
    const partyForeign = (battle.parties || []).some((party) => (
      Math.round(Number(party.initial) || Number(party.troops) || 0) > 0
      && !sameBattleFaction(party.uid, lordUid)
    ));
    if (attackerForeign || partyForeign) return battle;
  }
  return null;
}

function recallLordChases(lordUid, vassalUid, now) {
  const rows = [];
  for (const march of [...state.marches.values()]) {
    if (!lordCommandsMarch(march, lordUid) || march.role !== 'chase') continue;
    if (march.status !== 'marching' && march.status !== 'fighting') continue;
    const target = chasedMarchOf(march, vassalUid);
    if (!target) continue;
    rows.push({ march, target });
  }
  if (!rows.length) return 0;
  const closing = [];
  for (const row of rows) {
    clearChaseLink(row.march);
    row.target.listedForLord = lordUid;
    bumpMarchStruct(row.target);
    const pulled = pullMarchFromBattle(row.march, now, true);
    if (pulled.shouldClose && pulled.battle) closing.push(pulled.battle);
    if (state.marches.has(row.march.id)) beginReturn(row.march, pulled.left, now, 'allegiance');
  }
  for (const battle of closing) closeBattleIfThin(battle, now);
  const who = rows[0].target.playerName || '对方';
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${who} 成为同阵营，正在追击或交战的追击部队已召回`,
  });
  return rows.length;
}

function lordAttackOnCity(march, lordUid, cityId) {
  if (!lordCommandsMarch(march, lordUid)) return false;
  if (String(march.targetCityId || '') !== String(cityId)) return false;
  if (march.seizeHold || march.role === 'chase' || march.role === 'move') return false;
  if (march.role === 'support' && march.supportSide !== 'attacker') return false;
  return march.status === 'marching' || march.status === 'fighting';
}

function turnMarchIntoRelief(march, battle, cityId, now) {
  const pulled = march.status === 'fighting'
    ? pullMarchFromBattle(march, now, true)
    : { left: Math.max(0, Math.round(Number(march.troops) || 0)), battle: null, shouldClose: false };
  if (pulled.left <= 0) {
    if (state.marches.has(march.id)) state.marches.delete(march.id);
    return pulled;
  }
  const cityName = (api.mapCities && api.mapCities().find((city) => city && city.id === cityId)?.name) || march.targetCityName || '城池';
  march.role = 'support';
  march.supportSide = 'defender';
  march.reliefCounterattack = false;
  march.targetCityId = cityId;
  march.targetCityName = cityName;
  march.troops = pulled.left;
  march.battleId = '';
  bumpMarchStruct(march);
  if (march.status === 'fighting' && battle && state.battles.has(battle.id)) {
    addSupportToBattle(march, battle, now);
  } else {
    march.status = 'marching';
    bumpMarchStruct(march);
  }
  return pulled;
}

function redirectLordAttacks(lordUid, vassalUid, now) {
  let changed = 0;
  const closing = [];
  for (const cityId of citiesOfPlayer(vassalUid)) {
    const engaged = foreignBattleOnCity(cityId, lordUid);
    const mine = [...state.marches.values()].filter((march) => lordAttackOnCity(march, lordUid, cityId));
    if (!mine.length) continue;
    if (engaged) {
      for (const march of mine) {
        const pulled = turnMarchIntoRelief(march, engaged, cityId, now);
        if (pulled.shouldClose && pulled.battle && pulled.battle !== engaged) closing.push(pulled.battle);
        changed += 1;
      }
      promoteForeignParty(engaged, now);
      api.sendTo(api.roundPlayerList(), {
        t: 'sys',
        text: `「${engaged.cityName || '城池'}」仍有其他势力交战，原攻方部队改为驰援守军`,
      });
    } else {
      for (const march of mine) {
        const pulled = pullMarchFromBattle(march, now, true);
        if (pulled.shouldClose && pulled.battle) closing.push(pulled.battle);
        if (state.marches.has(march.id)) beginReturn(march, pulled.left, now, 'allegiance');
        changed += 1;
      }
      const cityName = mine[0].targetCityName || '城池';
      api.sendTo(api.roundPlayerList(), {
        t: 'sys',
        text: `「${cityName}」的领主改为同阵营，原攻方部队立即返程`,
      });
    }
  }
  for (const battle of closing) closeBattleIfThin(battle, now);
  return changed;
}

/** 玩家叛出原势力后，还在赶往原势力交战城池的援军继续前进，抵达后加入攻方。 */
function turnDefectedReliefIntoAttack(uid) {
  if (!uid) return 0;
  let changed = 0;
  for (const march of [...state.marches.values()]) {
    if (!march || Number(march.uid) !== Number(uid)) continue;
    if (march.status !== 'marching' || march.battleId) continue;
    if (!isDefenderReliefMarch(march)) continue;
    const ownerUid = state.cityOwners.get(march.targetCityId);
    if (ownerUid && sameBattleFaction(uid, ownerUid)) continue;
    march.role = 'support';
    march.supportSide = 'attacker';
    march.reliefCounterattack = false;
    bumpMarchStruct(march);
    changed += 1;
  }
  if (!changed) return 0;
  const who = state.players.get(uid);
  api.sendTo(api.roundPlayerList(), {
    t: 'sys',
    text: `${who ? who.name : '该玩家'} 已脱离原势力，正在驰援的部队改为攻方，继续前往目标城池`,
  });
  broadcastMarchState();
  return changed;
}

/** 玩家成为领主的附庸或内阁后，处理还在追击、交战和攻城路上的部队。 */
function reconcileAllegianceMarches(lordUid, vassalUid, options = {}) {
  if (!lordUid || !vassalUid || Number(lordUid) === Number(vassalUid)) return { recalled: 0, shifted: 0 };
  const now = Date.now();
  const recalled = recallLordChases(lordUid, vassalUid, now);
  const shifted = options.attacks === false ? 0 : redirectLordAttacks(lordUid, vassalUid, now);
  if (recalled || shifted) {
    broadcastMarchState();
    if (typeof api.broadcastResources === 'function') api.broadcastResources();
  }
  return { recalled, shifted };
}

/** 把附庸勾选的守军和驻军交给宗主控制。守军会编成一支留在城边的征召驻军。 */
function claimTroopsForLord(vassalUid, lordUid, rawSources) {
  const vassal = state.players.get(vassalUid) || api.relationProfile(vassalUid);
  if (!vassal) return { error: '找不到该玩家' };
  const map = api.roomMap();
  if (!map) return { error: '当前地图不可用' };
  const sources = normalizeAttackSources(rawSources);
  if (!sources.length) return { error: '请勾选要征召的部队' };
  const owned = new Set(api.ownedCityIdsOf(vassalUid));
  const plans = [];
  const seenCity = new Set();
  const seenMarch = new Set();
  for (const src of sources) {
    if (src.type === 'garrison') {
      if (seenMarch.has(src.marchId)) return { error: '同一支部队只能选择一次' };
      seenMarch.add(src.marchId);
      const march = state.marches.get(src.marchId);
      if (!march || Number(march.uid) !== Number(vassalUid)) return { error: '这支部队已经变化' };
      if (march.battleId || march.status === 'fighting' || march.seizeHold) return { error: '交战中的部队不能征召' };
      if (conscriptedMarch(march)) return { error: '这支部队已经是征召部队' };
      plans.push({ type: 'garrison', march });
      continue;
    }
    if (!src.unitType) return { error: '请选择兵种' };
    const cityKind = `${src.cityId}:${src.unitType}`;
    if (seenCity.has(cityKind)) return { error: '同一座城池的同一兵种只能选择一次' };
    seenCity.add(cityKind);
    const origin = map.cities.find((item) => item && item.id === src.cityId);
    if (!origin) return { error: '选择的城池不存在' };
    if (!owned.has(src.cityId)) return { error: `「${origin.name}」不是你的城池` };
    if (cityBattleOf(src.cityId)) return { error: `「${origin.name}」正在交战，不能派出守军` };
    const stock = api.troopCountsOfCity(src.cityId)[src.unitType] || 0;
    const decoyCount = Math.max(0, Math.round(Number(src.decoyCount) || 0));
    if (src.troops > stock || (src.troops < 1 && decoyCount < 1 && src.decoys !== true)) {
      return { error: `「${origin.name}」出兵数量须大于 0 且不超过该城兵力 ${stock}` };
    }
    if (decoyCount > 0) {
      const decoyError = bindRequestedDecoys(vassalUid, {}, decoyCount, origin.id);
      if (decoyError) return { error: decoyError };
    }
    const core = cityCore(map, origin);
    const foot = core ? cityFootCell(map, core) : null;
    if (!foot) return { error: `「${origin.name}」没有可以驻扎的格子` };
    plans.push({ type: 'city', origin, foot, core: core || foot, troops: src.troops, decoyCount, unitType: src.unitType });
  }

  const now = Date.now();
  const names = [];
  for (const plan of plans) {
    if (plan.type === 'garrison') {
      plan.march.claimUid = lordUid;
      plan.march.forLord = true;
      bumpMarchStruct(plan.march);
      names.push(String(plan.march.name || '').trim() || '驻军');
      continue;
    }
    const id = `M-${String(state.nextMarchId++).padStart(3, '0')}`;
    const march = {
      id,
      uid: vassal.uid,
      playerId: vassal.id,
      playerName: vassal.name,
      color: vassal.color || '#3fe0c8',
      role: 'move',
      status: 'garrison',
      targetCityId: '',
      targetCityName: plan.origin.name || '驻守点',
      target: { x: plan.foot.x, y: plan.foot.y },
      home: plan.core,
      homeCityName: plan.origin.name || '',
      originCityId: plan.origin.id,
      from: { x: plan.foot.x, y: plan.foot.y },
      path: [{ x: plan.foot.x, y: plan.foot.y }],
      trail: [],
      speedMs: 0,
      stepMs: [],
      startAt: now,
      arriveAt: now,
      travelMs: 0,
      troops: plan.troops,
      initialTroops: plan.troops,
      unitType: unitTypeOf(plan.unitType) || 'infantry',
      battleId: '',
      claimUid: lordUid,
      forLord: true,
    };
    stampCityArmyName(march, plan.origin);
    garrisonMarchAtCell(march, plan.foot, plan.troops, now, plan.origin.name || '驻守点');
    if (plan.decoyCount > 0) {
      const decoyPlan = {};
      const decoyError = bindRequestedDecoys(vassal.uid, decoyPlan, plan.decoyCount, plan.origin.id) || takeHomeDecoys(decoyPlan, march);
      if (decoyError || (Number(march.troops) || 0) < 1) {
        state.marches.delete(id);
        return { error: decoyError || '没有可加入的疑军' };
      }
    }
    state.marches.set(id, march);
    if (plan.troops > 0) api.addCityTroopKind(plan.origin.id, plan.unitType || 'infantry', -plan.troops);
    names.push(march.name || plan.origin.name);
  }
  broadcastMarchState();
  api.broadcastResources();
  api.saveRoundSnapshotNow();
  return { names };
}

/* BEGIN API */
Object.assign(api, {
  marchOriginCityId,
  stampCityArmyName,
  claimTroopsForLord,
  turnDefectedReliefIntoAttack,
  reconcileAllegianceMarches,
  portionAmongMarches,
  attackerAliveSplit,
  defenderAliveSplit,
  marchesOfIds,
  aliveTroopsOfMarch,
  assignMarchPortions,
  syncBattleMarchTroops,
  defenderCityBattle,
  reinforceDefenderGarrison,
  creditReturningTroops,
  noteSeizeGarrisonReturn,
  seizeGarrisonRows,
  seizeGarrisonAvailable,
  applySeizeGarrisonSplits,
  planOfferSeize,
  playerMarchTroops,
  activeBattleMarchIds,
  pruneEmptyMarches,
  applyFoodLossToMarch,
  marchRow,
  battleRow,
  marchesPayload,
  marchStatePayload,
  sendMarches,
  broadcastMarchState,
  bumpMarchStruct,
  mixNum,
  mixText,
  battleStructToken,
  partyTroopList,
  sameTroopList,
  rememberMarchBroadcast,
  broadcastMarchProgress,
  stopMarchTimer,
  startMarchTimer,
  hexNeighbors,
  attackCitiesTouch,
  citiesAdjacent,
  restampLiveMarches,
  refreshMarchesThroughOwner,
  shortestPath,
  marchPace,
  cityIndexAt,
  cityOwnerOf,
  cityCore,
  tutorialDispatchAttack,
  pathOfMarch,
  marchHop,
  marchSpan,
  marchIndexAtProgress,
  marchStepWeights,
  normalizeMarchClock,
  marchCellAt,
  hexDistance,
  cityTroopsOfPlayer,
  conscriptableTroopsOf,
  raidLootPercent,
  raidMoneyPercent,
  raidFoodPercent,
  raidDemolishInnerBuildings,
  raidDemolishOuterBuildings,
  raidDemolishBuildings,
  raidHonorCost,
  lootCityStock,
  lootNeutralStock,
  addTroopsToPlayer,
  cityDefenderTroopsAt,
  beginReturn,
  holdAttackerForSeize,
  parkSeizeRemainderAtOrigin,
  releaseSeizeHold,
  seizeChoicePending,
  marchFromOwnCity,
  seizeMarchIds,
  carriedMarchSpeed,
  barracksEffectPercent,
  barracksMarchBonusPercent,
  marchTimeScale,
  marchTileMs,
  marchInsideMs,
  cellInTroopCity,
  marchTiming,
  stampMarchTiming,
  battleLossMsOf,
  battleLossIntervalMs,
  battleLossTiersOf,
  battleDamageLevelsOf,
  sendAmbushBattleNotice,
  battleCountsAt,
  readBattleExtraDefense,
  writeBattleExtraDefense,
  sameCell,
  appendMarchTrail,
  traveledSegment,
  resumeMarchTowardCity,
  finishBattle,
  inboundCityRelief,
  eliminateCommittedAttackers,
  arriveAfterBattleDecided,
  settleInboundRelief,
  parkReturningAttackerAsGarrison,
  engageReliefCounterattack,
  spawnSupportForBattle,
  addSupportToBattle,
  addAttackerSupportToBattle,
  joinBattleWithAttackerSupport,
  joinBattleWithSupport,
  battleSideCount,
  freezeBattleCounts,
  sameBattleFaction,
  battleFactionOf,
  rememberPartyTroops,
  deleteMarchIds,
  sideMarchIds,
  continueMultiBattle,
  promotePartyToAttacker,
  dropOtherParties,
  concludeMultiBattle,
  addPartyToBattle,
  joinOpenBattle,
  joinPassingBattles,
  startBattle,
  retargetChase,
  tickChases,
  tickNonCoreEncounters,
  tickFortressEntries,
  engageFortressAt,
  tickMarchEngine,
  startEstatePlunder,
  chaseOrder,
  startFieldBattle,
  garrisonAttackCandidates,
  createGarrisonAttackOrder,
  dispatchAttackFromGarrison,
  normalizeAttackSources,
  bindRequestedDecoys,
  createCityAttackMarch,
  redirectCaptureReturns,
  dispatchAttackFromSources,
  releaseConscriptIfDefenseShort,
  launchConscriptOnlyAttack,
  dispatchPledgedVassalOrders,
  liftConscriptCityStock,
  releaseConscriptHold,
  cityBattleOf,
  attackOrder,
  marchToTileFromSources,
  marchToTileOrder,
  isCityCoreCell,
  garrisonMarchAtCell,
  findEnemyMarchOnCell,
  startNonCoreEncounter,
  arriveMarchAtTile,
  stationMarch,
  changeMarchTarget,
  changeMarchCellTarget,
  reinforceMarch,
  recallFightingMarch,
  recallMarch,
  onAttack,
  onMarchTo,
  onRecallMarch,
  onStationMarch,
  onRetargetMarch,
  onRetargetCell,
  onReinforceMarch,
  onChase,
  handleHttp,
});
/* END API */

function onAttack(p, msg) {
      return attackOrder(p, msg);
}

function onMarchTo(p, msg) {
      return marchToTileOrder(p, msg);
}

function onEstatePlunder(p, msg) {
  if (state.phase !== 'playing' || !state.roundPlayers.has(p.uid)) {
    return send(p.ws, { t: 'toast', text: '当前不在对局中' });
  }
  const x = Math.round(Number(msg.x));
  const y = Math.round(Number(msg.y));
  const row = typeof api.estateAt === 'function' ? api.estateAt(x, y) : null;
  if (!row) return send(p.ws, { t: 'toast', text: '这里没有农庄或市场' });
  const label = row.kind === 'market' ? '市场' : '农庄';
  if (row.defenseLeft <= 0) return send(p.ws, { t: 'toast', text: `这座${label}已经损毁` });
  if (typeof api.estateFriendly === 'function' && api.estateFriendly({ uid: p.uid }, row.ownerUid)) {
    return send(p.ws, { t: 'toast', text: `不能劫掠己方${label}` });
  }
  const map = api.roomMap();
  if (!map) return send(p.ws, { t: 'toast', text: '当前地图不可用' });
  const sources = normalizeAttackSources(msg.sources);
  const here = [];
  const rest = [];
  for (const src of sources) {
    if (src.type !== 'garrison') {
      rest.push(src);
      continue;
    }
    const march = state.marches.get(src.marchId);
    const at = march && (march.target || march.from);
    if (march && at && at.x === x && at.y === y) here.push(march);
    else rest.push(src);
  }
  if (!here.length && !rest.length) return send(p.ws, { t: 'toast', text: '请先选择出兵来源' });
  const now = Date.now();
  for (const march of here) {
    march.plunderKey = `${x},${y}`;
    startEstatePlunder(march, { x, y }, now);
  }
  if (rest.length) {
    const targetIndex = cityIndexAt(map, x, y);
    const city = targetIndex >= 0 ? map.cities[targetIndex] : null;
    return marchToTileFromSources(p, map, city, { x, y }, rest, { plunder: true, label });
  }
  send(p.ws, { t: 'toast', text: `已对${label}发起劫掠` });
  broadcastMarchState();
  if (typeof api.broadcastResources === 'function') api.broadcastResources();
}

function onRecallMarch(p, msg) {
      return api.recallMarch(p, String(msg.id || ''));
}

function onReturnConscript(p, msg) {
      return api.recallMarch(p, String(msg.id || ''), { asLord: true });
}

function onStationMarch(p, msg) {
      return stationMarch(p, String(msg.id || ''));
}

function onRetargetMarch(p, msg) {
      return changeMarchTarget(p, msg);
}

function onRetargetCell(p, msg) {
      return changeMarchCellTarget(p, msg);
}

function onReinforceMarch(p, msg) {
      return reinforceMarch(p, msg);
}

function onChase(p, msg) {
      return chaseOrder(p, msg);
}

export const wsHandlers = {
  'attack': onAttack,
  'march-to': onMarchTo,
  'estate-plunder': onEstatePlunder,
  'recall-march': onRecallMarch,
  'return-conscript': onReturnConscript,
  'station-march': onStationMarch,
  'retarget-march': onRetargetMarch,
  'retarget-cell': onRetargetCell,
  'reinforce-march': onReinforceMarch,
  'chase': onChase,
  'battle-detail': onBattleDetail,
  'battle-dismiss': onBattleDismiss,
};
export const httpClaims = [];
export function handleHttp(_req, _res, _url) {
  return false;
}
