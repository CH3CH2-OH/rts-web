/**
 * 「我的城池」在势力面板的「自己 · 城池」。
 * 操作区的「城池」打开管理、运输、建筑、计谋。
 *
 * 页内结构：
 * - 先显示「我的城池」卡片，一行两张，列表高度固定三行，超出翻页
 * - 点卡片切换当前城。标签是管理、运输、建筑、计谋。管理里有招兵、迁都、弃城、官员
 * - 子视图渲染由 buildPanel / schemePanel 通过 registerCityView 注册，避免模块循环依赖
 */

import { net } from '../net.js';
import { RESOURCE_LABELS, paintResourceValues, resourceIconHtml } from '../resourceKinds.js';
import { cityTroopLines, marchKindLabel } from '../unitKinds.js';
import { manageModalNote, mountMapModal, setManageModalNote } from './modals.js';
import { buildingCityBonusText, closeBuildModal, currentBuildSubTab, onBuildSubTabChange } from './buildPanel.js';
import { setAttackMode } from './march.js';
import {
  hasEnteredGame,
  lobby,
  marchView,
  fortressPick,
  onExitGame,
  me,
  myBuildingCount,
  myBuildings,
  myCities,
  myPremium,
  myRecruitBoost,
  myResources,
  refs,
  relations,
  roundClock,
  roundRoster,
  occupationShieldOf,
  getGameMap,
  tileCodeAt,
  tileIndexOfCode,
  shop,
} from './state.js';
import { notifyPanelOpen, onPanelOpen } from './panelBus.js';
import { acceptHoverTip } from '../longPressTip.js';
import { toLayoutLength, toLayoutX, toLayoutY } from '../stageScale.js';
import { cancelSlit, isSlitOpen, syncSlit } from './panelMotion.js';
import { applyAvatar } from './avatar.js';
import { showGameToast } from './modals.js';
import { heldCaptives, officeCandidates, onNpcState } from './minePanel.js';
import { highlightFortress, markSceneDirty, onCityInfoPaint, outdoorPlotsLeft, pulseCity, revealCityInfoTag, setGiftCityFlash } from './view.js';

let selectedCityId = '';
let cityDetailOpen = false;
let cityDetailShown = false;
/** 城池卡片一行两张，列表固定三行 */
const CITY_COLUMNS = 2;
const CITY_ROWS = 3;
let cityPageSize = CITY_COLUMNS * CITY_ROWS;
let cityResizeBound = false;
let cityPage = 0;
/** 上次渲染时选中的城池：只有换了城才自动翻到它所在的一页，手动翻页不会被拽回去 */
let cityPageAnchorId = '';
let transportSourceId = '';
let recruitBusy = false;
let recruitNotice = '';
/** 招兵冷却：cityId -> 冷却结束的游戏内天数（服务端在结果 / 拒绝里下发，跨日自动递减） */
const recruitCooldownUntilByCity = new Map();
/** 上一次渲染时招兵剩余天数：归零那一下还要再渲染一次 */
let recruitCooldownShownLeft = 0;
let recruitTicker = 0;

/** 城池面板内的子视图：管理 / 运输 / 建筑 / 计谋。官员在计谋页里 */
const CITY_VIEWS = ['detail', 'transport', 'build', 'scheme'];
let activeView = 'detail';

/** 子视图渲染函数注册表：避免城池面板与建造 / 计谋模块互相 import 形成环 */
const cityViewRenderers = new Map();

export function registerCityView(view, render) {
  if (!CITY_VIEWS.includes(view) || typeof render !== 'function') return;
  cityViewRenderers.set(view, render);
}

/** 当前选中的己方城池。选中附庸城时返回空，避免建造 / 计谋打到别人的城上 */
export function selectedCity() {
  const cities = cityList();
  const found = cities.find((city) => city.id === selectedCityId);
  if (found) return found;
  if (selectedCityId && vassalCities().some((city) => city.id === selectedCityId)) return null;
  return cities[0] || null;
}

/** 自己页的城池标签正在显示。 */
function cityRosterOpen() {
  const pane = document.getElementById('mineCitySection');
  const mine = document.getElementById('minePanel');
  return !!(
    pane && !pane.hidden
    && mine && !mine.classList.contains('hidden')
    && refs.vassalPanel && !refs.vassalPanel.classList.contains('hidden')
  );
}

/** 城池操作面板正在显示。里面是管理、运输、建筑、计谋。 */
export function cityOpsOpen() {
  return !!(refs.playerPanel && !refs.playerPanel.classList.contains('hidden'));
}

/** 城池名单或城池操作有一边开着，就需要刷新城池数据。 */
export function cityPanelOpen() {
  return cityRosterOpen() || cityOpsOpen();
}

function syncCityOpButton(open) {
  const on = open === undefined ? cityOpsOpen() : !!open;
  const meBtns = refs.gameOps ? refs.gameOps.querySelectorAll('[data-action="me"]') : [];
  for (const meBtn of meBtns) meBtn.classList.toggle('active', on);
}

function releaseCityPanel() {
  stopTransportDestPick();
  stopFortressPick();
  closeManageModals();
  closeBuildModal();
  manageModalCityId = '';
  cityDetailShown = false;
  clearCityViewAnim();
  if (refs.ppCityListView) refs.ppCityListView.classList.remove('hidden');
  if (refs.ppCityDetailView) refs.ppCityDetailView.classList.remove('hidden');
  syncCityOpButton();
}

/** 切到某个子视图；城池标签没打开就先打开 */
export function showCityView(view) {
  if (!CITY_VIEWS.includes(view)) return;
  if (view !== 'detail') closeManageModals();
  activeView = view;
  cityDetailOpen = true;
  if (!cityOpsOpen()) setPanelOpen(true);
  else renderPlayerPanel();
}

/** 地图上自己的城池信息标签：打开这座城在城池面板里的对应标签。再点同一个则收起。 */
export function openOwnCityView(cityId, view) {
  const id = String(cityId || '');
  const found = cityList().find((city) => city && String(city.id) === id);
  if (!found) return;
  const nextView = CITY_VIEWS.includes(view) ? view : 'detail';
  if (isSlitOpen(refs.playerPanel) && String(selectedCityId) === String(found.id) && activeView === nextView) {
    setPanelOpen(false);
    return;
  }
  selectedCityId = found.id;
  showCityView(nextView);
}

function emitCityOpsState() {
  const open = isSlitOpen(refs.playerPanel);
  window.dispatchEvent(new CustomEvent('rts:city-ops-state', {
    detail: { open, view: activeView, cityId: open ? selectedCityId : '' },
  }));
}

/** 城池列表固定三行，一行两张 */
function fitCityPageSize() {
  return CITY_COLUMNS * CITY_ROWS;
}

export function selectedCityForBuild() {
  if (selectedCityId && vassalCities().some((city) => city.id === selectedCityId)) return '';
  return selectedCityId || (myCities.list[0] && myCities.list[0].id) || '';
}

const CHINESE_DIGITS = ['零', '一', '二', '三', '四', '五', '六', '七', '八', '九'];

/** 1 起的中文序号：一、二、十、十一 */
export function chineseOrdinal(value) {
  const n = Math.max(1, Math.round(Number(value) || 1));
  if (n <= 10) return ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'][n];
  if (n < 20) return `十${n === 10 ? '' : CHINESE_DIGITS[n - 10]}`;
  const tens = Math.floor(n / 10);
  const ones = n % 10;
  return `${CHINESE_DIGITS[tens]}十${ones ? CHINESE_DIGITS[ones] : ''}`;
}

/** 这座城里同名建筑按建造顺序编号：田地一、田地二 */
export function buildingInstanceName(cityId, entry) {
  const base = (entry && entry.name) || '建筑';
  const wanted = String(cityId || (entry && entry.cityId) || '');
  const completed = (Array.isArray(myBuildings.completed) ? myBuildings.completed : []).filter(
    (item) => item && buildingCityId(item) === wanted,
  );
  const pending = (Array.isArray(myBuildings.pending) ? myBuildings.pending : []).filter(
    (item) => item && String(item.cityId || '') === wanted,
  );
  let count = 0;
  for (const item of [...completed, ...pending]) {
    if (((item && item.name) || '建筑') !== base) continue;
    count += 1;
    if (item === entry) return `${base}${chineseOrdinal(count)}`;
  }
  return `${base}${chineseOrdinal(Math.max(1, count))}`;
}

/** 建筑归属城：旧数据没有 cityId 时按主城处理，与服务端口径一致 */
function buildingCityId(entry) {
  if (entry && typeof entry === 'object' && entry.cityId) return String(entry.cityId);
  return String((myCities.list[0] && myCities.list[0].id) || '');
}

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/** 城池详情展示的每日钱粮：有主的城才含每日最低，建筑产出加在上面。 */
export function shownCityOutput(city) {
  const daily = (city && city.daily) || {};
  const money = numberOrZero(daily.money);
  const food = numberOrZero(daily.food);
  // 服务端新数据已经含底数。旧数据只有建筑产出，田地只产粮时钱会变成 0。
  if (daily.systemFloor === true) {
    return { money, food, foodUpkeep: numberOrZero(daily.foodUpkeep) };
  }
  const floor = (lobby.config && lobby.config.minDailyOutput) || {};
  return {
    money: money + numberOrZero(floor.money),
    food: food + numberOrZero(floor.food),
    foodUpkeep: numberOrZero(daily.foodUpkeep),
  };
}

function selfRosterPlayer() {
  return (roundRoster.players || []).find((player) => player && (
    (me.id != null && player.id != null && String(player.id) === String(me.id))
    || (me.name && player.name && String(player.name) === String(me.name))
  )) || null;
}

function cityList() {
  const mine = Array.isArray(myCities.list) ? myCities.list.filter((city) => city && city.isVassal !== true) : [];
  const self = selfRosterPlayer();
  const rosterCities = self && Array.isArray(self.cities) && self.cities.length
    ? self.cities
    : self && self.city
      ? [self.city]
      : [];
  if (!rosterCities.length) return mine;
  if (!mine.length) return rosterCities;
  const seen = new Set(mine.map((city) => String(city.id)));
  return mine.concat(rosterCities.filter((city) => city && city.id != null && !seen.has(String(city.id))));
}

/** 名下直接附庸当前拥有的城池；已划到自己名下的不重复列出 */
function vassalCities() {
  const seen = new Set(cityList().map((city) => city && city.id).filter(Boolean));
  const rows = [];
  for (const rel of relations.list || []) {
    if (!rel || rel.lordId !== me.id || !rel.vassalId) continue;
    const player = roundRoster.players.find((item) => item && item.id === rel.vassalId);
    const owned = player && Array.isArray(player.cities) && player.cities.length
      ? player.cities
      : player && player.city
        ? [player.city]
        : [];
    const ownerName = (player && player.name) || rel.vassalName || rel.vassalId;
    for (const city of owned) {
      if (!city || !city.id || seen.has(city.id)) continue;
      seen.add(city.id);
      rows.push({
        ...city,
        isVassal: true,
        ownerIsMain: city.isMain === true,
        isMain: false,
        ownerId: rel.vassalId,
        ownerName,
      });
    }
  }
  return rows;
}

function clearCityViewAnim() {
  cancelSlit(refs.ppCityDetailView);
  const detail = refs.ppCityDetailView;
  if (detail) {
    detail.classList.remove('is-city-enter', 'is-city-leave');
    detail.style.position = '';
    detail.style.left = '';
    detail.style.right = '';
    detail.style.top = '';
    detail.style.zIndex = '';
  }
}

/** 城池子页只留卡片列表。详情节已去掉，这里只保证列表可见。 */
function syncCityViews() {
  const list = refs.ppCityListView;
  const detail = refs.ppCityDetailView;
  if (!list || !detail) return;
  cityDetailShown = true;
  clearCityViewAnim();
  list.classList.remove('hidden');
  detail.classList.remove('hidden');
}

/** 没选城，或选中的城已经不在列表里时，回到主城。 */
function defaultCityId(cities) {
  const main = cities.find((city) => city && city.isMain === true && city.isVassal !== true);
  const fallback = main || cities.find((city) => city && city.isVassal !== true) || cities[0];
  return fallback && fallback.id ? fallback.id : '';
}
function panelCities() {
  return cityList();
}

/** 收益系数还大于 0 的城。衰减到 0 的城不再计入标题后的数量。 */
function cityHasIncome(city) {
  if (!city) return false;
  const factor = Number(city.incomeMultiplier);
  if (Number.isFinite(factor)) return factor > 0;
  const decay = city.daily && city.daily.detail ? Number(city.daily.detail.decayPercent) : NaN;
  if (Number.isFinite(decay)) return decay < 100;
  const daily = shownCityOutput(city);
  return daily.money > 0 || daily.food > 0;
}

function openCityDetail(city) {
  if (!city || !city.id) return;
  selectedCityId = city.id;
  cityDetailOpen = true;
  pulseCity(city);
  renderPlayerPanel();
}

/** 地图点中城池核心后，已打开的城池面板改到这座城。管理、运输、建筑、计谋都跟着走。 */
function focusCityPanelFromMap(cityId) {
  const found = panelCities().find((city) => city && String(city.id) === String(cityId));
  if (!found || String(selectedCityId) === String(found.id)) return;
  selectedCityId = found.id;
  cityDetailOpen = true;
  if (cityPanelOpen()) {
    pulseCity(found);
    renderPlayerPanel();
  }
}

/** 附庸城上的建筑只读展示，数据来自资源快照里该玩家的建筑清单 */
function vassalBuildingEntries(city) {
  const player = roundRoster.players.find((item) => item && item.id === city.ownerId);
  const pack = player && player.buildings ? player.buildings : {};
  const completed = Array.isArray(pack.completed) ? pack.completed : [];
  const pending = Array.isArray(pack.pending) ? pack.pending : [];
  return [
    ...completed
      .filter((item) => item && String(item.cityId || '') === city.id)
      .map((item) => ({
        id: item.id || '',
        name: item.name || '建筑',
        cityId: city.id,
        detail: '已建成',
        built: true,
        readOnly: true,
      })),
    ...pending
      .filter((item) => item && String(item.cityId || '') === city.id)
      .map((item) => ({
        id: item.id || '',
        name: item.name || '建造中',
        cityId: city.id,
        detail: '建造中',
        built: false,
        readOnly: true,
      })),
  ];
}

/** 面板展示用的玩家侧数据 */
const profile = {
  buildingCount: 0,
  buildings: [],
};

/** 基础数字：选中城池时用该城数据；没有城池或未选中时回退到全局 */
function syncBaseProfile(selected, cities = []) {
  const allCompleted = Array.isArray(myBuildings.completed) ? myBuildings.completed : [];
  const allPending = Array.isArray(myBuildings.pending) ? myBuildings.pending : [];
  const completed = selected
    ? allCompleted.filter((item) => item && buildingCityId(item) === selected.id)
    : allCompleted;
  const pending = selected
    ? allPending.filter((item) => item && String(item.cityId || '') === selected.id)
    : allPending;

  profile.buildingCount = selected
    ? completed.length + pending.length
    : hasEnteredGame()
      ? numberOrZero(myBuildingCount.value)
      : 0;
  const scopeCity = selected ? selected.id : '';
  profile.buildings = [
    ...completed.map((item) => ({
      id: item.id || '',
      name: buildingInstanceName(scopeCity || buildingCityId(item), item),
      cityId: item.cityId || '',
      detail: '已建成',
      built: true,
    })),
    ...pending.map((item) => ({
      id: item.id || '',
      key: item.key || '',
      name: buildingInstanceName(scopeCity || item.cityId || '', item),
      cityId: item.cityId || '',
      detail: '建造中',
      built: false,
    })),
  ];
}

function signedPercent(value) {
  const n = Math.round(Number(value) || 0);
  return `${n > 0 ? '+' : ''}${n}%`;
}

function factorText(value) {
  const n = Number(value);
  if (!Number.isFinite(n)) return '×1';
  return `×${n.toFixed(2).replace(/\.?0+$/, '')}`;
}

function percentFactorText(percent) {
  const n = 1 + (Number(percent) || 0) / 100;
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function decayFactorText(decayPercent) {
  const n = Math.max(0, 1 - (Number(decayPercent) || 0) / 100);
  return n.toFixed(2).replace(/\.?0+$/, '');
}

function npcRoundText(factor) {
  const n = Number(factor);
  if (!Number.isFinite(n) || n === 1) return '';
  return n > 1 ? `，再按 NPC ${factorText(n)} 向上取整` : `，再按 NPC ${factorText(n)} 向下取整`;
}

function ownCityDailyTotals() {
  const cities = Array.isArray(myCities.list) ? myCities.list : [];
  let money = 0;
  let food = 0;
  for (const city of cities) {
    const daily = city && city.daily;
    money += numberOrZero(daily && daily.money);
    food += numberOrZero(daily && daily.food);
  }
  return { money, food };
}

function taxRateOf(row, key) {
  if (!row) return 0;
  if (row.cabinet !== true && row.levyBlink === true && row.levyRate != null) return numberOrZero(row.levyRate);
  if (key === 'money') return numberOrZero(row.taxMoneyRate !== undefined ? row.taxMoneyRate : row.taxRate);
  return numberOrZero(row.taxFoodRate !== undefined ? row.taxFoodRate : row.taxRate);
}

function extortTipLines() {
  const rows = Array.isArray(relations.list) ? relations.list : [];
  const lines = [];
  const seen = new Set();
  const take = (row) => {
    const text = row && row.levyText ? String(row.levyText) : '';
    if (!text || seen.has(text)) return;
    seen.add(text);
    lines.push(text);
  };
  take(rows.find((row) => row && String(row.vassalId) === String(me.id)));
  for (const row of rows) {
    if (row && String(row.lordId) === String(me.id)) take(row);
  }
  return lines;
}

function appendExtortTip(tip) {
  const lines = extortTipLines();
  if (!lines.length) return;
  const name = document.createElement('b');
  name.textContent = '横征暴敛';
  tip.append(name);
  for (const text of lines) {
    const line = document.createElement('span');
    line.textContent = text;
    tip.append(line);
  }
}

/** 税收按自己全部城池的每日产出合计计算，再从库存里扣，不按当前这一座城单独乘。 */
function appendTaxFormula(write) {
  const rows = Array.isArray(relations.list) ? relations.list : [];
  const mine = rows.find((row) => row && String(row.vassalId) === String(me.id));
  const vassals = rows.filter((row) => row && String(row.lordId) === String(me.id));
  if (!mine && !vassals.length) return;
  const own = ownCityDailyTotals();
  const baseMoney = mine ? numberOrZero(mine.dailyMoney) : own.money;
  const baseFood = mine ? numberOrZero(mine.dailyFood) : own.food;
  let payMoney = 0;
  let payFood = 0;
  if (mine) {
    payMoney = mine.cabinet ? 0 : numberOrZero(mine.taxMoney);
    payFood = mine.cabinet ? 0 : numberOrZero(mine.taxFood);
    if (mine.cabinet) {
      write('上缴钱 = 0（内阁成员不上缴）');
      write('上缴粮 = 0（内阁成员不上缴）');
    } else {
      write(`上缴钱 = 向下取整(自己全部城池每日钱 ${baseMoney} × ${taxRateOf(mine, 'money')}%) = ${payMoney}`);
      write(`上缴粮 = 向下取整(自己全部城池每日粮 ${baseFood} × ${taxRateOf(mine, 'food')}%) = ${payFood}`);
    }
  }
  let incomeMoney = 0;
  let incomeFood = 0;
  if (vassals.length) {
    const moneyParts = [];
    const foodParts = [];
    for (const row of vassals) {
      const taxMoney = numberOrZero(row.taxMoney);
      const taxFood = numberOrZero(row.taxFood);
      incomeMoney += taxMoney;
      incomeFood += taxFood;
      const name = row.vassalName || '附庸';
      moneyParts.push(`向下取整(${name}每日钱 ${numberOrZero(row.dailyMoney)} × ${taxRateOf(row, 'money')}%)`);
      foodParts.push(`向下取整(${name}每日粮 ${numberOrZero(row.dailyFood)} × ${taxRateOf(row, 'food')}%)`);
    }
    write(`税收钱 = ${moneyParts.join(' + ')} = ${incomeMoney}`);
    write(`税收粮 = ${foodParts.join(' + ')} = ${incomeFood}`);
  }
  const finalMoney = baseMoney - payMoney + incomeMoney;
  const finalFood = baseFood - payFood + incomeFood;
  const moneyTail = `${payMoney ? ` - 上缴 ${payMoney}` : ''}${incomeMoney ? ` + 税收 ${incomeMoney}` : ''}`;
  const foodTail = `${payFood ? ` - 上缴 ${payFood}` : ''}${incomeFood ? ` + 税收 ${incomeFood}` : ''}`;
  write(`最终钱 = 自己全部城池每日钱 ${baseMoney}${moneyTail} = ${finalMoney}`);
  write(`最终粮 = 自己全部城池每日粮 ${baseFood}${foodTail} = ${finalFood}`);
}

function rosterPlayer(id) {
  return (roundRoster.players || []).find((item) => item && String(item.id) === String(id)) || null;
}

function cityOwnerId(selected) {
  if (selected && selected.isVassal === true && selected.ownerId) return selected.ownerId;
  return me.id;
}

function skillByName(player, name) {
  const skills = player && player.lord && Array.isArray(player.lord.skills) ? player.lord.skills : [];
  return skills.find((row) => row && row.name === name) || null;
}

function effectPercent(effect, kind) {
  const text = String(effect || '');
  const pattern = kind === 'money'
    ? /钱总产量\s*\+\s*(\d+(?:\.\d+)?)\s*%/
    : /粮(?:食)?总产量\s*\+\s*(\d+(?:\.\d+)?)\s*%/;
  const match = text.match(pattern);
  return match ? Number(match[1]) : 0;
}

/** 打开城池详情时按当前主公和内阁关系补上。领主自己，以及他的内阁，吃到领主的宽农安民。 */
function runtimeYieldSkill(ownerId) {
  const owner = rosterPlayer(ownerId);
  const own = skillByName(owner, '宽农安民');
  if (own && owner.lord) {
    return {
      skill: own.name,
      effect: own.effect,
      lordName: owner.lord.name || '',
      ownerId: owner.id,
      ownerName: owner.name || '',
    };
  }
  const rel = (relations.list || []).find((row) => row && String(row.vassalId) === String(ownerId));
  if (!rel || rel.cabinet !== true) return null;
  const lord = rosterPlayer(rel.lordId);
  const skill = skillByName(lord, '宽农安民');
  if (!skill || !lord.lord) return null;
  return {
    skill: skill.name,
    effect: skill.effect,
    lordName: lord.lord.name || '',
    ownerId: lord.id,
    ownerName: lord.name || rel.lordName || '',
  };
}

function yieldSkillRow(selected, kind) {
  const row = runtimeYieldSkill(cityOwnerId(selected));
  if (!row) return null;
  const percent = effectPercent(row.effect, kind);
  if (!percent) return null;
  return { ...row, percent };
}

function lordSkillTitle(row) {
  return [row && row.lordName, row && row.skill].filter(Boolean).join('·') || '主公技能';
}

/** 官员系数和主公技能都按「离 1 至少差 1」取整，和结算同一口径。 */
function scaleCountLikeServer(amount, factor) {
  const base = Math.max(0, Math.floor(Number(amount) || 0));
  const scale = Number(factor);
  if (!Number.isFinite(scale) || scale === 1 || base <= 0) return base;
  if (scale <= 0) return 0;
  const raw = base * scale;
  const next = scale > 1 ? Math.ceil(raw - 1e-9) : Math.floor(raw + 1e-9);
  if (next !== base) return Math.max(0, next);
  return scale > 1 ? base + 1 : Math.max(0, base - 1);
}

function amountBeforeYieldSkill(detail, kind) {
  const after = numberOrZero(detail && detail.afterDecay && detail.afterDecay[kind]);
  const factor = kind === 'money' ? detail && detail.npcMoneyFactor : detail && detail.npcFoodFactor;
  return scaleCountLikeServer(after, factor);
}

function lordYieldApplied(detail, kind) {
  const row = detail && detail.lordYield;
  if (!row) return null;
  const scale = Number(kind === 'money' ? row.moneyScale : row.foodScale);
  if (!Number.isFinite(scale) || scale === 1) return null;
  return {
    scale,
    before: numberOrZero(row.before && row.before[kind]),
    reform: row.reform === 'food' || row.reform === 'money' ? row.reform : '',
  };
}

function lordSkillClause(detail, selected, kind) {
  const applied = lordYieldApplied(detail, kind);
  if (applied) {
    const names = [];
    if (applied.reform) names.push('变法');
    const kuannong = yieldSkillRow(selected, kind);
    if (kuannong) names.push(kuannong.skill);
    const title = names.join('·') || '主公技能';
    return `，再向下取整(${applied.before} × ${title} ${factorText(applied.scale)})`;
  }
  const row = yieldSkillRow(selected, kind);
  if (!row || !detail) return '';
  const before = amountBeforeYieldSkill(detail, kind);
  return `，再向下取整(${before} × ${lordSkillTitle(row)} ${factorText(1 + row.percent / 100)})`;
}

function reformModeOf(selected, detail) {
  if (detail && detail.lordYield) {
    const mode = detail.lordYield.reform;
    return mode === 'food' || mode === 'money' ? mode : '';
  }
  if (!selected || selected.isMain !== true) return '';
  const skill = skillByName(rosterPlayer(cityOwnerId(selected)), '变法');
  const status = String(skill && skill.status || '');
  if (status.includes('降低20%钱收入以提升30%粮收入')) return 'food';
  if (status.includes('降低20%粮收入以提升30%钱收入')) return 'money';
  return '';
}

function reformTipText(selected, detail) {
  const mode = reformModeOf(selected, detail);
  if (mode === 'food') return '降低20%钱收入以提升30%粮收入。只作用在主城：钱 ×0.8，粮 ×1.3，打在官员加成之后并向下取整。释放后一直生效';
  if (mode === 'money') return '降低20%粮收入以提升30%钱收入。只作用在主城：粮 ×0.8，钱 ×1.3，打在官员加成之后并向下取整。释放后一直生效';
  return '';
}

function lordSkillTipText(selected) {
  const food = yieldSkillRow(selected, 'food');
  const money = yieldSkillRow(selected, 'money');
  const row = food || money;
  if (!row) return '';
  const bits = [];
  if (money) bits.push(`钱 ${signedPercent(money.percent)}`);
  if (food) bits.push(`粮 ${signedPercent(food.percent)}`);
  const from = row.ownerId && String(row.ownerId) !== String(me.id) && row.ownerName
    ? `（${row.ownerName}）`
    : '';
  return `${lordSkillTitle(row)}${from}：${bits.join(' · ')}。打在官员加成之后的钱粮上，再向下取整`;
}

function estatePiece(detail, kind) {
  const estates = detail && detail.estates;
  const row = estates && estates[kind === 'money' ? 'market' : 'farm'];
  return {
    percent: Math.max(0, Math.round(Number(row && row.percent) || 0)),
    count: Math.max(0, Math.round(Number(row && row.count) || 0)),
  };
}

function estateClause(detail, kind) {
  const estates = detail && detail.estates;
  if (!estates) return '';
  const piece = estatePiece(detail, kind);
  if (piece.percent <= 0 || piece.count <= 0) return '';
  const before = estates.before ? numberOrZero(estates.before[kind]) : null;
  const label = kind === 'money' ? '市场' : '农庄';
  const product = `${piece.percent}% × ${piece.count}`;
  if (before === null) return `，再按${label} ${product} 向上取整`;
  return `，再向上取整(${before} × ${label} (1 + ${product}))`;
}

function estateRowText(detail, kind) {
  const piece = estatePiece(detail, kind);
  const name = kind === 'money' ? '市场' : '农庄';
  const resource = kind === 'money' ? '钱' : '粮';
  if (piece.percent <= 0 || piece.count <= 0) return `没有完好的${name}`;
  return `${resource} ${signedPercent(piece.percent)} × ${piece.count}。只算这座城完好的${name}，打在主公技能之后的${resource}上，再向上取整`;
}

/** 这座城产出：主公属性只乘主城建筑，每日最低加在后面，副城系数打在合计上，NPC 取整后才乘主公技能。税收在全部城池合计之后再算。 */
function appendCityFormula(tip, daily, detail, selected) {
  const name = document.createElement('b');
  name.textContent = '计算公式';
  tip.append(name);
  const write = (text) => {
    const line = document.createElement('span');
    line.textContent = text;
    tip.append(line);
  };
  if (!detail) {
    write('钱 = 向下取整((建筑钱 × 主公加成 + 每日最低) × 副城系数)，再按 NPC 系数取整，主公技能之后再按完好市场的单座加成 × 数量向上取整');
    write('粮与钱相同，农庄按单座加成 × 数量打在粮上。兵和计谋 = 向下取整(建筑产出 × 副城系数)');
    write('上缴 = 向下取整(自己全部城池每日产出 × 税率)。税收收入按每个附庸同样计算后相加');
    return;
  }
  const floor = detail.floor || {};
  const building = detail.building || {};
  const traits = detail.traits || {};
  const decay = decayFactorText(detail.decayPercent);
  const moneyTrait = percentFactorText(traits.active === false ? 0 : traits.moneyPercent);
  const foodTrait = percentFactorText(traits.active === false ? 0 : traits.foodPercent);
  write(`本城钱 = 向下取整((建筑 ${numberOrZero(building.money)} × ${moneyTrait} + 最低 ${numberOrZero(floor.money)}) × ${decay})${npcRoundText(detail.npcMoneyFactor)}${lordSkillClause(detail, selected, 'money')}${estateClause(detail, 'money')} = ${numberOrZero(daily.money)}`);
  write(`本城粮 = 向下取整((建筑 ${numberOrZero(building.food)} × ${foodTrait} + 最低 ${numberOrZero(floor.food)}) × ${decay})${npcRoundText(detail.npcFoodFactor)}${lordSkillClause(detail, selected, 'food')}${estateClause(detail, 'food')} = ${numberOrZero(daily.food)}`);
  write(`兵 = 向下取整(建筑 ${numberOrZero(building.troops)} × ${decay}) = ${numberOrZero(daily.troops)}`);
  write(`计谋 = 向下取整(建筑 ${numberOrZero(building.stratagem)} × ${decay}) = ${numberOrZero(daily.stratagem)}`);
  appendTaxFormula(write);
}

/** 附庸上缴用红色，领主收到的税收用绿色。两边都有时两条都列出。 */
function appendTaxTip(tip) {
  const rows = Array.isArray(relations.list) ? relations.list : [];
  const mine = rows.find((row) => row && String(row.vassalId) === String(me.id));
  const vassals = rows.filter((row) => row && String(row.lordId) === String(me.id));
  const addColored = (title, text, kind) => {
    const name = document.createElement('b');
    name.className = kind;
    name.textContent = title;
    const line = document.createElement('span');
    line.className = kind;
    line.textContent = text;
    tip.append(name, line);
  };
  if (mine) {
    const rateMoney = taxRateOf(mine, 'money');
    const rateFood = taxRateOf(mine, 'food');
    addColored(
      '税收支持',
      mine.cabinet
        ? `上缴 ${mine.lordName || '领主'}：内阁成员，税收为 0`
        : `上缴 ${mine.lordName || '领主'}：钱 ${numberOrZero(mine.taxMoney)} · 粮 ${numberOrZero(mine.taxFood)}（钱 ${rateMoney}% / 粮 ${rateFood}%）`,
      'is-tax-pay',
    );
  }
  if (vassals.length) {
    let money = 0;
    let food = 0;
    const parts = vassals.map((row) => {
      const taxMoney = numberOrZero(row.taxMoney);
      const taxFood = numberOrZero(row.taxFood);
      money += taxMoney;
      food += taxFood;
      return `${row.vassalName || '附庸'} 钱 ${taxMoney} · 粮 ${taxFood}`;
    });
    addColored(
      '税收收入',
      `合计钱 ${money} · 粮 ${food}。${parts.join('；')}`,
      'is-tax-income',
    );
  }
  if (!mine && !vassals.length) {
    const name = document.createElement('b');
    name.textContent = '税收';
    const line = document.createElement('span');
    line.textContent = '没有上缴，也没有附庸税收';
    tip.append(name, line);
  }
}

/** 悬停问号时展示的产出明细。数字来自服务端随城池下发的 daily.detail。 */
function fillCityOutputTip(selected, host) {
  const tip = host || document.getElementById('ppCtxDetailTip');
  if (!tip) return;
  tip.replaceChildren();
  const daily = (selected && selected.daily) || {};
  const detail = daily.detail && typeof daily.detail === 'object' ? daily.detail : null;
  const add = (title, text) => {
    const name = document.createElement('b');
    name.textContent = title;
    const line = document.createElement('span');
    line.textContent = text;
    tip.append(name, line);
  };
  if (!detail) {
    add('每日产出', `钱 ${numberOrZero(daily.money)} · 粮 ${numberOrZero(daily.food)} · 兵 ${numberOrZero(daily.troops)} · 计谋 ${numberOrZero(daily.stratagem)}`);
    const skillText = lordSkillTipText(selected);
    if (skillText) add('主公技能', skillText);
    const reformText = reformTipText(selected, null);
    if (reformText) add('变法', reformText);
    appendExtortTip(tip);
    appendCityFormula(tip, daily, null, selected);
    appendTaxTip(tip);
    return;
  }
  const floor = detail.floor || {};
  add('每日最低', `钱 ${numberOrZero(floor.money)} · 粮 ${numberOrZero(floor.food)}`);
  const buildings = Array.isArray(detail.buildings) ? detail.buildings : [];
  const building = detail.building || {};
  add(
    '建筑产出',
    buildings.length
      ? `${buildings.map((item) => `${item.name || '建筑'} ${item.text || ''}`).join('、')}。合计钱 ${numberOrZero(building.money)} · 粮 ${numberOrZero(building.food)} · 兵 ${numberOrZero(building.troops)} · 计谋 ${numberOrZero(building.stratagem)}`
      : '这座城还没有有产出的建筑',
  );
  const traits = detail.traits || {};
  add(
    '主公加成',
    traits.active === false
      ? '无'
      : `商业 ${numberOrZero(traits.commerce)}（钱 ${signedPercent(traits.moneyPercent)}）· 政治 ${numberOrZero(traits.politics)}（粮 ${signedPercent(traits.foodPercent)}）。只作用在主城的建筑产出上`,
  );
  add(
    '城池衰减',
    numberOrZero(detail.decayPercent) > 0
      ? `衰减 ${numberOrZero(detail.decayPercent)}%，打在每日最低和建筑产出之和上`
      : selected && selected.isMain
        ? '主城不衰减'
        : '未到衰减起点，不衰减',
  );
  const after = detail.afterDecay || {};
  add('衰减后', `钱 ${numberOrZero(after.money)} · 粮 ${numberOrZero(after.food)} · 兵 ${numberOrZero(after.troops)} · 计谋 ${numberOrZero(after.stratagem)}`);
  const npcs = Array.isArray(detail.npcs) ? detail.npcs : [];
  add(
    '官员加成',
    npcs.length
      ? `${npcs.map((npc) => {
        const parts = [`${npc.officeName || '官员'} ${npc.name || 'NPC'}`];
        if (npc.politicsOn !== false) parts.push(`政 ${numberOrZero(npc.politics)}（粮 ${signedPercent(npc.foodPercent)}）`);
        if (npc.commerceOn !== false) parts.push(`商 ${numberOrZero(npc.commerce)}（钱 ${signedPercent(npc.moneyPercent)}）`);
        if (npc.militaryOn !== false) parts.push(`军 ${numberOrZero(npc.military)}（粮耗 ${signedPercent(-numberOrZero(npc.militaryPercent))}）`);
        return parts.join(' ');
      }).join('；')}。钱 ${factorText(detail.npcMoneyFactor)}，粮 ${factorText(detail.npcFoodFactor)}`
      : '这座城没有任职的官员',
  );
  const skillText = lordSkillTipText(selected);
  if (skillText) add('主公技能', skillText);
  const reformText = reformTipText(selected, detail);
  if (reformText) add('变法', reformText);
  add('农庄', estateRowText(detail, 'food'));
  add('市场', estateRowText(detail, 'money'));
  appendExtortTip(tip);
  add(
    '每日产出',
    `钱 ${numberOrZero(daily.money)} · 粮 ${numberOrZero(daily.food)} · 兵 ${numberOrZero(daily.troops)} · 计谋 ${numberOrZero(daily.stratagem)}`,
  );
  appendCityFormula(tip, daily, detail, selected);
  appendTaxTip(tip);
  add('粮耗', `每日 ${numberOrZero(daily.foodUpkeep)}。主公军事加成只计入主城的粮耗和招兵时间`);
}

onCityInfoPaint((city) => {
  fillCityOutputTip(city, document.getElementById('cityInfoOutputTip'));
});

function extraDefenseNow(city) {
  const defense = city && city.defense && typeof city.defense === 'object' ? city.defense : {};
  if (defense.extraDefense === undefined || defense.extraDefense === null) return null;
  const max = Math.max(0, Math.round(Number(defense.extraDefenseMax) || 0));
  const battle = (marchView.battles || []).find((row) => row
    && !row.field
    && String(row.cityId || '') === String(city.id)
    && row.defenseExtraLeft !== undefined
    && row.defenseExtraLeft !== null);
  const current = battle
    ? Math.max(0, Math.round(Number(battle.defenseExtraLeft) || 0))
    : Math.max(0, Math.round(Number(defense.extraDefense) || 0));
  return { current: max > 0 ? Math.min(max, current) : current, max };
}

function cityBattleOf(city) {
  if (!city) return null;
  return (marchView.battles || []).find((row) => row
    && !row.field
    && String(row.cityId || '') === String(city.id)) || null;
}

function defenseNow(city) {
  const defense = city && city.defense && typeof city.defense === 'object' ? city.defense : {};
  const level = Math.max(0, Math.round(Number(defense.level) || 0));
  const max = Math.max(0, Math.round(Number(defense.max) || 0));
  const battle = cityBattleOf(city);
  let hp = Math.max(0, Math.round(Number(defense.hp) || 0));
  if (battle) {
    if (battle.defenseWallLeft !== undefined && battle.defenseWallLeft !== null) {
      hp = Math.max(0, Math.round(Number(battle.defenseWallLeft) || 0));
    } else if (battle.defenseExtraLeft == null && battle.defenseLeft !== undefined && battle.defenseLeft !== null) {
      hp = Math.max(0, Math.round(Number(battle.defenseLeft) || 0));
    }
  }
  if (max > 0) hp = Math.min(max, hp);
  return { level, hp, max };
}

function syncOutdoorBuiltEmpty() {
  const note = document.getElementById('ppBuiltOutdoorEmpty');
  if (!note) return;
  const count = (id) => {
    const list = document.getElementById(id);
    return list ? list.querySelectorAll('.defense-fort-card').length : 0;
  };
  const any = count('cityFortresses') + count('cityFarms') + count('cityMarkets') > 0;
  note.hidden = any;
}

function defenseDamaged(city) {
  if (!city || city.isVassal === true) return false;
  const { hp, max } = defenseNow(city);
  return max > 0 && hp < max;
}

function setTabDot(button, on) {
  const dot = button && button.querySelector(':scope > .pp-tab-dot');
  if (dot) dot.hidden = !on;
}

function syncCityCardDefenseDot(card, city) {
  if (!card) return;
  let dot = card.querySelector(':scope > .pp-tab-dot');
  if (!dot) {
    dot = document.createElement('span');
    dot.className = 'pp-tab-dot';
    dot.setAttribute('aria-hidden', 'true');
    card.append(dot);
  }
  const damaged = defenseDamaged(city);
  dot.hidden = !damaged;
  dot.title = damaged ? '城防受损' : '';
}

/** 城防掉了耐久时，建筑标签、城防标签和我的城池卡片一起亮红点。修满后一起消失。 */
function syncDefenseAlertDots(selected) {
  const current = selected && selected.isVassal !== true ? selected : null;
  const here = !!(current && defenseDamaged(current));
  setTabDot(refs.ppViewTabs && refs.ppViewTabs.querySelector('[data-view="build"]'), here);
  setTabDot(document.getElementById('ppBuildTabConstruct'), here);
}

function paintCityStats(selected) {
  const { level, hp, max } = defenseNow(selected);
  if (refs.ppCtxDefenseLevel) refs.ppCtxDefenseLevel.textContent = `${level}级城防：${hp}/${max}`;
  syncDefenseAlertDots(selected);
  if (!refs.ppCtxExtraDefense) return;
  const extra = selected ? extraDefenseNow(selected) : null;
  refs.ppCtxExtraDefense.classList.toggle('hidden', extra === null);
  if (extra !== null) refs.ppCtxExtraDefense.textContent = `额外城防：${extra.current}/${extra.max}`;
}

/** 常驻的当前城池信息条：城名 / 主副城 / 产出详情 + 本城库存与每日产出 */
function renderCityContext(selected, cities) {
  if (!refs.ppCityContext) return;
  refs.ppCityContext.classList.toggle('hidden', !selected);
  if (!selected) {
    syncDefenseAlertDots(null);
    return;
  }

  const isVassal = selected.isVassal === true;
  const isMain = !isVassal && selected.isMain === true;
  if (refs.ppCtxSwatch) refs.ppCtxSwatch.style.background = selected.color || me.color || '#888';
  if (refs.ppCtxName) refs.ppCtxName.textContent = selected.name || '城池';
  if (refs.ppCtxRole) {
    refs.ppCtxRole.textContent = isVassal ? `附庸 · ${selected.ownerName || ''}` : isMain ? '主城' : '副城';
    refs.ppCtxRole.classList.toggle('is-main', isMain);
    refs.ppCtxRole.classList.toggle('is-vassal', isVassal);
  }
  fillCityOutputTip(selected);
  const daily = selected.daily || {};
  if (refs.ppCtxUpkeep) refs.ppCtxUpkeep.textContent = `粮耗：${numberOrZero(daily.foodUpkeep)}/天`;
  paintCityStats(selected);
  if (refs.ppCtxDecay) refs.ppCtxDecay.classList.add('hidden');
}

/** 切换子视图：同步标签选中态，以及管理 / 建筑 / 计谋 的显隐 */
function syncCityView(selected) {
  const tabs = refs.ppViewTabs ? Array.from(refs.ppViewTabs.querySelectorAll('.pp-view-tab')) : [];
  const hasCity = Boolean(selected);
  const vassalCity = !!(selected && selected.isVassal);
  const locked = !hasCity || me.deprived === true || vassalCity;

  if (refs.ppViewTabs) refs.ppViewTabs.classList.toggle('hidden', !hasCity);
  if (hasCity && (activeView === 'build' || activeView === 'scheme' || activeView === 'transport') && locked) activeView = 'detail';
  if (!hasCity) activeView = 'detail';

  for (const tab of tabs) {
    const view = tab.dataset.view || '';
    const on = view === activeView;
    tab.classList.toggle('active', on);
    tab.setAttribute('aria-selected', on ? 'true' : 'false');
    if (view === 'build' || view === 'scheme' || view === 'transport') {
      tab.disabled = locked;
      tab.title = me.deprived
        ? '你已被剥夺附庸身份，本局无法操作'
        : vassalCity
          ? '附庸城池由附庸自己管理'
          : '';
    }
  }

  if (refs.ppCityDetail) refs.ppCityDetail.classList.toggle('hidden', !hasCity || activeView !== 'detail');
  if (refs.ppViewTransport) refs.ppViewTransport.classList.toggle('hidden', !hasCity || activeView !== 'transport');
  if (activeView !== 'transport') closeTransportForm();
  if (refs.buildPanel) refs.buildPanel.classList.toggle('hidden', !hasCity || activeView !== 'build');
  if (refs.schemePanel) refs.schemePanel.classList.toggle('hidden', !hasCity || activeView !== 'scheme');
  if (activeView !== 'detail') closeManageModals();
  if (activeView !== 'build') {
    closeBuildModal();
    document.getElementById('cityDefenseMask')?.remove();
    document.getElementById('cityFortressMask')?.remove();
    document.getElementById('cityFarmMask')?.remove();
    document.getElementById('cityMarketMask')?.remove();
    if (fortressPick.active) stopFortressPick();
  }

  const render = cityViewRenderers.get(activeView);
  if (hasCity && render) render();
  if (hasCity && activeView === 'detail' && manageModalKind === 'office') renderNpcView();
}

/** 管理页按钮打开的弹窗。离开管理页或关掉城池面板时收起。换城时改开这座城的同一类弹窗。 */
let manageModalCityId = '';
let manageModalKind = '';
let retainManageKind = false;
const MANAGE_MODAL_IDS = ['abandonCityMask', 'moveCapitalMask', 'recruitModalMask'];
const MANAGE_TAB_IDS = {
  recruit: 'ppOpenRecruitBtn',
  capital: 'ppMoveCapitalBtn',
  abandon: 'ppAbandonCityBtn',
  office: 'ppOfficeTab',
};

/**
 * 管理页弹窗栈。招兵、迁都、弃城都从这里打开。城防、内城和外城在建筑标签页。运输在管理后面的独立标签页。
 * 只有栈顶显示；新弹窗压上来时，下面的先藏起来。关掉栈顶后，再露出下一层。
 */
const manageModalStack = [];

function hideManageModal(mask) {
  mask.hidden = true;
  mask.style.display = 'none';
  mask.setAttribute('aria-hidden', 'true');
}

function restoreManagePane() {
  const pane = document.getElementById('ppManagePane');
  if (!pane || pane.querySelector('.pp-manage-embedded')) return;
  if (pane.querySelector('#ppManageEmpty')) return;
  const empty = document.createElement('p');
  empty.id = 'ppManageEmpty';
  empty.className = 'pp-empty';
  empty.textContent = '选择左侧操作';
  pane.replaceChildren(empty);
}

function syncManageTab() {
  const office = manageModalKind === 'office';
  for (const [kind, id] of Object.entries(MANAGE_TAB_IDS)) {
    const button = document.getElementById(id);
    if (!button) continue;
    const on = manageModalKind === kind;
    button.classList.toggle('is-active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  }
  document.getElementById('ppManagePane')?.classList.toggle('hidden', office);
  document.getElementById('ppManageOfficePane')?.classList.toggle('hidden', !office);
}

function stripEmbeddedDismiss(mask) {
  const actions = mask.querySelector('.modal-actions');
  if (!actions) return;
  for (const button of [...actions.querySelectorAll('button')]) {
    const label = button.textContent.trim();
    if (label === '关闭' || label === '取消') button.remove();
  }
}

function revealManageModal(mask) {
  mask.hidden = false;
  mask.style.display = '';
  mask.setAttribute('aria-hidden', 'false');
  if (!mask.isConnected) mountMapModal(mask);
}

/** 关掉当前层之后，把还留在栈里的上一层重新显示出来。 */
function revealManageTop() {
  const top = manageModalStack[manageModalStack.length - 1];
  if (top) revealManageModal(top);
}

function closeManageModals() {
  const masks = [...manageModalStack];
  manageModalStack.length = 0;
  const keep = retainManageKind;
  retainManageKind = true;
  for (const mask of masks) mask.remove();
  for (const id of MANAGE_MODAL_IDS) document.getElementById(id)?.remove();
  closeRecruitModal();
  retainManageKind = keep;
  if (!keep) manageModalKind = '';
  restoreManagePane();
  syncManageTab();
}

/** 城防、内城建造和外城建造都嵌在建筑页里，不进管理页弹窗栈。 */
function presentBuildSubPane(mask, paneId) {
  const pane = document.getElementById(paneId);
  if (!mask || !pane) return;
  mask.classList.add('pp-manage-embedded');
  mask.addEventListener('click', (event) => {
    if (event.target === mask) event.stopPropagation();
  }, true);
  stripEmbeddedDismiss(mask);
  pane.replaceChildren(mask);
  if (paneId !== 'ppBuildDefensePane') return;
  const head = pane.parentElement && pane.parentElement.querySelector('.pp-build-block-head');
  if (!head) return;
  head.querySelectorAll('[data-manage-note]').forEach((node) => node.remove());
  const note = mask.querySelector('[data-manage-note]');
  if (note) head.append(note);
}

function defenseNoteHost() {
  const pane = document.getElementById('ppBuildDefensePane');
  const head = pane && pane.parentElement && pane.parentElement.querySelector('.pp-build-block-head');
  if (head && head.querySelector('[data-manage-note]')) return head;
  return document.getElementById('cityDefenseMask');
}

function ensureBuildSubModal(city) {
  if (activeView !== 'build' || !city || city.isVassal === true) return;
  const tab = currentBuildSubTab();
  if (tab === 'construct') {
    const mask = document.getElementById('cityDefenseMask');
    if (!mask || mask.dataset.cityId !== city.id) openDefenseModal(city);
    renderOutdoorBuildCards(city);
  } else if (tab === 'built') {
    showOutdoorBuilt(city);
  }
}

/** 管理页内容放进左侧标签对应的区域，不再盖在地图上。 */
export function presentManageModal(mask, kind) {
  const pane = document.getElementById('ppManagePane');
  if (!mask || !pane) return;
  if (manageModalStack.includes(mask)) return;
  retainManageKind = true;
  closeManageModals();
  retainManageKind = false;
  if (kind) {
    mask.dataset.manageKind = kind;
    manageModalKind = kind;
  }
  mask.classList.add('pp-manage-embedded');
  mask.addEventListener('click', (event) => {
    if (event.target === mask) event.stopPropagation();
  }, true);
  pane.replaceChildren(mask);
  manageModalStack.push(mask);
  const nativeRemove = mask.remove.bind(mask);
  mask.remove = () => {
    const index = manageModalStack.indexOf(mask);
    if (index >= 0) manageModalStack.splice(index, 1);
    nativeRemove();
    if (!manageModalStack.length && !retainManageKind) manageModalKind = '';
    restoreManagePane();
    syncManageTab();
  };
  stripEmbeddedDismiss(mask);
  syncManageTab();
}

function retargetManageModal(kind) {
  retainManageKind = true;
  closeManageModals();
  retainManageKind = false;
  manageModalKind = kind;
  const city = cityList().find((item) => item && item.id === selectedCityId) || null;
  if (kind === 'recruit') openRecruitModal();
  else if (kind === 'capital') openMoveCapitalPane();
  else if (kind === 'abandon') confirmAbandonCity();
  else if (kind === 'office') showOfficePane();
  if (!manageModalStack.length && manageModalKind !== 'office') manageModalKind = '';
}

/** 管理页的官员子标签：左边点「官员」，右边是这座城的四个职位。 */
function showOfficePane() {
  if (manageModalKind === 'office' && !document.getElementById('ppManageOfficePane')?.classList.contains('hidden')) {
    renderNpcView();
    return;
  }
  retainManageKind = true;
  closeManageModals();
  retainManageKind = false;
  manageModalKind = 'office';
  syncManageTab();
  renderNpcView();
}

/** 进入管理页时还没选过子页，就打开招兵。运输已挪到管理后面的独立标签页。 */
function ensureDefaultManagePane(selected) {
  if (!cityOpsOpen()) return;
  if (activeView !== 'detail') return;
  if (!selected || selected.isVassal === true || me.deprived === true) return;
  if (manageModalKind || manageModalStack.length) return;
  if (!refs.ppCityDetail || refs.ppCityDetail.classList.contains('hidden')) return;
  openRecruitModal();
}

/** 点击 tab / 外部请求切视图 */
function setActiveView(view) {
  if (!CITY_VIEWS.includes(view)) return;
  if (view !== 'detail') closeManageModals();
  activeView = view;
  renderPlayerPanel();
  emitCityOpsState();
}

function renderList(el, items, emptyText, renderItem) {
  if (!el) return;
  releaseCardBonusTips(el);
  el.replaceChildren();
  if (!Array.isArray(items) || items.length === 0) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = emptyText;
    el.append(li);
    return;
  }
  for (const item of items) {
    const li = document.createElement('li');
    renderItem(li, item);
    el.append(li);
  }
}

/** 城池卡片兵力：城内是这座城库存，城外是从这座城派出、尚未回城的存活兵力。 */
function cityCardTroopCounts(city) {
  const resources = (city && city.resources) || {};
  const typed = resources.infantry !== undefined || resources.archer !== undefined || resources.cavalry !== undefined;
  const inside = typed
    ? {
      infantry: Math.max(0, Math.floor(numberOrZero(resources.infantry))),
      archer: Math.max(0, Math.floor(numberOrZero(resources.archer))),
      cavalry: Math.max(0, Math.floor(numberOrZero(resources.cavalry))),
    }
    : { infantry: Math.max(0, Math.floor(numberOrZero(resources.troops))), archer: 0, cavalry: 0 };
  const outside = (city && city.outsideTroops) || { infantry: 0, archer: 0, cavalry: 0 };
  return { inside, outside };
}

function cityCardShowsTroopSplit(card) {
  const labels = [...card.querySelectorAll('.pp-city-card-troops em')].map((el) => el.textContent);
  const outside = [...card.querySelectorAll('.pp-city-card-stock > span em')]
    .some((el) => String(el.textContent || '').startsWith('城外'));
  return labels.join(',') === '步兵,弓兵,骑兵' && !outside;
}

function cityMapLevel(city) {
  const id = city && city.id;
  const map = getGameMap();
  const row = map && id && Array.isArray(map.cities)
    ? map.cities.find((item) => item && item.id === id)
    : null;
  const raw = row && row.level != null ? row.level : city && city.level;
  const level = Math.round(Number(raw) || 1);
  return level >= 1 ? level : 1;
}

function topCityLevel() {
  const map = getGameMap();
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  let top = 1;
  for (const city of cities) {
    const level = Math.max(1, Math.round(Number(city && city.level) || 1));
    if (level > top) top = level;
  }
  return top;
}

const CITY_CARD_FOOD = { 步兵: 'infantry', 弓兵: 'archer', 骑兵: 'cavalry' };
let cityCardOutputTip = null;
let cityCardTroopTip = null;
let cityCardTipAnchor = null;
let cityCardTipScrollBound = false;

function ensureCityCardTip(kind) {
  const existing = kind === 'output' ? cityCardOutputTip : cityCardTroopTip;
  if (existing && document.body.contains(existing)) return existing;
  const tip = document.createElement('div');
  tip.className = kind === 'output'
    ? 'pp-help-tip pp-city-card-output-tip'
    : 'pp-city-card-troop-tip';
  tip.setAttribute('role', 'tooltip');
  document.body.append(tip);
  if (kind === 'output') {
    tip.addEventListener('mouseleave', (event) => {
      if (cityCardTipAnchor && event.relatedTarget && cityCardTipAnchor.contains(event.relatedTarget)) return;
      hideCityCardTips();
    });
    cityCardOutputTip = tip;
  } else {
    cityCardTroopTip = tip;
  }
  return tip;
}

function hideCityCardTips() {
  cityCardTipAnchor = null;
  if (cityCardOutputTip) cityCardOutputTip.classList.remove('is-open');
  if (cityCardTroopTip) cityCardTroopTip.classList.remove('is-open');
}

function bindCityCardTipScroll() {
  if (cityCardTipScrollBound) return;
  const scroller = document.querySelector('#vassalPanel .vassal-scroll');
  if (!scroller) return;
  cityCardTipScrollBound = true;
  scroller.addEventListener('scroll', hideCityCardTips, { passive: true });
}

function cityCardFood(city, key) {
  const sent = city && city.daily && city.daily.foodByType;
  return Math.max(0, Math.round(Number(sent && sent[key]) || 0));
}

function placeCityCardTip(tip, anchor, below) {
  tip.classList.add('is-open');
  const rect = anchor.getBoundingClientRect();
  const box = tip.getBoundingClientRect();
  const width = box.width || tip.offsetWidth;
  const height = box.height || tip.offsetHeight;
  let left = below ? rect.right - width : rect.left + (rect.width - width) / 2;
  left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
  let top = below ? rect.bottom + 4 : rect.top - height - 4;
  if (!below && top < 8) top = rect.bottom + 4;
  if (below && top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 4);
  tip.style.left = `${Math.round(toLayoutX(left))}px`;
  tip.style.top = `${Math.round(toLayoutY(top))}px`;
}

function showCityCardOutputTip(cityId, anchor) {
  const city = panelCities().find((item) => item && String(item.id) === String(cityId));
  if (!city) return;
  const tip = ensureCityCardTip('output');
  if (cityCardTroopTip) cityCardTroopTip.classList.remove('is-open');
  cityCardTipAnchor = anchor;
  fillCityOutputTip(city, tip);
  placeCityCardTip(tip, anchor, true);
}

function showCityCardTroopTip(cityId, anchor, label) {
  const city = panelCities().find((item) => item && String(item.id) === String(cityId));
  const key = CITY_CARD_FOOD[label];
  if (!city || !key) return;
  const counts = cityCardTroopCounts(city).inside;
  const tip = ensureCityCardTip('troop');
  if (cityCardOutputTip) cityCardOutputTip.classList.remove('is-open');
  tip.textContent = `${label}数量:${counts[key]}，每日粮耗${cityCardFood(city, key)}`;
  placeCityCardTip(tip, anchor, false);
}

function bindCityCardHover(anchor, show) {
  anchor.classList.add('pp-tip-host');
  anchor.addEventListener('mouseenter', () => {
    if (!acceptHoverTip(anchor)) return;
    show();
  });
  anchor.addEventListener('mouseleave', (event) => {
    const next = event.relatedTarget;
    if (cityCardOutputTip && next && cityCardOutputTip.contains(next)) return;
    const card = anchor.closest('.pp-city-card');
    const nextRow = next && next.closest ? next.closest('.pp-city-card-stock > span') : null;
    if (card && nextRow && card.contains(nextRow) && nextRow.querySelector('.res-kind-icon')) return;
    hideCityCardTips();
  });
}

/** 主城仍标主城。地图最高等级大于 1 时，这一档城标高级城池，其余非主城标副城。 */
function cityCardRole(city) {
  if (city && city.isVassal === true) return '附庸';
  if (city && city.isMain === true) return '主城';
  const top = topCityLevel();
  if (top > 1 && cityMapLevel(city) >= top) return '高级城池';
  return '副城';
}

function renderCityCards() {
  const cities = panelCities();
  const own = cityList();
  if (refs.ppCityCount) {
    const income = cities.filter(cityHasIncome).length;
    refs.ppCityCount.textContent = `${income}/${cities.length}`;
    refs.ppCityCount.title = '有收益的城池 / 全部城池';
  }
  if (!refs.ppCityCards) return [];

  if (!cities.length) {
    refs.ppCityCards.replaceChildren();
    const empty = document.createElement('div');
    empty.className = 'pp-empty';
    empty.textContent = '暂无城池';
    refs.ppCityCards.append(empty);
    return [];
  }

  if (!selectedCityId || !cities.some((city) => city.id === selectedCityId)) {
    selectedCityId = defaultCityId(cities);
  }

  const pageSize = fitCityPageSize();
  cityPageSize = pageSize;
  const pages = Math.max(1, Math.ceil(cities.length / pageSize));
  // 选中城池变化时翻到它所在的一页；单纯点翻页按钮不会因为重绘被拉回去
  if (selectedCityId !== cityPageAnchorId) {
    const index = cities.findIndex((city) => city.id === selectedCityId);
    cityPage = index >= 0 ? Math.floor(index / pageSize) : 0;
    cityPageAnchorId = selectedCityId;
  }
  cityPage = Math.min(Math.max(cityPage, 0), pages - 1);
  const pageCities = cities.slice(cityPage * pageSize, cityPage * pageSize + pageSize);

  if (refs.ppCityPager) {
    refs.ppCityPager.classList.toggle('hidden', pages <= 1);
    if (refs.ppCityPage) refs.ppCityPage.textContent = `${cityPage + 1}/${pages}`;
    if (refs.ppCityPrev) {
      refs.ppCityPrev.disabled = cityPage <= 0;
      refs.ppCityPrev.onclick = () => {
        if (cityPage <= 0) return;
        cityPage -= 1;
        renderPlayerPanel();
      };
    }
    if (refs.ppCityNext) {
      refs.ppCityNext.disabled = cityPage >= pages - 1;
      refs.ppCityNext.onclick = () => {
        if (cityPage >= pages - 1) return;
        cityPage += 1;
        renderPlayerPanel();
      };
    }
  }

  const existingCards = [...refs.ppCityCards.querySelectorAll('.pp-city-card')];
  const sameCities = existingCards.length === pageCities.length
    && existingCards.every((card, index) => card.dataset.id === (pageCities[index].id || ''))
    && existingCards.every((card) => cityCardShowsTroopSplit(card));
  if (sameCities) {
    existingCards.forEach((card, index) => {
      const city = pageCities[index];
      const isVassal = city.isVassal === true;
      const isMain = !isVassal && city.isMain === true;
      card.classList.toggle('active', city.id === selectedCityId);
      card.classList.toggle('is-main', isMain);
      card.classList.toggle('is-vassal', isVassal);
      const roleLabel = cityCardRole(city);
      card.classList.toggle('is-high', roleLabel === '高级城池');
      const role = card.querySelector('.pp-city-card-role');
      if (role) role.textContent = roleLabel;
      card.title = isVassal
        ? `附庸 ${city.ownerName || ''} 的城池 · 查看 ${city.name || '城池'}`
        : `${roleLabel} · 查看 ${city.name || '城池'} 的城池信息`;
      const resources = city.resources || {};
      const daily = shownCityOutput(city);
      const troops = cityCardTroopCounts(city);
      const inside = cityTroopLines(troops).slice(0, 3);
      const values = [resources.money, resources.food];
      const deltas = [daily.money, daily.food];
      const nums = card.querySelectorAll('.pp-city-card-stock > span b');
      nums.forEach((num, slot) => {
        const text = num.childNodes[0];
        if (text && text.nodeType === Node.TEXT_NODE) text.nodeValue = String(numberOrZero(values[slot]));
        if (slot < deltas.length) {
          const plus = num.querySelector('i');
          if (plus) plus.textContent = ` +${numberOrZero(deltas[slot])}/天`;
        }
      });
      const troopNums = card.querySelectorAll('.pp-city-card-troops b');
      inside.forEach((line, slot) => {
        const num = troopNums[slot];
        if (num) num.textContent = String(numberOrZero(line.value));
      });
      syncCityCardDefenseDot(card, city);
    });
    return cities;
  }

  hideCityCardTips();
  bindCityCardTipScroll();
  refs.ppCityCards.replaceChildren();
  for (const city of pageCities) {
    const isVassal = city.isVassal === true;
    const isMain = !isVassal && city.isMain === true;
    const roleLabel = cityCardRole(city);
    const card = document.createElement('button');
    card.type = 'button';
    card.className = `pp-city-card${isMain ? ' is-main' : ''}${roleLabel === '高级城池' ? ' is-high' : ''}${isVassal ? ' is-vassal' : ''}${city.id === selectedCityId ? ' active' : ''}`;
    card.dataset.id = city.id || '';
    card.title = isVassal
      ? `附庸 ${city.ownerName || ''} 的城池 · 查看 ${city.name || '城池'}`
      : `${roleLabel} · 查看 ${city.name || '城池'} 的城池信息`;

    const name = document.createElement('strong');
    name.className = 'pp-city-card-name';
    name.textContent = city.name || '城池';
    const role = document.createElement('span');
    role.className = 'pp-city-card-role';
    role.textContent = roleLabel;

    const top = document.createElement('div');
    top.className = 'pp-city-card-top';
    const swatch = document.createElement('span');
    swatch.className = 'pp-city-swatch';
    swatch.style.background = city.color || me.color || '#888';
    swatch.title = '与地图城池格子同色';
    top.append(swatch, name, role);

    const stock = document.createElement('div');
    stock.className = 'pp-city-card-stock';
    const resources = city.resources || {};
    const daily = shownCityOutput(city);
    const stockRow = (kind, amount, delta) => {
      const row = document.createElement('span');
      const title = document.createElement('em');
      title.className = `res-kind-icon ${kind}`;
      title.setAttribute('role', 'img');
      title.setAttribute('aria-label', RESOURCE_LABELS[kind] || '');
      const num = document.createElement('b');
      num.className = `res-value ${kind}`;
      num.append(document.createTextNode(String(numberOrZero(amount))));
      if (delta !== undefined) {
        const plus = document.createElement('i');
        plus.className = `pp-city-card-delta res-value ${kind}`;
        plus.textContent = ` +${numberOrZero(delta)}/天`;
        num.append(plus);
      }
      row.append(title, num);
      if (kind === 'money' || kind === 'food') {
        bindCityCardHover(row, () => showCityCardOutputTip(city.id, row));
      }
      return row;
    };
    const troops = cityCardTroopCounts(city);
    const inside = cityTroopLines(troops).slice(0, 3);
    const troopCards = document.createElement('div');
    troopCards.className = 'pp-city-card-troops';
    for (const line of inside) {
      const cell = document.createElement('span');
      const title = document.createElement('em');
      title.textContent = String(line.label || '').replace(/^城内/, '');
      const num = document.createElement('b');
      num.textContent = String(numberOrZero(line.value));
      cell.append(title, num);
      const troopLabel = title.textContent;
      bindCityCardHover(cell, () => showCityCardTroopTip(city.id, cell, troopLabel));
      troopCards.append(cell);
    }
    stock.append(
      stockRow('money', resources.money, daily.money),
      stockRow('food', resources.food, daily.food),
      troopCards,
    );

    card.append(top, stock);
    syncCityCardDefenseDot(card, city);
    card.addEventListener('click', () => {
      selectedCityId = city.id;
      cityDetailOpen = true;
      pulseCity(city);
      revealCityInfoTag(city.id);
      renderPlayerPanel();
    });
    refs.ppCityCards.append(card);
  }
  return cities;
}

/** 当前玩家所属势力根 uid（resources 玩家行里下发） */
function myFactionRootId() {
  const row = roundRoster.players.find((p) => p && p.id === me.id);
  return row && row.factionRootId !== undefined ? String(row.factionRootId) : '';
}

/**
 * 运输目的地：自己其他城池 + 所有同一势力（自己 / 宗主链 / 附庸树）玩家的城池。
 * 目的地下拉按“玩家 · 城池”展示，排除当前查看的源城。
 */
function transportTargets(selected) {
  if (!selected) return [];
  const rows = [];
  const seen = new Set();
  const push = (city, ownerName, mine) => {
    if (!city || !city.id || city.id === selected.id || seen.has(city.id)) return;
    seen.add(city.id);
    const resources = city.resources || {};
    rows.push({
      id: city.id,
      name: city.name || '城池',
      ownerName: ownerName || me.name || '己方',
      mine: !!mine,
      money: Math.max(0, Math.round(Number(resources.money) || 0)),
      food: Math.max(0, Math.round(Number(resources.food) || 0)),
    });
  };
  for (const city of cityList()) push(city, me.name || '我', true);
  const root = myFactionRootId();
  if (root) {
    for (const row of roundRoster.players) {
      if (!row || row.id === me.id || !Array.isArray(row.cities)) continue;
      if (row.factionRootId === undefined || String(row.factionRootId) !== root) continue;
      for (const city of row.cities) push(city, row.name || row.id || '己方', false);
    }
  }
  return rows;
}

const TRANSPORT_KIND_LABELS = { money: '钱', food: '粮', troops: '兵', decoys: '疑军' };

function cityDecoyStock(city) {
  const id = String(city && city.id || '');
  if (!id) return 0;
  let total = 0;
  for (const march of marchView.marches || []) {
    if (!march || march.isOwn !== true || march.decoyArmy !== true) continue;
    if (march.status !== 'garrison' || march.battleId) continue;
    if (String(march.targetCityId || '') !== id) continue;
    total += Math.max(0, Math.round(Number(march.troops) || 0));
  }
  return total;
}
let transportTasks = [];
let taskCityFilter = '';
let taskKindFilter = 'transport';

const TASK_TABS = [
  { id: 'transport', empty: '暂无运输' },
  { id: 'build', empty: '暂无建造' },
  { id: 'recruit', empty: '暂无招兵' },
  { id: 'capital', empty: '暂无迁都' },
];

function ownMainCity() {
  return cityList().find((city) => city && city.isMain === true && city.isVassal !== true) || null;
}

function cityTier(city) {
  const n = Math.round(Number(city && city.level));
  return Number.isFinite(n) && n >= 1 ? n : 1;
}

function capitalMoveLevelText(selected) {
  if (cityTier(ownMainCity()) !== 1 || cityTier(selected) !== 1) return '只能在 1 级城池之间迁都';
  return '';
}

function ownMainInBattle() {
  const main = ownMainCity();
  if (!main) return false;
  return (marchView.battles || []).some(
    (battle) => battle && !battle.field && String(battle.cityId || '') === String(main.id),
  );
}

function abandonShieldText(city) {
  if (!city || !occupationShieldOf(city.id)) return '';
  return `「${city.name || '这座城'}」处于占领保护，保护期内不能弃城`;
}

function renderManageActions(selected) {
  const locked = !selected || selected.isVassal === true || me.deprived === true;
  if (refs.ppOpenFortressBtn) refs.ppOpenFortressBtn.disabled = locked;
  if (refs.ppOpenFarmBtn) refs.ppOpenFarmBtn.disabled = locked;
  if (refs.ppOpenMarketBtn) refs.ppOpenMarketBtn.disabled = locked;
  if (refs.ppOpenRecruitBtn) refs.ppOpenRecruitBtn.disabled = !selected || selected.isVassal === true;
  const officeTab = document.getElementById('ppOfficeTab');
  if (officeTab) officeTab.disabled = locked;
  const mainCity = !!(selected && selected.isMain === true && selected.isVassal !== true);
  const shieldText = abandonShieldText(selected);
  if (refs.ppAbandonCityBtn) {
    refs.ppAbandonCityBtn.disabled = locked || mainCity || !!shieldText;
    refs.ppAbandonCityBtn.title = mainCity ? '主城不能弃城' : shieldText;
  }
  const moving = !!(me.capitalMove && me.capitalMove.cityId);
  const mainBattle = ownMainInBattle();
  const mainName = (ownMainCity() && ownMainCity().name) || '主城';
  const levelText = capitalMoveLevelText(selected);
  if (refs.ppMoveCapitalBtn) {
    const onTarget = moving && selected && selected.id === me.capitalMove.cityId;
    refs.ppMoveCapitalBtn.disabled = locked || !selected || selected.isMain === true || moving || mainBattle || !!levelText;
    refs.ppMoveCapitalBtn.textContent = '迁都';
    if (onTarget) {
      const remain = Math.max(0, Number(me.capitalMove.finishAt) - serverNowMs());
      refs.ppMoveCapitalBtn.title = `迁都还剩 ${Math.max(1, Math.ceil(remain / 1000))} 秒`;
    } else {
      refs.ppMoveCapitalBtn.title = levelText
        || (mainBattle
          ? `「${mainName}」正在交战，不能迁都`
          : (moving ? '迁都尚未完成，完成前不能再次迁都' : ''));
    }
  }
}

function confirmAbandonCity() {
  const current = cityList().find((city) => city.id === selectedCityId) || null;
  if (!current || current.isVassal === true || current.isMain === true || me.deprived === true) return;
  if (abandonShieldText(current)) return;
  document.getElementById('abandonCityMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'abandonCityMask';
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  const card = document.createElement('div');
  card.className = 'modal-card manage-action-modal';
  const title = document.createElement('h2');
  title.textContent = '弃城';
  const body = document.createElement('div');
  body.className = 'manage-modal-body';
  const text = document.createElement('p');
  text.textContent = `确定放弃「${current.name || '这座城'}」？放弃后这座城变为无主城市，城里的钱、粮、兵和已建成建筑留在城中。`;
  body.append(text);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    ok.disabled = true;
    net.send({ t: 'abandon-city', cityId: current.id });
    mask.remove();
  });
  actions.append(cancel, ok);
  card.append(title, body, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  presentManageModal(mask, 'abandon');
}

function openMoveCapitalPane() {
  const current = cityList().find((city) => city.id === selectedCityId) || null;
  if (!current || current.isVassal === true || current.isMain === true || me.deprived === true) return;
  if (capitalMoveLevelText(current)) return;
  if (me.capitalMove && me.capitalMove.cityId) return;
  if (ownMainInBattle()) return;
  document.getElementById('moveCapitalMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'moveCapitalMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card manage-action-modal';
  const title = document.createElement('h2');
  title.textContent = '迁都';
  const body = document.createElement('div');
  body.className = 'manage-modal-body';
  const text = document.createElement('p');
  const mainName = (ownMainCity() && ownMainCity().name) || '主城';
  text.textContent = `确定把主城从「${mainName}」迁到「${current.name || '这座城'}」？迁都完成前不能再次迁都。`;
  body.append(text);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    ok.disabled = true;
    net.send({ t: 'move-capital', cityId: current.id });
  });
  actions.append(ok);
  card.append(title, body, actions);
  mask.append(card);
  presentManageModal(mask, 'capital');
}

/** 地图选目的地。亮起的城和赠送城池一样，只能点己方势力的城。 */
let transportDestPick = null;
let transportDestPickBound = false;

function transportMapCity(x, y) {
  const gameMap = getGameMap();
  if (!gameMap || !Array.isArray(gameMap.grid) || !Array.isArray(gameMap.cities)) return null;
  const line = gameMap.grid[y];
  const index = tileIndexOfCode(tileCodeAt(line, x));
  if (index < 0) return null;
  return gameMap.cities[index] || null;
}

function stopTransportDestPick() {
  if (!transportDestPick) return;
  transportDestPick = null;
  setGiftCityFlash([]);
  if (refs.canvas) {
    refs.canvas.style.cursor = '';
    delete refs.canvas.dataset.transportPick;
  }
  document.removeEventListener('keydown', onTransportDestKey);
}

function setTransportDestMode(button, mode) {
  if (!button) return;
  const label = mode === 'cancel' ? '取消' : mode === 'create' ? '创建运输' : '选择目的地';
  button.dataset.mode = mode === 'cancel' || mode === 'create' ? mode : 'pick';
  button.textContent = label;
  button.setAttribute('aria-label', label);
  button.classList.toggle('is-picking', mode === 'cancel');
  button.classList.toggle('is-create', mode === 'create');
}

function onTransportDestKey(event) {
  if (event.key !== 'Escape') return;
  stopTransportDestPick();
  setTransportDestMode(document.querySelector('#transportTaskMask .transport-dest-btn'), 'pick');
  showGameToast('已取消选择目的地');
}

function startTransportDestPick(source, selectedId) {
  const targets = transportTargets(source);
  if (!targets.length) {
    showGameToast('没有可运到的己方城池');
    return false;
  }
  transportDestPick = { sourceId: source.id, targets };
  setGiftCityFlash(targets.map((city) => city.id), selectedId || '');
  if (refs.canvas) {
    refs.canvas.style.cursor = 'crosshair';
    refs.canvas.dataset.transportPick = '1';
  }
  document.removeEventListener('keydown', onTransportDestKey);
  document.addEventListener('keydown', onTransportDestKey);
  showGameToast('在地图上点己方势力城池的核心');
  return true;
}

function onTransportMapCity(event) {
  if (!transportDestPick) return;
  const detail = event.detail || {};
  if (detail.missing) {
    showGameToast('这个格子不存在');
    return;
  }
  if (detail.empty) {
    showGameToast('不能选择空格子');
    return;
  }
  if (!detail.core) {
    showGameToast('只能选择己方势力的城池核心');
    return;
  }
  const mapCity = transportMapCity(detail.x, detail.y);
  if (!mapCity || !mapCity.id) {
    showGameToast('只能选择己方势力的城池核心');
    return;
  }
  const city = transportDestPick.targets.find((item) => item && item.id === mapCity.id);
  if (!city) {
    const ownSource = cityList().some((item) => item && item.id === mapCity.id);
    showGameToast(ownSource ? '不能运回出发地。' : '只能选择己方势力的城池');
    return;
  }
  const button = document.querySelector('#transportTaskMask .transport-dest-btn');
  const name = document.querySelector('#transportTaskMask .transport-dest-name');
  stopTransportDestPick();
  if (!button) return;
  button.dataset.cityId = city.id;
  setTransportDestMode(button, 'create');
  setTransportDestName(name, city.mine ? city.name : `${city.ownerName} · ${city.name}`, {
    money: city.money,
    food: city.food,
  });
}

function transportOutListElement() {
  let list = document.getElementById('ppTransportOutList');
  if (list) return list;
  list = document.createElement('ul');
  list.id = 'ppTransportOutList';
  list.className = 'pp-task-list';
  return list;
}

function openTransportTaskModal() {
  stopTransportDestPick();
  const current = cityList().find((city) => city.id === selectedCityId) || null;
  if (!current || current.isVassal) return;
  const list = transportOutListElement();
  list.remove();
  document.getElementById('transportTaskMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'transportTaskMask';
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  const card = document.createElement('div');
  card.className = 'modal-card transport-task-card manage-action-modal';
  const head = document.createElement('div');
  head.className = 'transport-task-head';
  const titleBox = document.createElement('div');
  titleBox.className = 'transport-task-title';
  const title = document.createElement('h2');
  title.textContent = '创建运输任务';
  titleBox.append(title);
  const tools = document.createElement('div');
  tools.className = 'transport-task-tools';
  const destName = document.createElement('span');
  destName.className = 'transport-dest-name';
  destName.hidden = true;
  const destLabel = document.createElement('span');
  destLabel.className = 'transport-dest-label';
  const destRemove = document.createElement('button');
  destRemove.type = 'button';
  destRemove.className = 'transport-dest-remove';
  destRemove.textContent = '×';
  destRemove.setAttribute('aria-label', '删除目的地');
  destRemove.title = '取消创建';
  destRemove.addEventListener('click', (event) => {
    event.stopPropagation();
    stopTransportDestPick();
    clearTransportDestination(mask);
  });
  destName.append(destLabel, destRemove);
  const targetBtn = document.createElement('button');
  targetBtn.type = 'button';
  targetBtn.className = 'transport-dest-btn transport-add-btn';
  setTransportDestMode(targetBtn, 'pick');
  targetBtn.addEventListener('click', () => {
    if (targetBtn.dataset.mode === 'create') {
      submitTransportTask();
      return;
    }
    if (transportDestPick && transportDestPick.sourceId === current.id) {
      stopTransportDestPick();
      setTransportDestMode(targetBtn, 'pick');
      return;
    }
    if (!startTransportDestPick(current, targetBtn.dataset.cityId || '')) return;
    setTransportDestMode(targetBtn, 'cancel');
  });
  tools.append(manageModalNote(), targetBtn);
  const slot = document.createElement('div');
  slot.className = 'transport-dest-slot';
  slot.append(destName);
  head.append(titleBox);
  const form = document.createElement('div');
  form.className = 'transport-task-form manage-modal-body';

  const repeatCard = document.createElement('label');
  repeatCard.className = 'transport-task-place transport-task-periodic';
  const repeatLabel = document.createElement('span');
  repeatLabel.textContent = '周期自动运输';
  const repeatCheck = document.createElement('input');
  repeatCheck.type = 'checkbox';
  repeatCheck.setAttribute('aria-label', '周期自动运输');
  repeatCard.append(repeatCheck, repeatLabel);
  const side = document.createElement('div');
  side.className = 'transport-task-side';

  const amounts = [];
  const addAmount = (kind, label, extra = {}) => {
    const cap = Math.max(0, Math.floor(Number(extra.max) || 0));
    const step = kind === 'money' || kind === 'food' ? 100 : 1;
    const field = document.createElement('div');
    field.className = 'transport-task-resource';
    const name = document.createElement('span');
    name.className = 'transport-amount-name';
    const have = document.createElement('em');
    have.className = 'transport-amount-have';
    have.textContent = String(cap);
    if (RESOURCE_LABELS[kind] && !extra.unitType) {
      name.insertAdjacentHTML('beforeend', resourceIconHtml(kind));
      have.classList.add('res-value', kind);
    } else {
      name.append(document.createTextNode(label));
    }
    have.title = `可运出 ${cap}`;
    name.append(have);
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '0';
    amount.max = String(cap);
    amount.step = '1';
    amount.value = '0';
    amount.dataset.kind = kind;
    amount.dataset.step = String(step);
    if (extra.unitType) amount.dataset.unit = extra.unitType;
    amount.title = `这座城可运出的${label} ${cap}`;
    amount.setAttribute('aria-label', `${label}数量`);
    amount.addEventListener('input', () => {
      clampTransportAmount(amount);
      syncTransportAmountButtons(amount);
    });
    const stepper = document.createElement('div');
    stepper.className = 'transport-amount-stepper';
    const minus = document.createElement('button');
    minus.type = 'button';
    minus.className = 'transport-amount-step';
    minus.dataset.dir = '-';
    minus.textContent = '-';
    minus.setAttribute('aria-label', `减少${label}`);
    minus.addEventListener('click', () => bumpTransportAmount(amount, -step));
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'transport-amount-step';
    plus.dataset.dir = '+';
    plus.textContent = '+';
    plus.setAttribute('aria-label', `增加${label}`);
    plus.addEventListener('click', () => bumpTransportAmount(amount, step));
    stepper.append(minus, amount, plus);
    const fills = document.createElement('div');
    fills.className = 'transport-amount-fills';
    const allBtn = document.createElement('button');
    allBtn.type = 'button';
    allBtn.className = 'transport-amount-fill';
    allBtn.dataset.fill = 'all';
    allBtn.textContent = '全部';
    allBtn.setAttribute('aria-label', `${label}全部`);
    allBtn.addEventListener('click', () => fillTransportAmount(amount, 'all'));
    const halfBtn = document.createElement('button');
    halfBtn.type = 'button';
    halfBtn.className = 'transport-amount-fill';
    halfBtn.dataset.fill = 'half';
    halfBtn.textContent = '一半';
    halfBtn.setAttribute('aria-label', `${label}一半`);
    halfBtn.addEventListener('click', () => fillTransportAmount(amount, 'half'));
    fills.append(allBtn, halfBtn);
    field.append(name, stepper, fills);
    amounts.push(amount);
    syncTransportAmountButtons(amount);
    return field;
  };
  const resources = current.resources || {};
  const stockGrid = document.createElement('div');
  stockGrid.className = 'transport-stock-grid';
  stockGrid.append(
    addAmount('money', '钱', { max: resources.money }),
    addAmount('food', '粮', { max: resources.food }),
  );
  const troopBlock = document.createElement('div');
  troopBlock.className = 'transport-troop-block';
  const troopTitle = document.createElement('div');
  troopTitle.className = 'transport-troop-title';
  troopTitle.textContent = '兵种';
  const troopGrid = document.createElement('div');
  troopGrid.className = 'transport-troop-grid';
  const inside = cityCardTroopCounts(current).inside;
  for (const [unitType, label] of [['infantry', '步兵'], ['archer', '弓兵'], ['cavalry', '骑兵']]) {
    const have = Math.max(0, Math.floor(Number(inside[unitType]) || 0));
    troopGrid.append(addAmount('troops', label, { unitType, max: have }));
  }
  troopBlock.append(troopTitle, troopGrid);
  const foot = document.createElement('div');
  foot.className = 'transport-task-foot';
  const decoyHave = cityDecoyStock(current);
  if (decoyHave > 0) {
    foot.append(addAmount('decoys', '疑军', { max: decoyHave }));
  }
  foot.append(repeatCard, tools, slot);
  side.append(stockGrid, troopBlock, foot);

  const error = document.createElement('p');
  error.className = 'transport-task-error';

  form.append(side, error);

  card.append(head, form);
  mask.dataset.layout = 'dest-below';
  mask.append(card);
  mask.__transportOutList = list;
  const submitTransportTask = () => {
    clearTransportSuccessNote(mask);
    const loads = [];
    for (const amountEl of amounts) {
      const amount = Math.floor(Number(amountEl.value));
      const label = amountEl.dataset.kind === 'troops'
        ? marchKindLabel(amountEl.dataset.unit)
        : (TRANSPORT_KIND_LABELS[amountEl.dataset.kind] || '资源');
      if (!Number.isFinite(amount) || amount < 0) {
        setManageModalNote(mask, `${label}的数量不能小于 0。`, false);
        return;
      }
      const cap = Math.max(0, Math.floor(Number(amountEl.max) || 0));
      if (amount > cap) {
        setManageModalNote(mask, `${label}不能超过当前的 ${cap}。`, false);
        return;
      }
      if (amount === 0) continue;
      const load = { kind: amountEl.dataset.kind, amount };
      if (load.kind === 'troops') load.unitType = amountEl.dataset.unit || 'infantry';
      loads.push(load);
    }
    if (!loads.length) {
      showTransportTimedNote(mask, '请至少填写一种大于 0 的资源。', false, true);
      return;
    }
    if (!targetBtn.dataset.cityId) {
      showTransportTimedNote(
        mask,
        transportTargets(current).length ? '请在地图上选择目的地。' : '没有可运到的目的地。',
        false,
        true,
      );
      setTransportDestMode(targetBtn, 'pick');
      return;
    }
    error.textContent = '';
    targetBtn.disabled = true;
    net.send({
      t: 'transport-task-create',
      sourceCityId: current.id,
      targetCityId: targetBtn.dataset.cityId,
      loads,
      periodic: repeatCheck.checked,
    });
  };
  presentTransportForm(mask);
}

let transportFormCityId = '';
let transportSubTab = 'out';
let incomingTransportTasks = [];

let transportNoteHoldTimer = 0;
let transportNoteFadeTimer = 0;

function clearTransportNoteTimers() {
  window.clearTimeout(transportNoteHoldTimer);
  window.clearTimeout(transportNoteFadeTimer);
  transportNoteHoldTimer = 0;
  transportNoteFadeTimer = 0;
}

function setTransportSuccessTools(mask, showing, keepCity) {
  const tools = mask && mask.querySelector('.transport-task-tools');
  if (!tools) return;
  tools.classList.toggle('is-success', showing);
  tools.classList.toggle('is-keep-name', showing && keepCity === true);
}

function clearTransportSuccessNote(mask) {
  clearTransportNoteTimers();
  setTransportSuccessTools(mask, false);
  setManageModalNote(mask, '', true);
}

/** 提示靠右显示，并先藏起目的地按钮。keepCity 为 false 时同时藏起城池名。停 1.5 秒后淡出，淡出完再显示回来。 */
function showTransportTimedNote(mask, text, ok, keepCity) {
  setManageModalNote(mask, text, ok);
  setTransportSuccessTools(mask, true, keepCity);
  const note = mask && mask.querySelector('[data-manage-note]');
  if (!note) return;
  note.dataset.timed = '1';
  note.classList.remove('is-fading');
  fitTransportNote(note);
  clearTransportNoteTimers();
  transportNoteHoldTimer = window.setTimeout(() => {
    if (!note.isConnected) return;
    note.classList.add('is-fading');
    transportNoteFadeTimer = window.setTimeout(() => {
      if (!note.isConnected || note.dataset.timed !== '1') return;
      delete note.dataset.timed;
      note.classList.remove('is-fading');
      note.hidden = true;
      note.textContent = '';
      setTransportSuccessTools(mask, false);
      const button = mask && mask.querySelector('.transport-dest-btn');
      if (button && !button.dataset.cityId) setTransportDestMode(button, 'pick');
    }, 400);
  }, 1500);
}

function setTransportDestName(name, text, stock) {
  if (!name) return;
  const label = name.querySelector('.transport-dest-label');
  let stockEl = name.querySelector('.transport-dest-stock');
  if (!stockEl) {
    stockEl = document.createElement('span');
    stockEl.className = 'transport-dest-stock';
    const remove = name.querySelector('.transport-dest-remove');
    if (remove) name.insertBefore(stockEl, remove);
    else name.append(stockEl);
  }
  if (!text) {
    name.hidden = true;
    name.classList.add('is-empty');
    if (label) label.textContent = '';
    stockEl.textContent = '';
    return;
  }
  name.hidden = false;
  name.classList.remove('is-empty');
  if (label) label.textContent = text;
  stockEl.textContent = stock
    ? `目的地 钱 ${Math.max(0, Math.round(Number(stock.money) || 0))} · 粮 ${Math.max(0, Math.round(Number(stock.food) || 0))}`
    : '';
}

function clearTransportDestination(mask) {
  const button = mask && mask.querySelector('.transport-dest-btn');
  const name = mask && mask.querySelector('.transport-dest-name');
  if (button) {
    delete button.dataset.cityId;
    button.disabled = false;
    setTransportDestMode(button, 'pick');
  }
  setTransportDestName(name, '');
}

function showTransportSuccessNote(mask) {
  clearTransportDestination(mask);
  showTransportTimedNote(mask, '已成功创建运输任务', true, false);
}

/** 提示词换行时缩小字号，标题行高度保持不变。 */
function fitTransportNote(note) {
  if (!note) return;
  const limit = 16;
  let size = 12;
  note.style.fontSize = `${size}px`;
  while (size > 8 && note.scrollHeight > limit) {
    size -= 1;
    note.style.fontSize = `${size}px`;
  }
}

function transportStallHelp(text) {
  const help = document.createElement('span');
  help.className = 'pp-help pp-task-stall';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pp-help-btn';
  btn.textContent = '!';
  btn.setAttribute('aria-label', '暂停原因');
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip';
  tip.textContent = text;
  const place = () => {
    const rect = btn.getBoundingClientRect();
    const width = tip.getBoundingClientRect().width || 220;
    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 8));
    const below = rect.bottom + 6;
    const top = below + 72 > window.innerHeight ? Math.max(8, rect.top - 72) : below;
    tip.style.left = `${toLayoutX(left)}px`;
    tip.style.top = `${toLayoutY(top)}px`;
  };
  help.addEventListener('mouseenter', () => {
    if (!acceptHoverTip(help)) return;
    place();
  });
  help.addEventListener('focusin', place);
  help.append(btn, tip);
  return help;
}

function transportActionIcon(kind) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
  if (kind === 'pause') {
    path.setAttribute('d', 'M5 3h2v10H5zM9 3h2v10H9z');
    path.setAttribute('fill', 'currentColor');
  } else if (kind === 'resume') {
    path.setAttribute('d', 'M5 3.5v9l8-4.5z');
    path.setAttribute('fill', 'currentColor');
  } else if (kind === 'repeat') {
    path.setAttribute('d', 'M13 6.6A4.6 4.6 0 1 0 12.4 11');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.6');
    path.setAttribute('stroke-linecap', 'round');
    const arrow = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    arrow.setAttribute('d', 'M9.2 2.4h4v4z');
    arrow.setAttribute('fill', 'currentColor');
    svg.append(path, arrow);
    return svg;
  } else {
    path.setAttribute('d', 'M4 4l8 8M12 4l-8 8');
    path.setAttribute('fill', 'none');
    path.setAttribute('stroke', 'currentColor');
    path.setAttribute('stroke-width', '1.8');
    path.setAttribute('stroke-linecap', 'round');
  }
  svg.append(path);
  return svg;
}

function closeTransportForm() {
  clearTransportNoteTimers();
  const pane = document.getElementById('ppTransportOutPane');
  const list = document.getElementById('ppTransportOutList');
  if (list && pane) pane.append(list);
  const mask = document.getElementById('transportTaskMask');
  if (mask) mask.remove();
  transportFormCityId = '';
}

function presentTransportForm(mask) {
  const pane = document.getElementById('ppTransportOutPane');
  if (!mask || !pane) return;
  mask.classList.add('pp-manage-embedded');
  mask.addEventListener('click', (event) => {
    if (event.target === mask) event.stopPropagation();
  }, true);
  const list = mask.__transportOutList || transportOutListElement();
  const card = mask.querySelector('.transport-task-card');
  const actions = card && card.querySelector(':scope > .modal-actions');
  pane.replaceChildren(mask);
  if (list && card) {
    if (actions) card.insertBefore(list, actions);
    else card.append(list);
  }
  stripEmbeddedDismiss(mask);
  transportFormCityId = selectedCityId;
}

function syncTransportSubTab() {
  const out = transportSubTab !== 'in';
  const outBtn = document.getElementById('ppTransportTabOut');
  const inBtn = document.getElementById('ppTransportTabIn');
  const outPane = document.getElementById('ppTransportOutPane');
  const inPane = document.getElementById('ppTransportInPane');
  if (outBtn) {
    outBtn.classList.toggle('is-active', out);
    outBtn.setAttribute('aria-selected', out ? 'true' : 'false');
  }
  if (inBtn) {
    inBtn.classList.toggle('is-active', !out);
    inBtn.setAttribute('aria-selected', !out ? 'true' : 'false');
  }
  if (outPane) outPane.classList.toggle('hidden', !out);
  if (inPane) inPane.classList.toggle('hidden', out);
}

function transportRowsFor(city, field) {
  if (!city) return [];
  const seen = new Set();
  const rows = [];
  const pool = field === 'sourceCityId'
    ? transportTasks
    : [...incomingTransportTasks, ...transportTasks];
  for (const task of pool) {
    if (!task || task.trade || String(task[field] || '') !== String(city.id)) continue;
    if (task.status === 'done' && task.periodic !== true) continue;
    if (seen.has(task.id)) continue;
    seen.add(task.id);
    rows.push(task);
  }
  return rows;
}

function incomingTasksFor(city) {
  return transportRowsFor(city, 'targetCityId');
}

function outgoingTasksFor(city) {
  return transportRowsFor(city, 'sourceCityId');
}

function transportListSignature(rows) {
  return rows.map((task) => [
    task.id,
    task.status,
    task.periodic ? '1' : '0',
    task.ownerName || '',
    task.sourceCityName || '',
    task.targetCityName || '',
    transportTaskLoadsText(task),
    task.note || '',
  ].join('\u0001')).join('\u0002');
}

function fillTransportTaskList(list, rows, city, emptyText, manage) {
  const signature = transportListSignature(rows);
  if (list.dataset.tasks === signature) {
    paintTaskProgress(list);
    return;
  }
  list.dataset.tasks = signature;
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('li');
    empty.className = 'pp-empty';
    empty.textContent = emptyText;
    list.append(empty);
    return;
  }
  for (const task of rows) {
    const card = document.createElement('li');
    card.className = 'pp-task-card';
    card.dataset.kind = 'transport';
    card.dataset.id = task.id;
    const title = document.createElement('strong');
    title.textContent = `${task.sourceCityName || '出发地'} → ${task.targetCityName || (city && city.name) || '目的地'}`;
    const bar = document.createElement('div');
    bar.className = 'pp-task-progress';
    const fill = document.createElement('span');
    const label = document.createElement('em');
    label.className = 'pp-task-progress-label';
    bar.append(fill, label);
    const head = document.createElement('div');
    head.className = 'pp-task-head';
    head.append(title);
    card.append(head, bar);
    if (manage) card.dataset.manage = '1';
    const stalled = manage && task.status === 'waiting';
    if (task.note && !String(task.note).startsWith('已运出') && !stalled) {
      const note = document.createElement('div');
      note.className = 'pp-task-note';
      note.textContent = task.note;
      card.append(note);
    }
    const actions = document.createElement('div');
    actions.className = 'pp-task-actions';
    if (stalled) actions.append(transportStallHelp(task.note || '出发地资源不足，倒计时未开始'));
    if (task.periodic) {
      const repeat = document.createElement('span');
      repeat.className = 'pp-task-repeat';
      repeat.title = '周期';
      repeat.setAttribute('aria-label', '周期');
      repeat.append(transportActionIcon('repeat'));
      actions.append(repeat);
    }
    if (manage) {
      const paused = task.status === 'paused' || stalled;
      const pause = document.createElement('button');
      pause.type = 'button';
      pause.append(transportActionIcon(paused ? 'resume' : 'pause'));
      pause.setAttribute('aria-label', stalled ? '资源不足，不能继续' : (paused ? '继续' : '暂停'));
      pause.title = stalled ? '资源不足，不能继续' : (paused ? '继续' : '暂停');
      pause.classList.toggle('is-short', stalled);
      pause.disabled = task.status === 'done' || stalled;
      pause.addEventListener('click', () => {
        const current = transportTasks.find((item) => item.id === task.id) || task;
        net.send({
          t: current.status === 'paused' ? 'transport-task-resume' : 'transport-task-pause',
          id: task.id,
        });
      });
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.append(transportActionIcon('cancel'));
      cancel.setAttribute('aria-label', '取消');
      cancel.title = '取消';
      cancel.addEventListener('click', () => {
        net.send({ t: 'transport-task-cancel', id: task.id });
      });
      actions.append(pause, cancel);
    }
    if (actions.childElementCount) card.querySelector('.pp-task-head').append(actions);
    list.append(card);
  }
  paintTaskProgress(list);
}

function renderIncomingList(city) {
  const list = document.getElementById('ppTransportInList');
  if (!list) return;
  fillTransportTaskList(list, incomingTasksFor(city), city, '暂无运入', false);
}

function renderOutgoingList(city) {
  const list = document.getElementById('ppTransportOutList');
  if (!list) return;
  fillTransportTaskList(list, outgoingTasksFor(city), city, '暂无运出', true);
}

function renderTransportView() {
  syncTransportSubTab();
  const city = cityList().find((item) => item && item.id === selectedCityId) || null;
  if (!city || city.isVassal === true || me.deprived === true) {
    closeTransportForm();
    renderIncomingList(null);
    renderOutgoingList(null);
    return;
  }
  if (transportSubTab === 'in') {
    renderIncomingList(city);
    return;
  }
  renderOutgoingList(city);
  const pane = document.getElementById('ppTransportOutPane');
  const mounted = pane && pane.querySelector('#transportTaskMask');
  if (pane && String(transportFormCityId) === String(city.id) && mounted && mounted.dataset.layout === 'dest-below') {
    refreshTransportAmountCaps(city);
    return;
  }
  openTransportTaskModal();
  renderOutgoingList(city);
}

let recruitModalMask = null;

function closeRecruitModal() {
  if (recruitModalMask) recruitModalMask.remove();
  recruitModalMask = null;
}

function cityHasCompletedBuilding(cityId, buildingId) {
  const wanted = String(cityId || '');
  return (myBuildings.completed || []).some((entry) => (
    entry && entry.id === buildingId && buildingCityId(entry) === wanted
  ));
}

/** 步兵默认可招。弓兵、骑兵要这座城的对应兵营已经建成。 */
function recruitKindUnlocked(cityId, unitType) {
  if (unitType === 'archer') return cityHasCompletedBuilding(cityId, 'archerBarracks');
  if (unitType === 'cavalry') return cityHasCompletedBuilding(cityId, 'cavalryBarracks');
  return true;
}

function paintRecruitCost(cost, product, unlocked) {
  if (!cost) return;
  const kind = product && product.payKind;
  const price = product ? Math.max(0, Math.round(Number(product.price) || 0)) : 0;
  const show = !!(unlocked && product);
  cost.hidden = !show;
  if (!show) return;
  const stamp = `${kind}:${price}`;
  if (cost.dataset.resStamp === stamp) return;
  cost.dataset.resStamp = stamp;
  cost.classList.remove('res-value', 'money', 'food', 'troops', 'honor');
  if (RESOURCE_LABELS[kind]) {
    cost.classList.add('res-value', kind);
    cost.innerHTML = `${resourceIconHtml(kind)}${price}/人`;
    return;
  }
  cost.textContent = `${price}${RECRUIT_PAY_LABELS[kind] || '资源'}/人`;
}

function openRecruitModal() {
  const current = cityList().find((city) => city.id === selectedCityId) || null;
  if (!current || current.isVassal) return;
  setTaskPanelOpen(false);
  const product = recruitRule();
  closeRecruitModal();
  const mask = document.createElement('div');
  mask.className = 'modal-mask';
  mask.id = 'recruitModalMask';
  const card = document.createElement('form');
  card.className = 'modal-card transport-task-form manage-action-modal';
  card.addEventListener('submit', (event) => event.preventDefault());
  const head = document.createElement('div');
  head.className = 'manage-modal-head';
  const title = document.createElement('h3');
  title.textContent = `在「${current.name || '城池'}」招兵`;
  head.append(title, manageModalNote());
  const body = document.createElement('div');
  body.className = 'manage-modal-body recruit-body';
  const modeBox = document.createElement('div');
  modeBox.className = 'recruit-modes';
  const continuousLabel = document.createElement('label');
  continuousLabel.className = 'recruit-mode';
  const continuous = document.createElement('input');
  continuous.type = 'radio';
  continuous.name = 'recruitMode';
  continuous.value = 'continuous';
  continuous.checked = true;
  continuousLabel.append(continuous, document.createTextNode('持续招兵'));
  const onceLabel = document.createElement('label');
  onceLabel.className = 'recruit-mode';
  const once = document.createElement('input');
  once.type = 'radio';
  once.name = 'recruitMode';
  once.value = 'once';
  onceLabel.append(once, document.createTextNode('单次招兵'));
  modeBox.append(continuousLabel, onceLabel);
  const kinds = document.createElement('div');
  kinds.className = 'recruit-kind-list';
  const kindDefs = [
    ['infantry', '步兵', true, ''],
    ['archer', '弓兵', cityHasCompletedBuilding(current.id, 'archerBarracks'), '需建造弓兵营'],
    ['cavalry', '骑兵', cityHasCompletedBuilding(current.id, 'cavalryBarracks'), '需建造骑兵营'],
  ];
  const clampAmount = (input, notify) => {
    const city = cityList().find((item) => item.id === current.id) || current;
    const rule = recruitRule();
    const max = rule ? maxAffordableRecruits(city, rule) : 0;
    if (!input) return max;
    input.max = String(max);
    const digits = input.value.replace(/[^\d]/g, '');
    if (digits === '') {
      if (input.value !== '') input.value = '';
      return max;
    }
    const qty = Number(digits);
    if (qty > max) {
      input.value = String(max);
      if (notify) {
        const payLabel = RECRUIT_PAY_LABELS[rule && rule.payKind] || '资源';
        setManageModalNote(mask, max < 1 ? `这座城的${payLabel}不够招兵。` : `最多招 ${max} 兵。`, false);
      }
    } else if (input.value !== digits) {
      input.value = digits;
    }
    return max;
  };
  for (const [unitType, label, enabled, lockText] of kindDefs) {
    const kindCard = document.createElement('article');
    kindCard.className = 'recruit-kind-card';
    kindCard.dataset.unit = unitType;
    if (!enabled) kindCard.classList.add('is-locked');
    const kindHead = document.createElement('div');
    kindHead.className = 'recruit-kind-head';
    const name = document.createElement('strong');
    name.textContent = label;
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.dataset.recruitKind = unitType;
    ok.disabled = !enabled || !product;
    ok.textContent = '确定';
    if (unitType === 'infantry') ok.dataset.recruitConfirm = '';
    const lock = document.createElement('span');
    lock.className = 'recruit-kind-lock';
    lock.hidden = enabled;
    lock.textContent = lockText;
    const cost = document.createElement('span');
    cost.className = 'recruit-kind-cost';
    paintRecruitCost(cost, product, enabled);
    const amountLabel = document.createElement('label');
    amountLabel.className = 'recruit-amount';
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '1';
    amount.step = '1';
    amount.value = '1';
    amount.placeholder = '数量';
    amount.setAttribute('aria-label', `${label}招兵数量`);
    amount.disabled = !enabled;
    amountLabel.append(amount);
    kindHead.append(name, lock, cost, amountLabel, ok);
    amount.addEventListener('input', () => clampAmount(amount, true));
    amount.addEventListener('blur', () => clampAmount(amount, false));
    const progressBox = document.createElement('div');
    progressBox.className = 'recruit-job-progress';
    progressBox.dataset.recruitProgress = unitType;
    progressBox.hidden = true;
    const progressHead = document.createElement('div');
    progressHead.className = 'recruit-progress-head';
    const progressMeta = document.createElement('div');
    progressMeta.className = 'pp-task-meta';
    const progressBoost = recruitBoostLine();
    progressHead.append(progressMeta, progressBoost);
    const progressBar = document.createElement('div');
    progressBar.className = 'pp-task-progress';
    const progressFill = document.createElement('span');
    progressBar.append(progressFill);
    progressBox.append(progressHead, progressBar);
    ok.addEventListener('click', () => {
      const city = cityList().find((item) => item.id === current.id) || current;
      const job = recruitJobOfType(city, unitType);
      setManageModalNote(mask, '', true);
      if (job) {
        ok.disabled = true;
        net.send({ t: 'cancel-recruit', cityId: current.id, unitType });
        return;
      }
      const oneShot = once.checked;
      const affordable = oneShot ? clampAmount(amount, false) : 0;
      const qty = Math.floor(Number(amount.value));
      if (oneShot && (!Number.isFinite(qty) || qty < 1)) {
        const rule = recruitRule();
        const payLabel = RECRUIT_PAY_LABELS[rule && rule.payKind] || '资源';
        setManageModalNote(mask, affordable < 1 ? `这座城的${payLabel}不够招兵。` : '招兵数量至少为 1。', false);
        return;
      }
      ok.disabled = true;
      net.send({
        t: 'recruit-troops',
        cityId: current.id,
        continuous: !oneShot,
        qty: oneShot ? qty : 0,
        unitType,
      });
    });
    kindCard.append(kindHead, progressBox);
    kinds.append(kindCard);
  }
  const syncMode = () => paintRecruitProgress(current);
  continuous.addEventListener('change', syncMode);
  once.addEventListener('change', syncMode);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '关闭';
  cancel.addEventListener('click', () => closeRecruitModal());
  actions.append(cancel);
  body.append(modeBox, kinds);
  card.append(head, body, actions);
  mask.append(card);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) closeRecruitModal();
  });
  presentManageModal(mask, 'recruit');
  recruitModalMask = mask;
  paintRecruitProgress(current);
}

function transportTaskRatio(task) {
  if (!task || task.status === 'done') return 1;
  const cycle = Math.max(0, Number(task.cycleMs) || 0);
  if (cycle <= 0) return task.status === 'running' ? 1 : 0;
  if (task.status === 'paused' || task.status === 'waiting') {
    const remain = Math.max(0, Number(task.pausedRemainingMs) || 0);
    return Math.min(1, Math.max(0, (cycle - remain) / cycle));
  }
  const start = Number(task.startedAt) || 0;
  const end = Number(task.finishAt) || start;
  const span = end - start;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (serverNowMs() - start) / span));
}

function transportAmountCap(input) {
  return Math.max(0, Math.floor(Number(input && input.max) || 0));
}

function transportAmountValue(input) {
  if (!input || input.value === '') return 0;
  const amount = Math.floor(Number(input.value));
  return Number.isFinite(amount) ? amount : 0;
}

function setTransportAmount(input, value) {
  if (!input) return;
  const cap = transportAmountCap(input);
  let amount = Math.floor(Number(value));
  if (!Number.isFinite(amount) || amount < 0) amount = 0;
  if (amount > cap) amount = cap;
  input.value = String(amount);
  syncTransportAmountButtons(input);
}

function bumpTransportAmount(input, delta) {
  setTransportAmount(input, transportAmountValue(input) + delta);
}

function fillTransportAmount(input, mode) {
  const cap = transportAmountCap(input);
  setTransportAmount(input, mode === 'half' ? Math.floor(cap / 2) : cap);
}

function syncTransportAmountButtons(input) {
  const field = input && input.closest('.transport-task-resource');
  if (!field) return;
  const cap = transportAmountCap(input);
  const amount = Math.max(0, Math.min(cap, transportAmountValue(input)));
  const minus = field.querySelector('.transport-amount-step[data-dir="-"]');
  const plus = field.querySelector('.transport-amount-step[data-dir="+"]');
  if (minus) minus.disabled = amount <= 0;
  if (plus) plus.disabled = amount >= cap;
  for (const button of field.querySelectorAll('.transport-amount-fill')) {
    button.disabled = cap <= 0;
  }
}

function clampTransportAmount(input) {
  const cap = transportAmountCap(input);
  if (input.value === '') {
    syncTransportAmountButtons(input);
    return;
  }
  let amount = Math.floor(Number(input.value));
  if (!Number.isFinite(amount) || amount < 0) amount = 0;
  if (amount > cap) amount = cap;
  const next = String(amount);
  if (input.value !== next) input.value = next;
  syncTransportAmountButtons(input);
}

function refreshTransportAmountCaps(city) {
  const mask = document.getElementById('transportTaskMask');
  if (!mask || !city) return;
  const resources = city.resources || {};
  const inside = cityCardTroopCounts(city).inside;
  for (const input of mask.querySelectorAll('input[data-kind]')) {
    const kind = input.dataset.kind;
    let cap = 0;
    if (kind === 'money' || kind === 'food') cap = Math.floor(Number(resources[kind]) || 0);
    else if (kind === 'troops') cap = Math.floor(Number(inside[input.dataset.unit]) || 0);
    else if (kind === 'decoys') cap = cityDecoyStock(city);
    cap = Math.max(0, cap);
    input.max = String(cap);
    const label = (input.getAttribute('aria-label') || '').replace(/数量$/, '');
    input.title = `这座城可运出的${label} ${cap}`;
    const field = input.closest('.transport-task-resource');
    const have = field && field.querySelector('.transport-amount-have');
    if (have) {
      have.textContent = String(cap);
      have.title = `可运出 ${cap}`;
    }
    clampTransportAmount(input);
    syncTransportAmountButtons(input);
  }
}

function transportTaskLoadsText(task) {
  return (Array.isArray(task.loads) ? task.loads : [])
    .map((load) => {
      const label = load.kind === 'troops' && load.unitType
        ? marchKindLabel(load.unitType)
        : (TRANSPORT_KIND_LABELS[load.kind] || load.kind);
      return `${label} ${load.amount}`;
    })
    .join('、');
}

function transportTaskSignature(tasks) {
  return tasks.map((task) => [
    task.id,
    task.status,
    task.periodic ? '1' : '0',
    task.sourceCityName || '',
    task.targetCityName || '',
    transportTaskLoadsText(task),
    task.note || '',
    task.trade ? 'trade' : '',
    task.fromName || '',
    task.toName || '',
    task.giveText || '',
    task.wantText || '',
  ].join('\u0001')).join('\u0002');
}

/** 只在按下的瞬间跳过整表重建，避免按钮被换掉、这次点击丢失。松手后按钮仍会保持焦点，不能据此一直挡住刷新。 */
function taskActionPressed() {
  return !!document.querySelector('.pp-task-actions button:active');
}

function taskCityName(cityId) {
  const city = cityList().find((item) => item && item.id === cityId);
  return (city && city.name) || '';
}

function taskCityMatch(cityIds) {
  if (!taskCityFilter) return true;
  return cityIds.some((id) => id && id === taskCityFilter);
}

function taskKindMatch(kind) {
  return taskKindFilter === kind;
}

function paintTaskTabs() {
  const root = refs.taskPanel;
  if (!root) return;
  for (const button of root.querySelectorAll('[data-task-tab]')) {
    const on = button.dataset.taskTab === taskKindFilter;
    button.classList.toggle('active', on);
    button.setAttribute('aria-selected', on ? 'true' : 'false');
  }
}

function taskEmptyText(kind, hasKind) {
  if (hasKind) return '没有符合条件的任务';
  const tab = TASK_TABS.find((item) => item.id === kind);
  return tab ? tab.empty : '暂无任务';
}

function buildTaskList() {
  return (Array.isArray(myBuildings.pending) ? myBuildings.pending : [])
    .filter((item) => item && (item.key || item.id))
    .map((item) => ({
      id: String(item.key || item.id),
      key: item.key || item.id,
      name: item.name || '建筑',
      cityId: String(item.cityId || buildingCityId(item)),
      cityName: taskCityName(item.cityId || buildingCityId(item)),
      startedAt: Number(item.startedAt) || 0,
      finishAt: Number(item.finishAt) || 0,
    }));
}

function capitalTaskList() {
  const move = me.capitalMove;
  if (!move || !move.cityId) return [];
  return [{
    id: String(move.cityId),
    cityId: String(move.cityId),
    cityName: move.cityName || taskCityName(move.cityId),
    startedAt: Number(move.startedAt) || 0,
    finishAt: Number(move.finishAt) || 0,
  }];
}

function timedTaskRatio(startedAt, finishAt) {
  const start = Number(startedAt) || 0;
  const end = Number(finishAt) || start;
  const span = end - start;
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (serverNowMs() - start) / span));
}

function syncTaskFilters() {
  const citySelect = refs.ppTaskCity;
  if (citySelect) {
    const cities = cityList().filter((city) => city && city.id);
    const signature = cities.map((city) => `${city.id}\u0001${city.name || ''}`).join('\u0002');
    if (citySelect.dataset.cities !== signature) {
      const current = taskCityFilter;
      citySelect.replaceChildren();
      const all = document.createElement('option');
      all.value = '';
      all.textContent = '全部';
      citySelect.append(all);
      for (const city of cities) {
        const option = document.createElement('option');
        option.value = city.id;
        option.textContent = city.name || '城池';
        citySelect.append(option);
      }
      citySelect.dataset.cities = signature;
      citySelect.value = cities.some((city) => city.id === current) ? current : '';
      taskCityFilter = citySelect.value;
    }
  }
  paintTaskTabs();
}

/** 进程里的运输：自己发出的，以及别人运进自己城池的。 */
function taskTransportRows() {
  const seen = new Set();
  const rows = [];
  for (const task of transportTasks) {
    if (!task || seen.has(task.id)) continue;
    seen.add(task.id);
    rows.push(task);
  }
  for (const task of incomingTransportTasks) {
    if (!task || task.trade || seen.has(task.id)) continue;
    if (task.status === 'done' && task.periodic !== true) continue;
    seen.add(task.id);
    rows.push(task);
  }
  return rows;
}

function taskListSignature() {
  const recruit = recruitTaskList().map((job) => [
    job.cityId,
    job.unitType || 'infantry',
    job.continuous ? '1' : '0',
    job.total,
    job.done,
    job.waitingPay ? '1' : '0',
    job.cityName || '',
  ].join('\u0001')).join('\u0002');
  const builds = buildTaskList().map((item) => [
    item.id,
    item.cityId,
    item.cityName,
    item.name,
  ].join('\u0001')).join('\u0002');
  const capital = capitalTaskList().map((item) => [
    item.id,
    item.cityName,
    item.finishAt,
  ].join('\u0001')).join('\u0002');
  return [
    taskCityFilter,
    taskKindFilter,
    transportTaskSignature(taskTransportRows()),
    recruit,
    builds,
    capital,
  ].join('\u0003');
}

function paintTaskProgress(list) {
  for (const card of list.querySelectorAll('.pp-task-card')) {
    const fill = card.querySelector('.pp-task-progress > span');
    const meta = card.querySelector('.pp-task-meta');
    if (card.dataset.kind === 'recruit') {
      const job = recruitTaskList().find((item) => `${item.cityId}:${item.unitType || 'infantry'}` === card.dataset.id);
      if (!job) continue;
      const view = recruitJobView(job);
      if (fill) fill.style.width = `${Math.round(view.ratio * 100)}%`;
      if (meta && meta.textContent !== view.text) meta.textContent = view.text;
      paintRecruitBoost(card.querySelector('.recruit-boost-line'), card.querySelector('.pp-task-progress'));
      continue;
    }
    if (card.dataset.kind === 'build') {
      const item = buildTaskList().find((row) => row.id === card.dataset.id);
      if (!item) continue;
      const ratio = timedTaskRatio(item.startedAt, item.finishAt);
      if (fill) fill.style.width = `${Math.round(ratio * 100)}%`;
      if (meta) meta.textContent = `建造中 · ${Math.round(ratio * 100)}%`;
      continue;
    }
    if (card.dataset.kind === 'capital') {
      const item = capitalTaskList().find((row) => row.id === card.dataset.id);
      if (!item) continue;
      const ratio = timedTaskRatio(item.startedAt, item.finishAt);
      if (fill) fill.style.width = `${Math.round(ratio * 100)}%`;
      if (meta) meta.textContent = `迁都中 · ${Math.round(ratio * 100)}%`;
      continue;
    }
    const task = transportTasks.find((item) => item.id === card.dataset.id)
      || incomingTransportTasks.find((item) => item.id === card.dataset.id);
    if (!task) continue;
    const ratio = transportTaskRatio(task);
    if (fill) fill.style.width = `${Math.round(ratio * 100)}%`;
    const progressLabel = card.querySelector('.pp-task-progress-label');
    if (progressLabel) progressLabel.textContent = transportTaskLoadsText(task);
    if (!meta) continue;
    if (task.trade) {
      const remain = Math.max(0, Math.ceil((Number(task.finishAt) - serverNowMs()) / 1000));
      meta.textContent = `${task.fromName} 交易给 ${task.toName}：${task.giveText}；${task.toName} 交易给 ${task.fromName}：${task.wantText} · 剩余 ${remain} 秒`;
      continue;
    }
    const status = task.status === 'paused'
      ? '已暂停'
      : task.status === 'waiting'
        ? '资源不足'
        : task.status === 'done'
          ? '已完成'
          : '运输中';
    const period = task.periodic ? '周期' : '一次';
    meta.textContent = `${transportTaskLoadsText(task)} · ${period} · ${status} · ${Math.round(ratio * 100)}%`;
  }
}

/** 这一局里已经弹过红提醒的任务。恢复或取消后从这里去掉，再次卡住会再提醒。 */
const announcedStallIds = new Set();

/** 资源不够、倒计时停住的运输，以及费用不够、招兵停住的任务。 */
function stalledTaskAlerts() {
  const rows = [];
  for (const task of transportTasks) {
    if (!task || task.status !== 'waiting') continue;
    const route = `${task.sourceCityName || '出发地'}到${task.targetCityName || '目的地'}`;
    rows.push({
      id: `transport:${task.id}`,
      text: task.note || `${route}的运输任务无法继续`,
    });
  }
  for (const job of recruitTaskList()) {
    if (!job || !job.waitingPay) continue;
    const payLabel = RECRUIT_PAY_LABELS[job.payKind] || '钱';
    rows.push({
      id: `recruit:${job.cityId}:${job.unitType || 'infantry'}`,
      tone: 'warn',
      text: `「${job.cityName || '本城'}」${payLabel}费用不足招兵`,
    });
  }
  return rows;
}

function syncTaskAlertBadge(announce = true) {
  const taskBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="tasks"]');
  const stalled = stalledTaskAlerts();
  const live = new Set(stalled.map((row) => row.id));
  for (const id of announcedStallIds) {
    if (!live.has(id)) announcedStallIds.delete(id);
  }
  if (announce && hasEnteredGame()) {
    const fresh = stalled.filter((row) => !announcedStallIds.has(row.id));
    for (const row of fresh) announcedStallIds.add(row.id);
    const recruitFresh = fresh.filter((row) => row.tone === 'warn');
    const otherFresh = fresh.filter((row) => row.tone !== 'warn');
    for (const row of recruitFresh) showGameToast(row.text, 'warn', 'warn');
    if (otherFresh.length) showGameToast(otherFresh.map((row) => row.text).join('；'), 'danger', 'warn');
  }
  if (!taskBtn) return;
  let badge = taskBtn.querySelector('.ops-task-badge');
  if (!badge) {
    badge = document.createElement('span');
    badge.className = 'ops-task-badge';
    badge.hidden = true;
    taskBtn.append(badge);
  }
  const count = stalled.length;
  badge.hidden = count <= 0;
  badge.textContent = count > 99 ? '99+' : String(count);
  if (count > 0) taskBtn.setAttribute('aria-description', `${count} 个任务无法继续`);
  else taskBtn.removeAttribute('aria-description');
}

function renderTransportTasks(announce = true) {
  const list = refs.ppTaskList;
  syncTaskAlertBadge(announce);
  if (!list) return;
  syncTaskFilters();
  const recruits = recruitTaskList().filter((job) => taskKindMatch('recruit') && taskCityMatch([job.cityId]));
  const transportRows = taskTransportRows();
  const transports = transportRows.filter((task) => taskKindMatch('transport') && (task.trade || taskCityMatch([task.sourceCityId, task.targetCityId])));
  const builds = buildTaskList().filter((item) => taskKindMatch('build') && taskCityMatch([item.cityId]));
  const capitals = capitalTaskList().filter((item) => taskKindMatch('capital') && taskCityMatch([item.cityId]));
  const kindCount = {
    transport: transportRows.filter((task) => !task.trade).length,
    recruit: recruitTaskList().length,
    build: buildTaskList().length,
    capital: capitalTaskList().length,
  };
  const signature = taskListSignature();
  if (list.dataset.tasks === signature || taskActionPressed()) {
    paintTaskProgress(list);
    return;
  }
  list.dataset.tasks = signature;
  list.replaceChildren();
  if (!transports.length && !recruits.length && !builds.length && !capitals.length) {
    const empty = document.createElement('li');
    empty.className = 'pp-empty';
    empty.textContent = taskEmptyText(taskKindFilter, kindCount[taskKindFilter] > 0);
    list.append(empty);
    return;
  }
  for (const task of transports) {
    const card = document.createElement('li');
    card.className = 'pp-task-card';
    card.dataset.kind = 'transport';
    card.dataset.id = task.id;
    const title = document.createElement('strong');
    const incomingOnly = !task.trade && !transportTasks.some((item) => item && item.id === task.id);
    const fromName = incomingOnly && task.ownerName ? `${task.ownerName} ` : '';
    title.textContent = task.trade
      ? '交易'
      : `${fromName}${task.sourceCityName || '出发地'} → ${task.targetCityName || '目的地'}`;
    const meta = document.createElement('div');
    meta.className = 'pp-task-meta';
    const bar = document.createElement('div');
    bar.className = 'pp-task-progress';
    const fill = document.createElement('span');
    bar.append(fill);
    card.append(title, meta, bar);
    if (task.note) {
      const note = document.createElement('div');
      note.className = 'pp-task-note';
      note.textContent = task.note;
      card.append(note);
    }
    if (task.trade || incomingOnly) {
      list.append(card);
      continue;
    }
    const actions = document.createElement('div');
    actions.className = 'pp-task-actions';
    const pause = document.createElement('button');
    pause.type = 'button';
    pause.textContent = task.status === 'paused' ? '继续' : '暂停';
    pause.disabled = task.status === 'done' || task.status === 'waiting';
    pause.addEventListener('click', () => {
      const current = transportTasks.find((item) => item.id === task.id) || task;
      net.send({
        t: current.status === 'paused' ? 'transport-task-resume' : 'transport-task-pause',
        id: task.id,
      });
    });
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      net.send({ t: 'transport-task-cancel', id: task.id });
    });
    actions.append(pause, cancel);
    card.append(actions);
    list.append(card);
  }
  for (const job of recruits) {
    const card = document.createElement('li');
    card.className = 'pp-task-card';
    card.dataset.kind = 'recruit';
    card.dataset.id = `${job.cityId}:${job.unitType || 'infantry'}`;
    const title = document.createElement('strong');
    title.textContent = `${job.cityName || '城池'} ${marchKindLabel(job.unitType)}招兵`;
    const meta = document.createElement('div');
    meta.className = 'pp-task-meta';
    const boost = recruitBoostLine();
    const bar = document.createElement('div');
    bar.className = 'pp-task-progress';
    const fill = document.createElement('span');
    bar.append(fill);
    const actions = document.createElement('div');
    actions.className = 'pp-task-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      net.send({ t: 'cancel-recruit', cityId: job.cityId, unitType: job.unitType || 'infantry' });
    });
    actions.append(cancel);
    card.append(title, meta, boost, bar, actions);
    list.append(card);
  }
  for (const item of builds) {
    const card = document.createElement('li');
    card.className = 'pp-task-card';
    card.dataset.kind = 'build';
    card.dataset.id = item.id;
    const title = document.createElement('strong');
    title.textContent = `${item.cityName || '城池'} 建造 ${item.name}`;
    const meta = document.createElement('div');
    meta.className = 'pp-task-meta';
    const bar = document.createElement('div');
    bar.className = 'pp-task-progress';
    const fill = document.createElement('span');
    bar.append(fill);
    const actions = document.createElement('div');
    actions.className = 'pp-task-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = '取消';
    cancel.addEventListener('click', () => {
      net.send({ t: 'cancel-build', key: item.key });
    });
    actions.append(cancel);
    card.append(title, meta, bar, actions);
    list.append(card);
  }
  for (const item of capitals) {
    const card = document.createElement('li');
    card.className = 'pp-task-card';
    card.dataset.kind = 'capital';
    card.dataset.id = item.id;
    const title = document.createElement('strong');
    title.textContent = `迁都到 ${item.cityName || '城池'}`;
    const meta = document.createElement('div');
    meta.className = 'pp-task-meta';
    const bar = document.createElement('div');
    bar.className = 'pp-task-progress';
    const fill = document.createElement('span');
    bar.append(fill);
    card.append(title, meta, bar);
    list.append(card);
  }
  paintTaskProgress(list);
}

/** 招兵支付类型的显示名 */
const RECRUIT_PAY_LABELS = { money: '钱', food: '粮', troops: '兵', premium: '元宝', honor: '荣誉' };

/** 招兵配置：来自游戏规则（后台「游戏规则」的「招兵配置」），不再是商店商品 */
function recruitRule() {
  const cfg = lobby.config;
  if (!cfg) return null;
  return {
    payKind: cfg.recruitPayKind || 'money',
    price: Math.max(1, Math.round(numberOrZero(cfg.recruitPrice) || 1)),
  };
}

/** 这座城用来付招兵的库存。元宝记在账号上，其余用这座城自己的钱粮兵。 */
function cityRecruitBalance(city, payKind) {
  if (payKind === 'premium') return Math.max(0, Math.floor(numberOrZero(myPremium.value)));
  const stock = city && city.resources ? city.resources[payKind] : 0;
  return Math.max(0, Math.floor(numberOrZero(stock)));
}

/** 按每人价格算出这座城当前资源最多能招多少兵。 */
function maxAffordableRecruits(city, product) {
  if (!product) return 0;
  const price = Math.max(1, Math.round(numberOrZero(product.price) || 1));
  return Math.floor(cityRecruitBalance(city, product.payKind || 'money') / price);
}

/** 招兵间隔天数：主公军事只作用在主城。副城用规则天数。 */
function recruitCooldownDays() {
  const base = Math.max(0, Math.round(numberOrZero(lobby.config && lobby.config.recruitCooldownDays)));
  if (base <= 0) return 0;
  const city = selectedCity();
  if (!city || city.isMain !== true) return base;
  const row = roundRoster.players.find((item) => item && item.id === me.id);
  const military = Math.round(Number(row && row.lord && row.lord.military));
  if (!Number.isFinite(military)) return base;
  const rawPercent = lobby.config && lobby.config.traitMilitaryPercent;
  const perPoint = rawPercent === undefined || rawPercent === null || rawPercent === ''
    ? 1
    : Math.max(0, Math.min(100, Math.round(Number(rawPercent)) || 0));
  const factor = Math.max(0, 1 - (military - 10) * perPoint / 100);
  return base * factor;
}

/** 当前游戏内天数（随对局时钟 / 资源同步更新） */
function gameDayValue() {
  return Math.max(0, Number(roundClock.day) || 0);
}

function serverNowMs() {
  return Date.now() + (Number(roundClock.serverOffsetMs) || 0);
}

/** 当前这一个兵的倒计时进度，0 到 1。费用不够时停在服务端记下的位置。 */
function recruitBoostActive() {
  return numberOrZero(myRecruitBoost.until) > serverNowMs();
}

function recruitBoostPercent() {
  const n = Math.round(Number(myRecruitBoost.percent) || 0);
  return n > 0 ? n : 20;
}

function recruitBoostLine() {
  const line = document.createElement('div');
  line.className = 'recruit-boost-line';
  line.hidden = true;
  const icon = document.createElement('span');
  icon.className = 'recruit-boost-icon';
  icon.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6.5 11 12 3 17.5V6.5Z"/><path d="M12 6.5 20 12 12 17.5V6.5Z"/></svg>';
  const text = document.createElement('span');
  text.className = 'recruit-boost-text';
  line.append(icon, text);
  return line;
}

function paintRecruitBoost(line, bar) {
  const on = recruitBoostActive();
  if (line) {
    line.hidden = !on;
    const text = line.querySelector('.recruit-boost-text');
    const label = `加速 ${recruitBoostPercent()}%`;
    if (text && text.textContent !== label) text.textContent = label;
  }
  if (bar) bar.classList.toggle('is-boosted', on);
}

function recruitSoldierRatio(job) {
  if (!job) return 0;
  const start = Number(job.startedAt) || 0;
  const end = Number(job.finishAt) || 0;
  const span = end - start;
  if (job.waitingPay) {
    const remain = Math.max(0, Number(job.pausedRemainingMs) || 0);
    if (span <= 0) return remain <= 0 ? 1 : 0;
    return Math.min(1, Math.max(0, (span - remain) / span));
  }
  if (span <= 0) return 1;
  return Math.min(1, Math.max(0, (serverNowMs() - start) / span));
}

/** 招兵进度文案和当前这一个兵的比例，任务列表和招兵页共用。 */
function recruitJobView(job) {
  const ratio = recruitSoldierRatio(job);
  const mode = job.continuous ? '持续' : `单次 ${job.done}/${job.total}`;
  const status = job.waitingPay ? '费用不足' : '招兵中';
  const count = job.continuous ? `已招 ${job.done}` : '';
  return {
    ratio,
    text: [mode, count, status, `${Math.round(ratio * 100)}%`].filter(Boolean).join(' · '),
  };
}

function paintRecruitProgress(city) {
  const mask = document.getElementById('recruitModalMask');
  if (!mask) return;
  const fresh = cityList().find((item) => item && city && item.id === city.id) || city;
  const once = mask.querySelector('input[name="recruitMode"][value="once"]');
  const oneShot = !!(once && once.checked);
  for (const card of mask.querySelectorAll('.recruit-kind-card')) {
    const unitType = card.dataset.unit || 'infantry';
    const job = recruitJobOfType(fresh, unitType);
    const box = card.querySelector('.recruit-job-progress');
    const amount = card.querySelector('.recruit-amount');
    const input = amount && amount.querySelector('input');
    const button = card.querySelector('[data-recruit-kind]');
    const product = recruitRule();
    const open = !!product;
    const unlocked = recruitKindUnlocked(fresh && fresh.id, unitType);
    card.classList.toggle('is-locked', !unlocked);
    const lock = card.querySelector('.recruit-kind-lock');
    if (lock) lock.hidden = unlocked;
    paintRecruitCost(card.querySelector('.recruit-kind-cost'), product, unlocked);
    if (amount) amount.hidden = !oneShot;
    if (input) {
      input.disabled = !unlocked || !!job || !open;
      const rule = recruitRule();
      const max = rule ? maxAffordableRecruits(fresh, rule) : 0;
      input.max = String(max);
      const digits = input.value.replace(/[^\d]/g, '');
      if (digits !== '' && Number(digits) > max) input.value = String(max);
    }
    if (button) {
      button.disabled = !job && (!unlocked || !open);
      button.textContent = job ? (job.continuous ? '取消持续招兵' : '取消招兵') : '确定';
    }
    if (!box) continue;
    if (!job) {
      box.hidden = true;
      continue;
    }
    box.hidden = false;
    const view = recruitJobView(job);
    const meta = box.querySelector('.pp-task-meta');
    const fill = box.querySelector('.pp-task-progress > span');
    if (meta && meta.textContent !== view.text) meta.textContent = view.text;
    if (fill) fill.style.width = `${Math.round(view.ratio * 100)}%`;
    paintRecruitBoost(box.querySelector('.recruit-boost-line'), box.querySelector('.pp-task-progress'));
  }
}

function recruitJobAlive(job) {
  if (!job) return false;
  if (job.continuous === true) return true;
  return Number(job.total) > Number(job.done);
}

function recruitJobsOf(city) {
  if (!city) return [];
  const rows = Array.isArray(city.recruits) ? city.recruits : (city.recruit ? [city.recruit] : []);
  return rows.filter(recruitJobAlive);
}

function recruitJobOfType(city, unitType) {
  return recruitJobsOf(city).find((job) => (job.unitType || 'infantry') === unitType) || null;
}

function applyRecruitResult(city, msg) {
  const unitType = msg.unitType || 'infantry';
  const alive = msg.cancelled !== true && (msg.continuous === true || Number(msg.total) > Number(msg.done));
  const kept = recruitJobsOf(city).filter((job) => (job.unitType || 'infantry') !== unitType);
  if (alive) {
    kept.push({
      continuous: msg.continuous === true,
      total: Number(msg.total) || 0,
      done: Number(msg.done) || 0,
      startedAt: Number(msg.startedAt) || 0,
      finishAt: Number(msg.finishAt) || 0,
      waitingPay: msg.waitingPay === true,
      pausedRemainingMs: Number(msg.pausedRemainingMs) || 0,
      cityId: msg.cityId,
      cityName: msg.cityName || city.name || '',
      unitType,
    });
  }
  city.recruits = kept;
  city.recruit = kept.length ? kept[kept.length - 1] : null;
}

function activeRecruitJob(selected) {
  const jobs = recruitJobsOf(selected);
  return jobs.length ? jobs[jobs.length - 1] : null;
}

function recruitTaskList() {
  return cityList().flatMap((city) => recruitJobsOf(city).map((job) => ({
    ...job,
    cityId: job.cityId || city.id,
    cityName: job.cityName || city.name || '城池',
    unitType: job.unitType || 'infantry',
  })));
}

let recruitFanRaf = 0;

/** 这一帧扇形该转到的角度：按当前这个兵已经走过的时间线性插值 */
function recruitFanDeg(job) {
  return Math.max(2, Math.min(360, recruitSoldierRatio(job) * 360));
}

function stopRecruitFan() {
  if (!recruitFanRaf) return;
  cancelAnimationFrame(recruitFanRaf);
  recruitFanRaf = 0;
}

/** 招兵进行中每帧重算扇形，避免 200 毫秒才跳一大块 */
function stepRecruitFan() {
  recruitFanRaf = 0;
  if (!cityPanelOpen()) return;
  const city = cityList().find((item) => item.id === selectedCityId) || null;
  const job = activeRecruitJob(city);
  const fan = refs.ppRecruitCd;
  if (!job || !fan || fan.hidden) return;
  fan.style.setProperty('--pp-cd-deg', `${recruitFanDeg(job).toFixed(1)}deg`);
  recruitFanRaf = requestAnimationFrame(stepRecruitFan);
}

function kickRecruitFan() {
  if (recruitFanRaf) return;
  if (!cityPanelOpen()) return;
  recruitFanRaf = requestAnimationFrame(stepRecruitFan);
}

/** 招兵按钮上的扇形：只表示当前这一个兵走了多少 */
function renderRecruitFan(job) {
  const fan = refs.ppRecruitCd;
  const btn = refs.ppRecruitBtn;
  if (!fan) return;
  if (!job) {
    stopRecruitFan();
    fan.hidden = true;
    if (btn) btn.classList.remove('is-recruiting');
    return;
  }
  fan.hidden = false;
  fan.style.setProperty('--pp-cd-deg', `${recruitFanDeg(job).toFixed(1)}deg`);
  const label = job.waitingPay
    ? `招兵进度 ${job.done}/${job.total}，费用不足已暂停`
    : `招兵进度 ${job.done}/${job.total}`;
  fan.title = label;
  fan.setAttribute('aria-label', label);
  if (btn) btn.classList.add('is-recruiting');
  if (job.waitingPay) stopRecruitFan();
  else kickRecruitFan();
}

/** 当前城池的招兵冷却剩余天数（0 = 可以招兵）；冷却结束天数由服务端下发 */
function recruitCooldownLeft(selected) {
  if (!selected) return 0;
  const until = Math.max(
    numberOrZero(selected.recruitCooldownUntilDay),
    numberOrZero(recruitCooldownUntilByCity.get(selected.id)),
  );
  if (!until) return 0;
  return Math.max(0, until - gameDayValue());
}

/**
 * 招兵：只作用于当前选中的城池。结算货币和每人价格来自「游戏规则」，
 * 招到的兵由服务端直接写进这座城自己的库存账本。
 */
function renderRecruit(selected) {
  const rateEl = refs.ppRecruitRate;
  const amountEl = refs.ppRecruitAmount;
  const btn = refs.ppRecruitBtn;
  const hint = refs.ppRecruitHint;
  const product = recruitRule();

  const setLabel = (text) => {
    if (refs.ppRecruitLabel) refs.ppRecruitLabel.textContent = text;
    else if (btn) btn.textContent = text;
  };
  if (!product) {
    recruitCooldownShownLeft = 0;
    renderRecruitFan(null);
    if (rateEl) rateEl.textContent = '—';
    setLabel('招兵');
    if (btn) btn.disabled = true;
    if (amountEl) amountEl.disabled = false;
    if (hint) hint.textContent = '还没收到本局招兵配置（后台「游戏规则」的「招兵配置」里设置）。';
    return;
  }

  const price = Math.max(1, Math.round(numberOrZero(product.price) || 1));
  const payKind = product.payKind || 'premium';
  const payLabel = RECRUIT_PAY_LABELS[payKind] || '元宝';
  if (rateEl) rateEl.textContent = `${price}${payLabel}/人`;
  if (selected && selected.isVassal) {
    recruitCooldownShownLeft = 0;
    renderRecruitFan(null);
    setLabel('招兵');
    if (btn) btn.disabled = true;
    if (amountEl) amountEl.disabled = false;
    if (hint) hint.textContent = `「${selected.name || '该城'}」是 ${selected.ownerName || '附庸'} 的城池，由附庸自己招兵。`;
    return;
  }

  const want = Math.floor(numberOrZero(amountEl ? amountEl.value : 0));
  const balance = payKind === 'premium'
    ? numberOrZero(myPremium.value)
    : numberOrZero(selected && selected.resources ? selected.resources[payKind] : 0);
  const job = activeRecruitJob(selected);
  const oneCost = price;
  renderRecruitFan(job);

  if (amountEl) amountEl.disabled = !!job;
  if (btn) {
    if (job) {
      const remain = Math.max(0, Number(job.total) - Number(job.done));
      setLabel(`${remain} / ${job.total}`);
    } else if (recruitBusy) setLabel('招兵中…');
    else setLabel('招兵');
    btn.disabled = recruitBusy || !selected || (!job && want < 1);
  }
  if (!hint) return;
  if (!selected) {
    hint.textContent = '先在上方选择一座城池，招兵只作用于当前城池。';
    return;
  }
  if (job) {
    hint.textContent = job.waitingPay
      ? `招兵进度 ${job.done}/${job.total} 已暂停，${payLabel}不够支付下一个兵。凑够后先扣费再继续。再点按钮取消一个未招的兵。`
      : `招兵进度 ${job.done}/${job.total}。这个兵的费用已扣，倒计时结束 +1 兵。再点按钮取消一个未招的兵。`;
    return;
  }
  if (recruitNotice) {
    hint.textContent = recruitNotice;
    return;
  }
  if (want < 1) {
    hint.textContent = '招兵数量至少为 1。';
    return;
  }
  const short = oneCost > 0 && balance < oneCost
    ? `当前 ${payLabel}不够支付 1 兵，开始后会停住，凑够后先扣费再继续。`
    : '';
  hint.textContent = `招 ${want} 兵：先扣 1 个兵的费用，再走招兵时长，结束 +1 兵（${price}${payLabel}/人）。不够扣下一个时暂停。${short}`;
}

function sendRecruit(selected) {
  const product = recruitRule();
  const amountEl = refs.ppRecruitAmount;
  const btn = refs.ppRecruitBtn;
  if (!selected || recruitBusy || !product) return;
  if (activeRecruitJob(selected)) {
    const job = activeRecruitJob(selected);
    const remain = Math.max(0, Number(job.total) - Number(job.done));
    recruitBusy = true;
    recruitNotice = '';
    if (btn) btn.disabled = true;
    if (refs.ppRecruitLabel) refs.ppRecruitLabel.textContent = `${remain} / ${job.total}`;
    net.send({ t: 'cancel-recruit', cityId: selected.id, unitType: (job && job.unitType) || 'infantry' });
    setTimeout(() => {
      if (!recruitBusy) return;
      recruitBusy = false;
      const city = cityList().find((item) => item.id === selectedCityId) || null;
      renderRecruit(city);
    }, 5000);
    return;
  }
  const count = Math.floor(Number(amountEl ? amountEl.value : 0));
  if (!Number.isFinite(count) || count < 1) {
    recruitNotice = '请填写有效的招兵数量。';
    renderRecruit(selected);
    return;
  }
  recruitBusy = true;
  recruitNotice = '';
  if (btn) btn.disabled = true;
  if (refs.ppRecruitLabel) refs.ppRecruitLabel.textContent = '招兵中…';
  if (refs.ppRecruitHint) refs.ppRecruitHint.textContent = '正在开始逐个招兵…';
  net.send({ t: 'recruit-troops', cityId: selected.id, qty: count, unitType: 'infantry' });
  // 服务端因限流/校验只回 toast 时兜底恢复按钮
  setTimeout(() => {
    if (!recruitBusy) return;
    recruitBusy = false;
    const city = cityList().find((item) => item.id === selectedCityId) || null;
    renderRecruit(city);
  }, 5000);
}

/** 资源推送后只刷新已经打开的城池面板和任务面板。任务红圈跟资源一起更新。 */
export function paintOpenCityPanels() {
  if (cityPanelOpen()) renderPlayerPanel();
  if (refs.taskPanel && !refs.taskPanel.classList.contains('hidden')) renderTransportTasks();
  else syncTaskAlertBadge();
}

function builtCardKey(item) {
  return `${item && item.name || ''}:${item && item.id || ''}:${item && item.cityId || ''}`;
}

function liveFortress(row) {
  const battle = (marchView.battles || []).find((item) => item && item.fortress && item.fortressKey === `${row.x},${row.y}`);
  if (!battle) return row;
  return {
    ...row,
    absorbLeft: battle.defenseLeft != null ? battle.defenseLeft : row.absorbLeft,
    inBattle: true,
  };
}

export function renderPlayerPanel() {
  if (!refs.playerPanel) return;
  const preview = panelCities();
  if (!selectedCityId || !preview.some((city) => city.id === selectedCityId)) {
    selectedCityId = defaultCityId(preview);
  }
  cityDetailOpen = preview.length > 0;
  syncCityViews();

  if (refs.opsAvatar) applyAvatar(refs.opsAvatar, me);
  if (refs.opsName) refs.opsName.textContent = me.name || me.id || '—';

  const cities = renderCityCards();
  const selected = cities.find((city) => city.id === selectedCityId) || null;
  if (!cities.length) {
    selectedCityId = '';
    cityDetailOpen = false;
  } else if (!selectedCityId || !cities.some((city) => city.id === selectedCityId)) {
    selectedCityId = defaultCityId(cities);
    cityDetailOpen = true;
  }
  if (manageModalCityId !== selectedCityId) {
    const kind = manageModalKind;
    const from = manageModalCityId;
    manageModalCityId = selectedCityId;
    const canRetarget = from && kind && activeView === 'detail' && selected && selected.isVassal !== true && me.deprived !== true;
    if (canRetarget) retargetManageModal(kind);
    else if (kind) closeManageModals();
  }
  syncBaseProfile(selected, cities);
  if (selected && selected.isVassal) {
    profile.buildings = vassalBuildingEntries(selected);
    profile.buildingCount = profile.buildings.length || numberOrZero(selected.buildingCount);
  }
  if (transportSourceId !== (selected ? selected.id : '')) {
    transportSourceId = selected ? selected.id : '';
    recruitNotice = '';
  }
  renderManageActions(selected);
  refreshDefenseModal(selected);
  refreshFortressModal(selected);
  refreshEstateModal('farm', selected);
  refreshEstateModal('market', selected);
  ensureBuildSubModal(selected);
  syncOutdoorBuiltEmpty();
  renderTransportTasks();
  renderRecruit(selected);
  renderCityContext(selected, cities);

  const built = (Array.isArray(profile.buildings) ? profile.buildings : []).filter((item) => item && item.built);
  if (refs.builtPager) refs.builtPager.classList.add('hidden');
  const builtEmpty = selected && selected.isVassal ? '这座附庸城池还没有已建造的建筑' : '本城还没有已建造的建筑';
  const builtCards = refs.ppBuildings ? [...refs.ppBuildings.querySelectorAll('.defense-fort-card')] : [];
  const sameBuilt = built.length > 0
    && builtCards.length === built.length
    && builtCards.every((card, index) => card.dataset.buildId === builtCardKey(built[index]) && card.dataset.bonusTip === '1');
  if (!sameBuilt) renderList(
    refs.ppBuildings,
    built,
    builtEmpty,
    (li, item) => {
    li.className = 'defense-fort-card';
    li.dataset.buildId = builtCardKey(item);
    const name = document.createElement('strong');
    name.textContent = item.name || '建筑';
    const top = document.createElement('div');
    top.className = 'defense-fort-top';
    top.append(name);
    li.append(top);
    if (!item.readOnly) {
      const remove = document.createElement('button');
      remove.type = 'button';
      remove.className = 'ghost';
      remove.textContent = '拆除';
      remove.title = '按建造中途取消的折损退款';
      remove.addEventListener('click', (event) => {
        event.stopPropagation();
        if (!item.id || remove.disabled) return;
        remove.disabled = true;
        remove.textContent = '拆除中…';
        net.send({ t: 'demolish-building', id: item.id, cityId: item.cityId || selectedCityId || '' });
        setTimeout(() => {
          if (cityPanelOpen()) renderPlayerPanel();
        }, 2000);
      });
      const actions = document.createElement('div');
      actions.className = 'defense-fort-actions';
      actions.append(remove);
      li.append(actions);
    }
    bindCardBonusTip(li, buildingCityBonusText(item.id));
  });

  syncCityView(selected);
  ensureDefaultManagePane(selected);
  paintRecruitProgress(selected);
  emitCityOpsState();
}

function setPanelOpen(open) {
  if (!refs.playerPanel) return;
  if (!open) releaseCityPanel();
  if (open) notifyPanelOpen('player');
  syncSlit(refs.playerPanel, open);
  syncCityOpButton(open);
  if (open) renderPlayerPanel();
  else emitCityOpsState();
}

/** 点击「城池」：打开时默认是管理；已打开则收回 */
export function togglePlayerPanel() {
  if (!refs.playerPanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  const open = !isSlitOpen(refs.playerPanel);
  if (open) activeView = 'detail';
  setPanelOpen(open);
}

/** 离开对局时强制收回面板 */
export function closePlayerPanel() {
  setPanelOpen(false);
}

/** 刷新招兵进度和运输任务进度 */
function tickPanelCooldowns() {
  const cityOpen = cityPanelOpen();
  const taskOpen = refs.taskPanel && !refs.taskPanel.classList.contains('hidden');
  const fortressOpen = !!document.getElementById('cityFortressMask');
  if (!cityOpen && !taskOpen && !fortressOpen) return;
  if (cityOpen) {
    const city = cityList().find((item) => item.id === selectedCityId) || null;
    renderManageActions(city);
    paintRecruitProgress(city);
    if (activeView === 'transport' && transportSubTab === 'in') renderIncomingList(city);
    if (activeView === 'transport' && transportSubTab !== 'in') renderOutgoingList(city);
  }
  if (fortressOpen) tickFortressRepairButtons();
  if (cityOpen) tickEstateRepairButtons();
  if (cityOpen && activeView === 'build' && currentBuildSubTab() === 'construct') {
    refreshOutdoorBuildCards(cityList().find((item) => item.id === selectedCityId) || null);
  }
  if (taskOpen) renderTransportTasks();
}

export function setTaskPanelOpen(open) {
  if (!refs.taskPanel) return;
  if (open) notifyPanelOpen('tasks');
  syncSlit(refs.taskPanel, open);
  const taskBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="tasks"]');
  if (taskBtn) taskBtn.classList.toggle('active', open);
  if (open) renderTransportTasks();
}

/** 点击「任务」：打开；已打开则收回 */
export function toggleTaskPanel() {
  if (!refs.taskPanel) return;
  if (refs.gameOps && refs.gameOps.classList.contains('hidden')) return;
  setTaskPanelOpen(!isSlitOpen(refs.taskPanel));
}

/** 离开对局、右键或点地图时收回进程面板 */
export function closeTaskPanel() {
  setTaskPanelOpen(false);
}

/** 上一局的运输任务只活在这份客户端缓存里，离开对局或进入下一局时丢掉 */
export function clearRoundTasks() {
  transportTasks = [];
  announcedStallIds.clear();
  if (refs.ppTaskList) delete refs.ppTaskList.dataset.tasks;
  renderTransportTasks(false);
}

/** 进入对局后按当前卡住的任务补一次红提醒。 */
export function refreshTaskAlerts() {
  syncTaskAlertBadge(true);
}

onExitGame(clearRoundTasks);

const CITY_OFFICES = [
  { id: 'taishou', name: '太守', stats: ['politics', 'commerce', 'military'] },
  { id: 'sinong', name: '司农', stats: ['politics'] },
  { id: 'sishang', name: '司商', stats: ['commerce'] },
  { id: 'xiaowei', name: '校尉', stats: ['military'] },
];

const OFFICE_STATS = [
  { key: 'politics', label: '政', effect: '粮', configKey: 'traitPoliticsPercent', upkeep: false },
  { key: 'commerce', label: '商', effect: '钱', configKey: 'traitCommercePercent', upkeep: false },
  { key: 'military', label: '军', effect: '粮耗', configKey: 'traitMilitaryPercent', upkeep: true },
];

function traitBonusPercent(stat, configKey) {
  const raw = lobby.config && lobby.config[configKey];
  const pct = Math.max(0, Math.min(100, Math.round(Number(raw === undefined || raw === null || raw === '' ? 1 : raw) || 0)));
  const n = Math.max(0, Math.min(20, Math.round(Number(stat) || 0)));
  return Math.round((n - 10) * pct);
}

function signedStatPercent(value) {
  const n = Math.round(Number(value) || 0);
  return n > 0 ? `+${n}%` : `${n}%`;
}

function officeEffectTip(stat, holder, active) {
  if (!holder) return '暂无加成';
  const bonus = traitBonusPercent(holder[stat.key], stat.configKey);
  const text = stat.key === 'military'
    ? `粮耗 ${signedStatPercent(-bonus)}，招兵时间 ${signedStatPercent(-bonus)}`
    : `${stat.key === 'politics' ? '粮产出' : '钱产出'} ${signedStatPercent(bonus)}`;
  return active ? text : `${text}，当前官职不生效`;
}

function entryOffice(entry) {
  if (entry && entry.post && entry.post.office) {
    return { cityId: String(entry.post.cityId || ''), office: entry.post.office };
  }
  if (entry && entry.office) return { cityId: String(entry.cityId || ''), office: entry.office };
  return null;
}

function entryOfficeName(entry) {
  const held = entryOffice(entry);
  if (!held || !held.office) return '';
  return (CITY_OFFICES.find((item) => item.id === held.office) || {}).name
    || (entry.post && entry.post.officeName)
    || entry.officeName
    || '';
}

function officePlaceName(entry, held) {
  const cityId = held ? String(held.cityId || '') : '';
  const post = entry && entry.post;
  if (post && post.cityName && (!cityId || String(post.cityId || '') === cityId)) return post.cityName;
  if (entry && entry.cityName && (!cityId || String(entry.cityId || '') === cityId)) return entry.cityName;
  if (!cityId) return '';
  const lists = [cityList(), vassalCities()];
  for (const player of roundRoster.players || []) {
    if (player && Array.isArray(player.cities)) lists.push(player.cities);
    if (player && player.city) lists.push([player.city]);
  }
  for (const list of lists) {
    const found = (list || []).find((item) => item && String(item.id || '') === cityId);
    if (found && found.name) return found.name;
  }
  return '';
}

function officeHolder(cityId, office) {
  return officeCandidates().find((entry) => {
    const held = entryOffice(entry);
    return held && held.cityId === cityId && held.office === office;
  }) || null;
}

function npcPortraitSrc(raw) {
  const text = String(raw || '').replace(/^\/img\/npc\//, '/assets/npc/');
  if (/^\/assets\/npc\/(?:avatars\/)?[a-z0-9-]+\.(?:png|jpg|webp)$/.test(text)) return text;
  return '';
}

function npcAvatarSrc(entry) {
  return npcPortraitSrc(entry && entry.avatar) || npcPortraitSrc(entry && entry.portrait);
}

function renderNpcView() {
  const city = selectedCity();
  if (refs.ppNpcCityName) refs.ppNpcCityName.textContent = (city && city.name) || '城池';
  const list = refs.ppNpcList;
  if (!list) return;
  const cityId = city && city.id ? city.id : '';
  list.replaceChildren();
  for (const office of CITY_OFFICES) {
    const holder = cityId ? officeHolder(cityId, office.id) : null;
    const card = document.createElement('article');
    card.className = holder ? 'pp-office-card' : 'pp-office-card is-empty';
    card.classList.toggle('is-picked', office.id === officeTargetId);
    card.dataset.officeId = office.id;
    if (holder) card.dataset.holderId = holder.id;
    if (city && city.id) {
      card.addEventListener('click', () => {
        if (officeDragSuppressClick) {
          officeDragSuppressClick = false;
          return;
        }
        officeTargetId = officeTargetId === office.id ? '' : office.id;
        renderNpcView();
      });
    }
    const portrait = document.createElement('div');
    portrait.className = 'pp-office-portrait';
    const portraitSrc = holder ? npcAvatarSrc(holder) : '';
    const avatar = document.createElement(portraitSrc ? 'img' : 'span');
    avatar.className = 'pp-office-avatar';
    if (avatar.tagName === 'IMG') {
      avatar.alt = '';
      avatar.src = portraitSrc;
    } else if (holder) {
      avatar.textContent = String(holder.name || 'NPC').slice(0, 1);
    }
    portrait.append(avatar);
    const who = document.createElement('div');
    who.className = 'pp-office-npc';
    who.textContent = holder ? (holder.name || 'NPC') : '空缺';
    const title = document.createElement('div');
    title.className = 'pp-office-name';
    title.textContent = office.name;
    const head = document.createElement('div');
    head.className = 'pp-office-head';
    const meta = document.createElement('div');
    meta.className = 'pp-office-meta';
    meta.append(title, who);
    head.append(portrait, meta);
    const stats = document.createElement('div');
    stats.className = 'pp-office-stats';
    for (const stat of OFFICE_STATS) {
      const row = document.createElement('span');
      const active = office.stats.includes(stat.key);
      row.className = active ? 'pp-office-stat' : 'pp-office-stat is-off';
      const label = document.createElement('b');
      label.textContent = stat.label;
      const value = document.createElement('i');
      value.textContent = holder ? String(Math.max(0, Math.round(Number(holder[stat.key]) || 0))) : '—';
      const tip = document.createElement('span');
      tip.className = 'pp-office-tip';
      tip.textContent = officeEffectTip(stat, holder, active);
      row.append(label, value, tip);
      stats.append(row);
    }
    card.append(head, stats);
    list.append(card);
  }
  renderOfficeRoster();
}

/** 官员页里当前要任命的职位，以及选中的人才。 */
let officeTargetId = '';
let officePickId = '';
const OFFICE_DRAG_MS = 480;
const OFFICE_DRAG_SLOP = 10;
let officeDrag = null;
let officeDragGhost = null;
let officeDragSuppressClick = false;

function mobileOfficeUi() {
  return !!document.getElementById('mobileStage');
}

function officeStagePoint(clientX, clientY) {
  const stage = document.getElementById('mobileStage');
  if (!stage) return { x: clientX, y: clientY };
  const rect = stage.getBoundingClientRect();
  const scaleX = rect.width ? stage.offsetWidth / rect.width : 1;
  const scaleY = rect.height ? stage.offsetHeight / rect.height : 1;
  return {
    x: (clientX - rect.left) * scaleX,
    y: (clientY - rect.top) * scaleY,
  };
}

function clearOfficeDragGhost() {
  if (officeDragGhost) officeDragGhost.remove();
  officeDragGhost = null;
  document.querySelectorAll('.is-office-dragging').forEach((node) => node.classList.remove('is-office-dragging'));
}

function moveOfficeGhost(x, y) {
  if (!officeDragGhost) return;
  const point = officeStagePoint(x, y);
  officeDragGhost.style.left = `${point.x}px`;
  officeDragGhost.style.top = `${point.y}px`;
}

function officeCardAt(x, y) {
  const node = document.elementFromPoint(x, y);
  return node && node.closest ? node.closest('#ppNpcList .pp-office-card') : null;
}

function startOfficeGhost(source, x, y, kind) {
  clearOfficeDragGhost();
  const ghost = document.createElement('div');
  ghost.className = kind === 'dismiss' ? 'office-drag-ghost is-avatar' : 'office-drag-ghost';
  if (kind === 'dismiss') {
    const portrait = source.querySelector('.pp-office-portrait');
    ghost.append(portrait ? portrait.cloneNode(true) : document.createTextNode(source.querySelector('.pp-office-npc')?.textContent || '官员'));
  } else {
    const clone = source.cloneNode(true);
    clone.querySelectorAll('button').forEach((btn) => btn.remove());
    ghost.append(clone);
  }
  const point = officeStagePoint(x, y);
  ghost.style.left = `${point.x}px`;
  ghost.style.top = `${point.y}px`;
  (document.getElementById('mobileStage') || document.body).append(ghost);
  officeDragGhost = ghost;
  source.classList.add('is-office-dragging');
}

function finishOfficeDrag(x, y) {
  const drag = officeDrag;
  officeDrag = null;
  clearOfficeDragGhost();
  if (!drag || !drag.active) return;
  officeDragSuppressClick = true;
  const city = selectedCity();
  if (!city || !city.id) return;
  if (drag.kind === 'appoint') {
    const card = officeCardAt(x, y);
    const officeId = card && card.dataset.officeId;
    if (!officeId || drag.captive || drag.appointed) return;
    officePickId = drag.npcId;
    officeTargetId = officeId;
    net.send({ t: 'npc-office-set', id: drag.npcId, cityId: city.id, office: officeId });
    return;
  }
  if (drag.kind !== 'dismiss' || drag.captive || !drag.officeId) return;
  const card = officeCardAt(x, y);
  if (card && card.dataset.officeId === drag.officeId) return;
  net.send({ t: 'npc-office-set', id: '', cityId: city.id, office: drag.officeId });
}

function bindOfficeDrag() {
  const pane = document.getElementById('ppManageOfficePane');
  if (!pane || pane.dataset.officeDragBound === '1') return;
  pane.dataset.officeDragBound = '1';
  pane.addEventListener('pointerdown', (event) => {
    if (!mobileOfficeUi() || (event.button && event.button !== 0)) return;
    if (event.target.closest('button')) return;
    const roster = event.target.closest('.office-roster-card');
    const office = event.target.closest('#ppNpcList .pp-office-card');
    if (!roster && !(office && office.dataset.holderId)) return;
    const entry = roster
      ? officeCandidates().find((row) => row && String(row.id) === String(roster.dataset.npcId))
      : officeCandidates().find((row) => row && String(row.id) === String(office.dataset.holderId));
    officeDrag = {
      kind: roster ? 'appoint' : 'dismiss',
      source: roster || office,
      npcId: entry && entry.id,
      officeId: office && office.dataset.officeId,
      captive: npcIsCaptive(entry),
      appointed: !!(entry && entryOffice(entry) && entryOffice(entry).office),
      startX: event.clientX,
      startY: event.clientY,
      active: false,
      timer: window.setTimeout(() => {
        if (!officeDrag) return;
        officeDrag.active = true;
        officeDrag.timer = 0;
        startOfficeGhost(officeDrag.source, officeDrag.startX, officeDrag.startY, officeDrag.kind);
      }, OFFICE_DRAG_MS),
    };
  });
  window.addEventListener('pointermove', (event) => {
    if (!officeDrag) return;
    const dist = Math.hypot(event.clientX - officeDrag.startX, event.clientY - officeDrag.startY);
    if (!officeDrag.active) {
      if (dist > OFFICE_DRAG_SLOP && officeDrag.timer) {
        window.clearTimeout(officeDrag.timer);
        officeDrag = null;
      }
      return;
    }
    event.preventDefault();
    moveOfficeGhost(event.clientX, event.clientY);
  }, { passive: false });
  window.addEventListener('pointerup', (event) => {
    if (!officeDrag) return;
    if (officeDrag.timer) window.clearTimeout(officeDrag.timer);
    if (officeDrag.active) finishOfficeDrag(event.clientX, event.clientY);
    else officeDrag = null;
  });
  window.addEventListener('pointercancel', () => {
    if (!officeDrag) return;
    if (officeDrag.timer) window.clearTimeout(officeDrag.timer);
    officeDrag = null;
    clearOfficeDragGhost();
  });
}

function effectOffice() {
  return CITY_OFFICES.find((item) => item.id === officeTargetId)
    || { id: '', name: '', stats: OFFICE_STATS.map((stat) => stat.key) };
}

function renderOfficeRoster() {
  const list = document.getElementById('ppOfficeRoster');
  if (!list) return;
  const city = selectedCity();
  const office = effectOffice();
  const rows = officeCandidates();
  if (officePickId && !rows.some((entry) => entry.id === officePickId)) officePickId = '';
  list.replaceChildren();
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'pp-empty';
    empty.textContent = '暂无人才';
    list.append(empty);
  } else {
    for (const entry of rows) {
      const card = document.createElement('article');
      card.className = 'office-roster-card';
      card.dataset.npcId = entry.id;
      if (entry.id === officePickId) card.classList.add('is-picked');
      card.addEventListener('click', () => {
        if (officeDragSuppressClick) {
          officeDragSuppressClick = false;
          return;
        }
        officePickId = entry.id;
        renderOfficeRoster();
      });
      fillOfficeInfo(card, entry, office);
      const main = document.createElement('div');
      main.className = 'office-roster-main';
      while (card.firstChild) main.append(card.firstChild);
      card.append(main, officeRosterActions(city, entry));
      list.append(card);
    }
  }
}

function officeCaptiveTag() {
  const tag = document.createElement('span');
  tag.className = 'pp-office-captive';
  tag.textContent = '俘虏';
  return tag;
}

function npcIsCaptive(entry) {
  if (!entry) return false;
  if (entry.post && entry.post.tone === 'captive') return true;
  return heldCaptives().some((row) => row && String(row.id) === String(entry.id));
}

function npcRelationLabel(entry) {
  if (!entry) return '-';
  if (entry.kind === 'child' || entry.relation === '儿子' || entry.relation === '女儿') return '子女';
  if (entry.alliance === 'linked' || entry.married) return '夫妻';
  return '-';
}

function fillOfficeInfo(panel, entry, office) {
  panel.replaceChildren();
  if (!entry) {
    const empty = document.createElement('p');
    empty.className = 'pp-empty';
    empty.textContent = '选择左侧 NPC';
    panel.append(empty);
    return;
  }
  const id = document.createElement('div');
  id.className = `office-modal-id npc-quality-${entry.quality || 'N'}`;
  const captive = npcIsCaptive(entry);
  const portrait = document.createElement('span');
  portrait.className = captive ? 'office-modal-portrait is-captive' : 'office-modal-portrait';
  const picture = npcPortraitSrc(entry.portrait);
  if (picture) {
    const img = document.createElement('img');
    img.alt = '';
    img.src = picture;
    portrait.append(img);
  } else {
    portrait.textContent = String(entry.name || 'NPC').slice(0, 1);
  }
  const quality = document.createElement('b');
  quality.className = 'npc-quality';
  quality.textContent = entry.quality || 'N';
  const name = document.createElement('strong');
  name.className = 'office-roster-name';
  name.textContent = entry.name || 'NPC';
  portrait.append(quality, name);
  if (captive) portrait.append(officeCaptiveTag());
  id.append(portrait);
  const stats = document.createElement('div');
  stats.className = 'office-modal-stats';
  for (const stat of OFFICE_STATS) {
    const active = office.stats.includes(stat.key);
    const chip = document.createElement('div');
    chip.className = active ? 'office-modal-stat' : 'office-modal-stat is-off';
    const label = document.createElement('b');
    label.textContent = stat.label;
    const value = document.createElement('i');
    value.textContent = String(Math.max(0, Math.round(Number(entry[stat.key]) || 0)));
    chip.append(label, value);
    stats.append(chip);
  }
  const held = entryOffice(entry);
  const officeName = entryOfficeName(entry);
  const facts = document.createElement('div');
  facts.className = 'office-modal-facts';
  facts.append(
    officeFact('位置', held && officeName ? (officePlaceName(entry, held) || '城池') : '-'),
    officeFact('官职', held && officeName ? officeName : '-'),
    officeFact('关系', npcRelationLabel(entry)),
  );
  const detail = document.createElement('div');
  detail.className = 'office-roster-detail';
  detail.append(stats, facts);
  panel.append(id, detail);
}

function officeFact(label, value) {
  const card = document.createElement('div');
  card.className = 'office-modal-fact';
  const name = document.createElement('b');
  name.textContent = label;
  const text = document.createElement('span');
  text.textContent = value;
  card.append(name, text);
  return card;
}

function officeRosterActions(city, entry) {
  const actions = document.createElement('div');
  actions.className = 'office-roster-actions';
  const held = entryOffice(entry);
  const appointed = !!(held && held.office);
  const captive = npcIsCaptive(entry);
  const target = CITY_OFFICES.find((item) => item.id === officeTargetId) || null;
  const appoint = document.createElement('button');
  appoint.type = 'button';
  appoint.textContent = '任职';
  appoint.disabled = !entry || !city || !city.id || !target || captive || appointed;
  appoint.title = captive
    ? '俘虏不能任职'
    : appointed
      ? '已经担任官职'
      : !target
        ? '先在上方选择要任职的官职'
        : '任职到选中的官职';
  appoint.addEventListener('click', (event) => {
    event.stopPropagation();
    if (appoint.disabled || !entry || !city || !target) return;
    officePickId = entry.id;
    net.send({ t: 'npc-office-set', id: entry.id, cityId: city.id, office: target.id });
  });
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = '免职';
  dismiss.disabled = !entry || captive || !appointed;
  dismiss.title = captive ? '俘虏不能免职' : appointed ? '解除当前官职' : '这位还没有官职';
  dismiss.addEventListener('click', (event) => {
    event.stopPropagation();
    if (dismiss.disabled || !entry || !held || !held.office) return;
    officePickId = entry.id;
    net.send({ t: 'npc-office-set', id: '', cityId: held.cityId || (city && city.id) || '', office: held.office });
  });
  actions.append(appoint, dismiss);
  return actions;
}

function defenseCostParts(cost) {
  if (!cost || typeof cost !== 'object') return [];
  const extra = { premium: '元宝' };
  return ['money', 'food', 'troops', 'honor', 'premium']
    .map((key) => ({ key, amount: Math.round(Number(cost[key]) || 0) }))
    .filter((part) => part.amount > 0)
    .map((part) => (
      RESOURCE_LABELS[part.key]
        ? { kind: part.key, text: String(part.amount) }
        : { kind: '', text: `${extra[part.key] || part.key} ${part.amount}` }
    ));
}

function defenseAffordable(cost, city) {
  const need = cost && typeof cost === 'object' ? cost : {};
  const stock = (city && city.resources) || {};
  const have = {
    money: Math.max(0, Number(stock.money) || 0),
    food: Math.max(0, Number(stock.food) || 0),
    troops: Math.max(0, Number(stock.troops) || 0),
    honor: Math.max(0, Number(myResources.honor) || 0),
    premium: Math.max(0, Number(myPremium) || 0),
  };
  return ['money', 'food', 'troops', 'honor', 'premium'].every((key) => {
    const amount = Math.round(Number(need[key]) || 0);
    return amount <= 0 || have[key] >= amount;
  });
}

function forgetOutdoorPending(msg) {
  if (!msg || !Array.isArray(fortressPick.pending)) return;
  const key = `${Math.round(Number(msg.x))},${Math.round(Number(msg.y))}`;
  fortressPick.pending = fortressPick.pending.filter((item) => item !== key);
}

function stopFortressPick() {
  fortressPick.active = false;
  fortressPick.cityId = '';
  fortressPick.kind = '';
  if (refs.canvas) delete refs.canvas.dataset.fortressPick;
  markSceneDirty();
}

function startFortressPick(cityId) {
  stopTransportDestPick();
  setAttackMode(false);
  fortressPick.active = true;
  fortressPick.cityId = cityId;
  fortressPick.kind = 'fortress';
  if (refs.canvas) refs.canvas.dataset.fortressPick = '1';
  markSceneDirty();
}

function startEstatePick(kind, cityId) {
  stopTransportDestPick();
  setAttackMode(false);
  fortressPick.active = true;
  fortressPick.cityId = cityId;
  fortressPick.kind = kind;
  if (refs.canvas) refs.canvas.dataset.fortressPick = '1';
  markSceneDirty();
}

function cityFortressItems(city) {
  if (!city) return [];
  return (Array.isArray(marchView.fortresses) ? marchView.fortresses : [])
    .filter((row) => row && String(row.cityId) === String(city.id))
    .map((row) => liveFortress(row))
    .map((row) => ({
      fortress: true,
      id: `fortress:${row.x},${row.y}`,
      name: row.name || '堡垒',
      cityId: row.cityId,
      x: row.x,
      y: row.y,
      absorbLeft: row.absorbLeft,
      absorbMax: row.absorbMax,
      inBattle: row.inBattle === true,
      repairMoney: row.repairMoney,
      repairing: row.repairing === true,
      repairUntil: Math.max(0, Math.round(Number(row.repairUntil) || 0)),
      repairCooldownMs: Math.max(0, Math.round(Number(row.repairCooldownMs) || 0)),
    }));
}

function fortressCardKey(item) {
  return `fortress:${item.x},${item.y}:${item.absorbLeft}:${item.inBattle ? 1 : 0}:${item.repairUntil || 0}:${item.name || ''}`;
}

let selectedFortressKey = '';

function fortressSelectKey(item) {
  return `${item.cityId || ''}:${item.x},${item.y}`;
}

function syncFortressCardSelection(list) {
  if (!list) return;
  for (const card of list.querySelectorAll('.defense-fort-card')) {
    card.classList.toggle('is-selected', card.dataset.fortressKey === selectedFortressKey);
  }
}

function fortressRepairRatio(until, total, now) {
  if (!until || !total) return 0;
  const left = Math.max(0, until - now);
  return Math.max(0, Math.min(1, (total - left) / total));
}

function tickFortressRepairButtons() {
  const list = document.getElementById('cityFortresses');
  if (!list) return;
  const now = Date.now();
  for (const track of list.querySelectorAll('[data-repair-track]')) {
    const until = Number(track.dataset.repairUntil) || 0;
    const total = Number(track.dataset.repairTotal) || 0;
    const fill = track.querySelector('[data-repair-fill]');
    const row = track.parentElement;
    if (!until || !total) {
      if (row) row.hidden = true;
      continue;
    }
    if (row) row.hidden = false;
    const left = Math.max(0, until - now);
    if (fill) fill.style.width = `${Math.round(fortressRepairRatio(until, total, now) * 100)}%`;
    const label = track.querySelector('[data-repair-label]');
    if (label) {
      label.hidden = false;
      label.textContent = left > 0 ? `${Math.ceil(left / 1000)}秒` : '';
    }
  }
  for (const btn of list.querySelectorAll('[data-repair-until]')) {
    const until = Number(btn.dataset.repairUntil) || 0;
    if (btn.dataset.repairBlocked === '1') continue;
    if (until > Date.now()) {
      btn.disabled = true;
      btn.textContent = '修复';
      continue;
    }
    btn.disabled = false;
    btn.textContent = '修复';
    btn.title = btn.dataset.repairTitle || '修复';
  }
}

let bonusTipCard = null;
let bonusTipNode = null;

function hideCardBonusTip() {
  const card = bonusTipCard;
  const tip = bonusTipNode;
  bonusTipCard = null;
  bonusTipNode = null;
  if (tip) {
    tip.classList.remove('is-open');
    if (card && card.isConnected) card.append(tip);
    else tip.remove();
  }
  for (const stray of document.querySelectorAll('body > .defense-fort-tip')) {
    stray.classList.remove('is-open');
    stray.remove();
  }
}

/** 列表重绘会拆掉卡片；提示若还挂在 body 上，这里先收起，避免停在地图上 */
export function releaseCardBonusTips(root) {
  if (!bonusTipCard || !root || !root.contains(bonusTipCard)) return;
  hideCardBonusTip();
}

function bonusTipCovers(event) {
  if (!bonusTipCard || !bonusTipCard.isConnected) return false;
  const hit = document.elementFromPoint(event.clientX, event.clientY);
  return !!hit && bonusTipCard.contains(hit);
}

let bonusTipWatching = false;
function watchBonusTip() {
  if (bonusTipWatching) return;
  bonusTipWatching = true;
  document.addEventListener('pointermove', (event) => {
    if (!bonusTipNode) return;
    if (!bonusTipCovers(event)) hideCardBonusTip();
  }, true);
  document.addEventListener('pointerdown', (event) => {
    if (!bonusTipNode) return;
    if (!bonusTipCovers(event)) hideCardBonusTip();
  }, true);
  window.addEventListener('scroll', () => {
    if (bonusTipNode) hideCardBonusTip();
  }, true);
  window.addEventListener('blur', () => {
    if (bonusTipNode) hideCardBonusTip();
  });
}

export function bindCardBonusTip(card, text) {
  const tip = document.createElement('span');
  tip.className = 'defense-fort-tip';
  tip.setAttribute('role', 'tooltip');
  const title = document.createElement('b');
  title.textContent = '城池加成';
  const line = document.createElement('span');
  line.textContent = text;
  tip.append(title, line);
  card.dataset.bonusTip = '1';
  const place = () => {
    const rect = card.getBoundingClientRect();
    const visualWidth = Math.min(240, Math.max(160, rect.left - 16));
    tip.style.width = `${toLayoutLength(visualWidth)}px`;
    const height = tip.getBoundingClientRect().height || visualWidth;
    let left = rect.left - visualWidth - 8;
    if (left < 8) left = Math.min(window.innerWidth - visualWidth - 8, rect.right + 8);
    let top = rect.top;
    if (top + height > window.innerHeight - 8) top = Math.max(8, window.innerHeight - height - 8);
    tip.style.left = `${toLayoutX(Math.max(8, left))}px`;
    tip.style.top = `${toLayoutY(top)}px`;
  };
  card.addEventListener('pointerenter', () => {
    if (!acceptHoverTip(card)) return;
    if (bonusTipNode && bonusTipNode !== tip) hideCardBonusTip();
    watchBonusTip();
    document.body.append(tip);
    tip.classList.add('is-open');
    bonusTipCard = card;
    bonusTipNode = tip;
    place();
  });
  card.addEventListener('pointerleave', () => {
    if (bonusTipNode === tip) hideCardBonusTip();
  });
  card.append(tip);
}

function fortressCardBonusText(item) {
  const left = Math.max(0, Math.round(Number(item.absorbLeft) || 0));
  const max = Math.max(left, Math.round(Number(item.absorbMax) || 0));
  if (item.repairing === true) return `正在修复，冷却结束后可抵消 ${max} 兵力`;
  if (left <= 0) return `防御耗尽。修复后可抵消 ${max} 兵力`;
  return `可抵消 ${left} 兵力。敌方部队经过这一格时先和这座堡垒交战`;
}

function estateCardBonusText(item) {
  const kind = item.kind === 'market' ? 'market' : 'farm';
  const rules = estateRulesOf(kind);
  const ui = ESTATE_UI[kind];
  const left = Math.max(0, Math.round(Number(item.defenseLeft) || 0));
  const bonus = `${ui.bonus} ${signedPercent(rules.bonus)}`;
  if (left <= 0) return `已经损毁，暂时不计入。修复后这座城${bonus}，打在主公技能之后，再向上取整`;
  return `这座城${bonus}。完好才计入，打在主公技能之后，再向上取整`;
}

function paintFortressCard(li, item) {
  const absorbLeft = Math.max(0, Math.round(Number(item.absorbLeft) || 0));
  const absorbMax = Math.max(0, Math.round(Number(item.absorbMax) || 0));
  const broken = absorbLeft <= 0;
  const cooling = item.repairing === true || (item.repairUntil || 0) > Date.now();
  li.className = broken ? 'defense-fort-card is-broken' : 'defense-fort-card';
  if (cooling) li.classList.add('is-cooling');
  if (fortressSelectKey(item) === selectedFortressKey) li.classList.add('is-selected');
  li.dataset.buildId = fortressCardKey(item);
  li.dataset.fortressKey = fortressSelectKey(item);
  li.addEventListener('click', () => {
    selectedFortressKey = fortressSelectKey(item);
    syncFortressCardSelection(li.parentElement);
    highlightFortress(item.x, item.y);
  });
  const name = document.createElement('strong');
  name.textContent = item.name || '堡垒';
  const stat = document.createElement('span');
  stat.className = 'defense-fort-stat';
  stat.textContent = `${absorbLeft}/${absorbMax}`;
  const repair = document.createElement('button');
  repair.type = 'button';
  repair.className = 'ghost';
  repair.textContent = '修复';
  const repairTitle = `修复 ${item.repairMoney || 0} 钱`;
  repair.dataset.repairTitle = repairTitle;
  repair.dataset.repairUntil = String(item.repairUntil || 0);
  const full = absorbMax > 0 && absorbLeft >= absorbMax;
  if (item.inBattle) {
    repair.disabled = true;
    repair.dataset.repairBlocked = '1';
    repair.title = '交战中';
  } else if (full) {
    repair.disabled = true;
    repair.dataset.repairBlocked = '1';
    repair.title = '完好';
  } else {
    repair.title = repairTitle;
    if (cooling) repair.disabled = true;
    repair.addEventListener('click', () => {
      repair.disabled = true;
      net.send({ t: 'fortress-repair', cityId: item.cityId, x: item.x, y: item.y });
    });
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'ghost';
  remove.textContent = '拆除';
  if (item.inBattle) {
    remove.disabled = true;
    remove.title = '交战中';
  } else {
    remove.title = '按建造折损 20% 退款';
    remove.addEventListener('click', () => {
      remove.disabled = true;
      net.send({ t: 'fortress-demolish', cityId: item.cityId, x: item.x, y: item.y });
    });
  }
  const top = document.createElement('div');
  top.className = 'defense-fort-top';
  top.append(name, stat);
  const meter = document.createElement('div');
  meter.className = 'defense-fort-meter';
  const meterFill = document.createElement('span');
  meterFill.style.width = `${absorbMax > 0 ? Math.round((Math.min(absorbLeft, absorbMax) / absorbMax) * 100) : 0}%`;
  meter.append(meterFill);
  const actions = document.createElement('div');
  actions.className = 'defense-fort-actions';
  actions.append(repair, remove);
  const cd = document.createElement('div');
  cd.className = 'defense-fort-cd-row';
  cd.hidden = !cooling;
  const track = document.createElement('div');
  track.className = 'defense-fort-cd';
  track.dataset.repairTrack = '1';
  track.dataset.repairUntil = String(cooling ? (item.repairUntil || 0) : 0);
  track.dataset.repairTotal = String(cooling ? (item.repairCooldownMs || 0) : 0);
  const fill = document.createElement('span');
  fill.className = 'defense-fort-cd-fill';
  fill.dataset.repairFill = '1';
  const label = document.createElement('em');
  label.className = 'defense-fort-cd-label';
  label.dataset.repairLabel = '1';
  if (cooling) {
    fill.style.width = `${Math.round(fortressRepairRatio(item.repairUntil, item.repairCooldownMs, Date.now()) * 100)}%`;
    const left = Math.max(0, (item.repairUntil || 0) - Date.now());
    label.textContent = left > 0 ? `${Math.ceil(left / 1000)}秒` : '';
  }
  track.append(fill, label);
  cd.append(track);
  li.append(top, meter, cd, actions);
  bindCardBonusTip(li, fortressCardBonusText(item));
}

function paintDefenseFortresses(city) {
  const list = document.getElementById('cityFortresses');
  const count = document.getElementById('cityFortressCount');
  if (!list) return;
  const items = cityFortressItems(city);
  if (count) count.textContent = String(items.length);
  const fortSlot = list.closest('.pp-outdoor-built-slot');
  if (fortSlot) fortSlot.hidden = items.length === 0;
  if (!items.length) {
    releaseCardBonusTips(list);
    list.replaceChildren();
    return;
  }
  if (selectedFortressKey && !items.some((item) => fortressSelectKey(item) === selectedFortressKey)) {
    selectedFortressKey = '';
  }
  const cards = [...list.querySelectorAll('.defense-fort-card')];
  const same = items.length > 0
    && cards.length === items.length
    && cards.every((card, index) => card.dataset.buildId === fortressCardKey(items[index]));
  if (same) {
    syncFortressCardSelection(list);
    return;
  }
  renderList(list, items, '本城还没有堡垒', paintFortressCard);
}

function openDefenseModal(city) {
  document.getElementById('cityDefenseMask')?.remove();
  if (!city || city.isVassal === true) return;
  const mask = document.createElement('div');
  mask.id = 'cityDefenseMask';
  mask.className = 'modal-mask';
  mask.dataset.cityId = city.id || '';
  const card = document.createElement('div');
  card.className = 'modal-card manage-action-modal';
  const head = document.createElement('div');
  head.className = 'manage-modal-head';
  const title = document.createElement('h3');
  title.textContent = '城防';
  head.append(title, manageModalNote());
  const body = document.createElement('div');
  body.className = 'manage-modal-body defense-body';

  const info = document.createElement('article');
  info.id = 'cityDefenseInfo';
  info.className = 'defense-info-card';
  const infoHead = document.createElement('div');
  infoHead.className = 'defense-info-head';
  const infoName = document.createElement('strong');
  infoName.textContent = '城防';
  const battleChip = document.createElement('span');
  battleChip.id = 'cityDefenseBattle';
  battleChip.className = 'defense-battle';
  battleChip.hidden = true;
  battleChip.textContent = '交战中';
  const levelBadge = document.createElement('span');
  levelBadge.id = 'cityDefenseLevel';
  levelBadge.className = 'defense-level';
  infoHead.append(infoName, battleChip, levelBadge);
  const meter = document.createElement('div');
  meter.className = 'defense-meter';
  const meterTop = document.createElement('div');
  meterTop.className = 'defense-meter-top';
  const meterLabel = document.createElement('span');
  meterLabel.textContent = '可抵消';
  const meterValue = document.createElement('b');
  meterValue.id = 'cityDefenseHp';
  meterTop.append(meterLabel, meterValue);
  const track = document.createElement('div');
  track.className = 'defense-meter-track';
  const fill = document.createElement('span');
  fill.id = 'cityDefenseFill';
  fill.className = 'defense-meter-fill';
  track.append(fill);
  meter.append(meterTop, track);
  const extraLine = document.createElement('p');
  extraLine.id = 'cityDefenseExtra';
  extraLine.className = 'defense-extra';
  extraLine.hidden = true;
  const tiles = document.createElement('div');
  tiles.className = 'defense-tiles';
  const tile = (label, id) => {
    const cell = document.createElement('div');
    const term = document.createElement('span');
    term.textContent = label;
    const value = document.createElement('b');
    value.id = id;
    cell.append(term, value);
    return cell;
  };
  tiles.append(tile('下一级', 'cityDefenseNext'), tile('升级', 'cityDefenseCost'));
  const repairNote = document.createElement('p');
  repairNote.id = 'cityDefenseRepair';
  repairNote.className = 'defense-repair-note';
  repairNote.hidden = true;
  const repairBtn = document.createElement('button');
  repairBtn.type = 'button';
  repairBtn.id = 'cityDefenseRepairBtn';
  repairBtn.className = 'ghost';
  repairBtn.textContent = '修复';
  const upgradeBtn = document.createElement('button');
  upgradeBtn.type = 'button';
  upgradeBtn.id = 'cityDefenseUpgradeBtn';
  upgradeBtn.textContent = '升级';
  const infoActions = document.createElement('div');
  infoActions.className = 'defense-info-actions';
  infoActions.append(repairBtn, upgradeBtn);
  info.append(infoHead, meter, extraLine, tiles, repairNote, infoActions);
  body.append(info);
  card.append(head, body);
  const close = () => mask.remove();
  mask.addEventListener('click', (event) => {
    if (event.target === mask) close();
  });
  repairBtn.addEventListener('click', () => {
    repairBtn.disabled = true;
    net.send({ t: 'city-defense-repair', cityId: city.id });
  });
  upgradeBtn.addEventListener('click', () => {
    upgradeBtn.disabled = true;
    net.send({ t: 'city-defense-upgrade', cityId: city.id });
  });
  mask.append(card);
  presentBuildSubPane(mask, 'ppBuildDefensePane');
  refreshDefenseModal(city);
}

function fortressRulesOf() {
  const rules = (lobby.config && lobby.config.fortress) || { buildMoney: 100, absorb: 10 };
  return {
    buildMoney: Math.max(0, Math.round(Number(rules.buildMoney) || 0)),
    absorb: Math.max(0, Math.round(Number(rules.absorb) || 0)),
  };
}

function outdoorOffer(kind, city) {
  if (kind === 'fortress') {
    const rules = fortressRulesOf();
    const enabled = rules.absorb > 0;
    return {
      label: '堡垒',
      enabled,
      money: rules.buildMoney,
      count: cityFortressItems(city).length,
      cost: `${rules.buildMoney} 钱`,
      detail: enabled ? `抵消 ${rules.absorb}` : '本局不能建造',
      tip: enabled
        ? `可抵消 ${rules.absorb} 兵力。敌方部队经过这一格时先和这座堡垒交战`
        : '本局不能建造堡垒',
    };
  }
  const rules = estateRulesOf(kind);
  const ui = ESTATE_UI[kind] || ESTATE_UI.farm;
  const enabled = rules.defense > 0;
  return {
    label: ui.label,
    enabled,
    money: rules.buildMoney,
    count: cityEstateItems(city, kind).length,
    cost: `${rules.buildMoney} 钱`,
    detail: enabled ? `防御 ${rules.defense} · ${ui.bonus} +${rules.bonus}%` : '本局不能建造',
    tip: enabled
      ? `这座城${ui.bonus} ${signedPercent(rules.bonus)}。完好才计入，打在主公技能之后，再向上取整`
      : `本局不能建造${ui.label}`,
  };
}

function cityLedgerMoney(city) {
  return Math.max(0, Math.floor(Number(city && city.resources && city.resources.money) || 0));
}

function outdoorBuildStamp() {
  const fort = fortressRulesOf();
  const farm = estateRulesOf('farm');
  const market = estateRulesOf('market');
  return [
    fort.buildMoney, fort.absorb,
    farm.buildMoney, farm.defense, farm.bonus,
    market.buildMoney, market.defense, market.bonus,
  ].join(',');
}

function outdoorBuildRow(kind) {
  const card = document.createElement('article');
  card.className = 'build-modal-row outdoor-build-card';
  card.dataset.kind = kind;
  const title = document.createElement('div');
  title.className = 'build-card-title';
  const icon = document.createElement('img');
  icon.className = 'build-type-icon';
  icon.alt = '';
  icon.src = {
    fortress: '/assets/ui/buildings/fortress.png',
    farm: '/assets/ui/buildings/farm.png',
    market: '/assets/ui/buildings/estate-market.png',
  }[kind] || '';
  const name = document.createElement('strong');
  title.append(icon, name);
  const cost = document.createElement('p');
  cost.className = 'build-card-line is-cost';
  const costLabel = document.createElement('em');
  costLabel.textContent = '消耗';
  const costValues = document.createElement('span');
  costValues.className = 'build-card-values';
  const costBit = document.createElement('b');
  costValues.append(costBit);
  cost.append(costLabel, costValues);
  const spacer = document.createElement('p');
  spacer.className = 'build-card-line is-time';
  const spacerLabel = document.createElement('em');
  spacerLabel.textContent = '耗时';
  const spacerValues = document.createElement('span');
  spacerValues.className = 'build-card-values';
  const spacerBit = document.createElement('b');
  spacerBit.textContent = '0 秒';
  spacerValues.append(spacerBit);
  spacer.append(spacerLabel, spacerValues);
  const go = document.createElement('button');
  go.type = 'button';
  go.className = 'build-go';
  const offer = outdoorOffer(kind, selectedCity());
  name.textContent = offer.label;
  card.append(title, cost, spacer, go);
  card.addEventListener('click', () => {
    const current = selectedCity();
    if (!current || current.isVassal === true) return;
    const next = outdoorOffer(kind, current);
    if (!next.enabled) return;
    if (outdoorPlotsLeft(current.id) <= 0) return;
    if (cityLedgerMoney(current) < next.money) return;
    const picking = fortressPick.active && fortressPick.kind === kind && fortressPick.cityId === current.id;
    if (picking) {
      if (location.pathname.startsWith('/m/')) {
        stopFortressPick();
        refreshOutdoorBuildCards(current);
      }
      return;
    }
    if (kind === 'fortress') startFortressPick(current.id);
    else startEstatePick(kind, current.id);
    refreshOutdoorBuildCards(current);
  });
  card.addEventListener('contextmenu', (event) => {
    event.preventDefault();
    event.stopPropagation();
    if (!fortressPick.active) return;
    stopFortressPick();
    refreshOutdoorBuildCards(selectedCity());
  });
  bindCardBonusTip(card, offer.tip);
  return card;
}

function outdoorBuiltCount(city) {
  if (!city) return 0;
  return cityFortressItems(city).length
    + cityEstateItems(city, 'farm').length
    + cityEstateItems(city, 'market').length;
}

/** 这座城去掉核心格之后，还能放外城建筑的领地格总数。 */
function outdoorSlotTotal(city) {
  const gameMap = getGameMap();
  if (!gameMap || !city || !Array.isArray(gameMap.grid) || !Array.isArray(gameMap.cities)) return 0;
  const targetIndex = gameMap.cities.findIndex((item) => item && String(item.id) === String(city.id));
  if (targetIndex < 0) return 0;
  const core = gameMap.cities[targetIndex];
  let total = 0;
  for (let y = 0; y < gameMap.height; y += 1) {
    for (let x = 0; x < gameMap.width; x += 1) {
      const row = gameMap.grid[y];
      if (!row || tileIndexOfCode(tileCodeAt(row, x)) !== targetIndex) continue;
      if (core && core.x === x && core.y === y) continue;
      total += 1;
    }
  }
  return total;
}

function paintOutdoorBuildCount(city) {
  const node = document.getElementById('ppOutdoorBuildCount');
  if (!node) return;
  const text = `${outdoorBuiltCount(city)}/${outdoorSlotTotal(city)}`;
  if (node.textContent !== text) node.textContent = text;
}

function refreshOutdoorBuildCards(city) {
  paintOutdoorBuildCount(city);
  const list = document.getElementById('ppOutdoorBuildList');
  if (!list || !city) return;
  const noLand = outdoorPlotsLeft(city.id) <= 0;
  if (noLand && fortressPick.active && String(fortressPick.cityId) === String(city.id)) stopFortressPick();
  for (const row of list.querySelectorAll('.outdoor-build-card')) {
    const kind = row.dataset.kind || '';
    const offer = outdoorOffer(kind, city);
    const cost = row.querySelector('.build-card-values b');
    paintResourceValues(cost, [{ kind: 'money', text: String(offer.money) }]);
    let picking = !noLand && fortressPick.active === true && fortressPick.kind === kind && String(fortressPick.cityId) === String(city.id);
    const full = offer.enabled && noLand;
    const poor = offer.enabled && !full && cityLedgerMoney(city) < offer.money;
    if (poor && picking) {
      stopFortressPick();
      picking = false;
    }
    row.classList.toggle('is-picking', picking);
    const go = row.querySelector('.build-go');
    if (!go) continue;
    go.textContent = full ? '无空地' : (poor ? '钱不够' : (picking ? '建造中' : '建造'));
    go.disabled = !offer.enabled || full || poor;
    go.title = full
      ? '这座城没有空地可以建造'
      : (poor
        ? '这座城的钱不够'
        : (picking ? '可连续建造，右键取消' : (offer.enabled ? '点领地格连续建造' : offer.tip)));
  }
}

function renderOutdoorBuildCards(city) {
  const pane = document.getElementById('ppOutdoorBuildPane');
  if (!pane || !city) return;
  const stamp = `${city.id}|${outdoorBuildStamp()}|title`;
  if (pane.dataset.stamp !== stamp || !document.getElementById('ppOutdoorBuildList')) {
    pane.dataset.stamp = stamp;
    const board = document.createElement('div');
    board.className = 'outdoor-build-board';
    const list = document.createElement('div');
    list.id = 'ppOutdoorBuildList';
    list.className = 'build-modal-list outdoor-build-list';
    list.append(outdoorBuildRow('fortress'), outdoorBuildRow('farm'), outdoorBuildRow('market'));
    board.append(list);
    pane.replaceChildren(board);
  }
  refreshOutdoorBuildCards(city);
}

function showOutdoorBuilt(city) {
  if (!city || city.isVassal === true) return;
  const fort = document.getElementById('cityFortressMask');
  if (!fort || fort.dataset.cityId !== city.id) openFortressModal(city);
  else refreshFortressModal(city);
  for (const kind of ['farm', 'market']) {
    const ui = ESTATE_UI[kind];
    const mask = ui ? document.getElementById(ui.mask) : null;
    if (!mask || mask.dataset.cityId !== city.id) openEstateModal(kind, city);
    else refreshEstateModal(kind, city);
  }
}

function openFortressModal(city) {
  const existing = document.getElementById('cityFortressMask');
  if (existing && city && existing.dataset.cityId === city.id) {
    refreshFortressModal(city);
    return;
  }
  existing?.remove();
  if (!city || city.isVassal === true) return;
  const mask = document.createElement('div');
  mask.id = 'cityFortressMask';
  mask.className = 'modal-mask';
  mask.dataset.cityId = city.id || '';
  const card = document.createElement('div');
  card.className = 'modal-card manage-action-modal';
  const body = document.createElement('div');
  body.className = 'manage-modal-body defense-body';
  const fortList = document.createElement('ul');
  fortList.id = 'cityFortresses';
  fortList.className = 'defense-fort-list';
  body.append(fortList);
  card.append(body);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  mask.append(card);
  presentBuildSubPane(mask, 'ppBuildFortressPane');
  const dismiss = mask.remove.bind(mask);
  mask.remove = () => {
    stopFortressPick();
    dismiss();
  };
  refreshFortressModal(city);
}

function refreshDefenseModal(city) {
  const mask = document.getElementById('cityDefenseMask');
  if (!mask) return;
  const current = city && city.id === mask.dataset.cityId
    ? city
    : (selectedCity() && selectedCity().id === mask.dataset.cityId ? selectedCity() : null);
  if (!current) return;
  const defense = current.defense && typeof current.defense === 'object'
    ? current.defense
    : { level: 0, hp: 0, max: 0, next: null, repairCost: null, inBattle: false };
  const info = document.getElementById('cityDefenseInfo');
  const levelBadge = document.getElementById('cityDefenseLevel');
  const battleChip = document.getElementById('cityDefenseBattle');
  const hpLine = document.getElementById('cityDefenseHp');
  const fill = document.getElementById('cityDefenseFill');
  const nextLine = document.getElementById('cityDefenseNext');
  const costLine = document.getElementById('cityDefenseCost');
  const repairLine = document.getElementById('cityDefenseRepair');
  const upgradeBtn = document.getElementById('cityDefenseUpgradeBtn');
  const repairBtn = document.getElementById('cityDefenseRepairBtn');
  const level = Math.max(0, Math.round(Number(defense.level) || 0));
  const hp = Math.max(0, Math.round(Number(defense.hp) || 0));
  const max = Math.max(0, Math.round(Number(defense.max) || 0));
  const damaged = level > 0 && hp < max;
  if (info) {
    info.classList.toggle('is-damaged', damaged);
    info.classList.toggle('is-empty', max <= 0);
    info.classList.toggle('is-battle', defense.inBattle === true);
  }
  if (levelBadge) levelBadge.textContent = `${level}级`;
  if (battleChip) battleChip.hidden = defense.inBattle !== true;
  if (hpLine) hpLine.textContent = `${hp}/${max}`;
  if (fill) fill.style.width = `${max > 0 ? Math.round((Math.min(hp, max) / max) * 100) : 0}%`;
  const extraLine = document.getElementById('cityDefenseExtra');
  const extra = extraDefenseNow(current);
  if (extraLine) {
    extraLine.hidden = extra === null;
    extraLine.textContent = extra ? `额外城防 ${extra.current}/${extra.max}` : '';
  }
  const next = defense.next;
  if (nextLine) {
    nextLine.textContent = next
      ? `${next.level}级 · 抵消 ${next.absorb || 0}`
      : '已满级';
  }
  if (costLine) {
    if (next) {
      const parts = defenseCostParts(next.cost);
      paintResourceValues(costLine, parts.length ? parts : [{ kind: '', text: '不消耗' }]);
    } else if (costLine.dataset.resStamp !== 'none') {
      costLine.dataset.resStamp = 'none';
      costLine.textContent = '—';
    }
  }
  if (repairLine) {
    repairLine.hidden = !damaged;
    if (damaged) {
      const parts = defenseCostParts(defense.repairCost);
      const loss = `· 损失 ${Math.max(0, max - hp)}/${max}`;
      const stamp = `repair|${parts.map((part) => `${part.kind}:${part.text}`).join('|')}|${loss}`;
      if (repairLine.dataset.resStamp !== stamp) {
        repairLine.dataset.resStamp = stamp;
        repairLine.replaceChildren();
        const prefix = document.createElement('span');
        prefix.textContent = '修复';
        const values = document.createElement('span');
        paintResourceValues(values, parts.length ? parts : [{ kind: '', text: '不消耗' }]);
        const tail = document.createElement('span');
        tail.textContent = loss;
        repairLine.append(prefix, values, tail);
      }
    }
  }
  if (upgradeBtn) {
    const blocked = !next || defense.inBattle === true || !defenseAffordable(next && next.cost, current);
    upgradeBtn.disabled = blocked;
    upgradeBtn.textContent = defense.inBattle ? '交战中' : '升级';
  }
  if (repairBtn) {
    repairBtn.disabled = !damaged || defense.inBattle === true || !defenseAffordable(defense.repairCost, current);
  }
}

function refreshFortressModal(city) {
  const mask = document.getElementById('cityFortressMask');
  if (!mask) return;
  const current = city && city.id === mask.dataset.cityId
    ? city
    : (selectedCity() && selectedCity().id === mask.dataset.cityId ? selectedCity() : null);
  if (!current) return;
  const rules = (lobby.config && lobby.config.fortress) || { buildMoney: 100, absorb: 10, repairMoney: 50, repairCooldownMs: 6000 };
  const fortressLine = document.getElementById('cityFortressHint');
  const cancelPickBtn = document.getElementById('cityFortressCancel');
  if (fortressLine) {
    const cooldown = Math.max(0, Math.round(Number(rules.repairCooldownMs) || 0));
    const cooldownText = cooldown > 0
      ? (cooldown % 1000 === 0 ? ` · 冷却 ${cooldown / 1000} 秒后恢复` : ` · 冷却 ${cooldown} 毫秒后恢复`)
      : '';
    fortressLine.textContent = rules.absorb > 0
      ? `建造 ${rules.buildMoney || 0} 钱 · 抵消 ${rules.absorb} · 修复 ${rules.repairMoney || 0} 钱${cooldownText}`
      : '本局不能建造堡垒';
  }
  if (cancelPickBtn) cancelPickBtn.hidden = !(fortressPick.active && fortressPick.kind === 'fortress' && fortressPick.cityId === current.id);
  paintDefenseFortresses(current);
}

const ESTATE_UI = {
  farm: {
    label: '农庄',
    bonus: '粮',
    pane: 'ppBuildFarmPane',
    mask: 'cityFarmMask',
    list: 'cityFarms',
    hint: 'cityFarmHint',
    count: 'cityFarmCount',
    build: 'cityFarmBtn',
    cancel: 'cityFarmCancel',
    bonusKey: 'foodBonusPercent',
  },
  market: {
    label: '市场',
    bonus: '钱',
    pane: 'ppBuildMarketPane',
    mask: 'cityMarketMask',
    list: 'cityMarkets',
    hint: 'cityMarketHint',
    count: 'cityMarketCount',
    build: 'cityMarketBtn',
    cancel: 'cityMarketCancel',
    bonusKey: 'moneyBonusPercent',
  },
};

function estateRulesOf(kind) {
  const ui = ESTATE_UI[kind] || ESTATE_UI.farm;
  const config = lobby.config && lobby.config[kind];
  const row = config && typeof config === 'object' ? config : {};
  return {
    buildMoney: row.buildMoney === undefined ? 100 : Math.max(0, Math.round(Number(row.buildMoney) || 0)),
    defense: row.defense === undefined ? 10 : Math.max(0, Math.round(Number(row.defense) || 0)),
    bonus: row[ui.bonusKey] === undefined ? 10 : Math.max(0, Math.round(Number(row[ui.bonusKey]) || 0)),
    repairMoney: row.repairMoney === undefined ? 50 : Math.max(0, Math.round(Number(row.repairMoney) || 0)),
    repairCooldownMs: Math.max(0, Math.round(Number(row.repairCooldownMs) || 0)),
  };
}

function estateCooldownText(ms) {
  const cooldown = Math.max(0, Math.round(Number(ms) || 0));
  if (cooldown <= 0) return ' · 修复后立即完成';
  return cooldown % 1000 === 0 ? ` · 修复 ${cooldown / 1000} 秒后完成` : ` · 修复 ${cooldown} 毫秒后完成`;
}

function cityEstateItems(city, kind) {
  if (!city) return [];
  return (Array.isArray(marchView.estates) ? marchView.estates : [])
    .filter((row) => row && row.kind === kind && String(row.cityId) === String(city.id));
}

function tickEstateRepairButtons() {
  const now = Date.now();
  for (const listId of ['cityFarms', 'cityMarkets']) {
    const list = document.getElementById(listId);
    if (!list) continue;
    for (const track of list.querySelectorAll('[data-repair-track]')) {
      const until = Number(track.dataset.repairUntil) || 0;
      const total = Number(track.dataset.repairTotal) || 0;
      const fill = track.querySelector('[data-repair-fill]');
      const row = track.parentElement;
      if (!until || !total) {
        if (row) row.hidden = true;
        continue;
      }
      if (row) row.hidden = false;
      const left = Math.max(0, until - now);
      if (fill) fill.style.width = `${Math.round(fortressRepairRatio(until, total, now) * 100)}%`;
      const label = track.querySelector('[data-repair-label]');
      if (label) {
        label.hidden = false;
        label.textContent = left > 0 ? `${Math.ceil(left / 1000)}秒` : '';
      }
    }
  }
}

function estateCardKey(item) {
  return `${item.kind || ''}:${item.cityId || ''}:${item.x},${item.y}`;
}

function paintEstateCard(li, item) {
  const label = item.kind === 'market' ? '市场' : '农庄';
  const left = Math.max(0, Math.round(Number(item.defenseLeft) || 0));
  const max = Math.max(0, Math.round(Number(item.defenseMax) || 0));
  const broken = left <= 0;
  const cooling = item.repairing === true || (item.repairUntil || 0) > Date.now();
  li.className = broken ? 'defense-fort-card is-broken' : 'defense-fort-card';
  li.dataset.buildId = estateCardKey(item);
  if (cooling) li.classList.add('is-cooling');
  li.addEventListener('click', () => highlightFortress(item.x, item.y));
  const name = document.createElement('strong');
  name.textContent = item.name || label;
  const stat = document.createElement('span');
  stat.className = 'defense-fort-stat';
  stat.textContent = `${left}/${max}`;
  const repair = document.createElement('button');
  repair.type = 'button';
  repair.className = 'ghost';
  repair.textContent = '修复';
  const full = max > 0 && left >= max;
  if (item.inBattle) {
    repair.disabled = true;
    repair.title = '交战中';
  } else if (cooling) {
    repair.disabled = true;
    repair.title = '修复中';
  } else if (full) {
    repair.disabled = true;
    repair.title = '完好';
  } else {
    repair.title = `修复 ${item.repairMoney || 0} 钱`;
    repair.addEventListener('click', (event) => {
      event.stopPropagation();
      repair.disabled = true;
      net.send({ t: 'estate-repair', kind: item.kind, cityId: item.cityId, x: item.x, y: item.y });
    });
  }
  const remove = document.createElement('button');
  remove.type = 'button';
  remove.className = 'ghost';
  remove.textContent = '拆除';
  if (item.inBattle) {
    remove.disabled = true;
    remove.title = '交战中';
  } else {
    remove.title = '按建造折损 20% 退款';
    remove.addEventListener('click', (event) => {
      event.stopPropagation();
      remove.disabled = true;
      net.send({ t: 'estate-demolish', kind: item.kind, cityId: item.cityId, x: item.x, y: item.y });
    });
  }
  const top = document.createElement('div');
  top.className = 'defense-fort-top';
  top.append(name, stat);
  const meter = document.createElement('div');
  meter.className = 'defense-fort-meter';
  const meterFill = document.createElement('span');
  meterFill.style.width = `${max > 0 ? Math.round((Math.min(left, max) / max) * 100) : 0}%`;
  meter.append(meterFill);
  const actions = document.createElement('div');
  actions.className = 'defense-fort-actions';
  actions.append(repair, remove);
  const cd = document.createElement('div');
  cd.className = 'defense-fort-cd-row';
  cd.hidden = !cooling;
  const track = document.createElement('div');
  track.className = 'defense-fort-cd';
  track.dataset.repairTrack = '1';
  track.dataset.repairUntil = String(cooling ? (item.repairUntil || 0) : 0);
  track.dataset.repairTotal = String(cooling ? (item.repairCooldownMs || 0) : 0);
  const fill = document.createElement('span');
  fill.className = 'defense-fort-cd-fill';
  fill.dataset.repairFill = '1';
  const timeLabel = document.createElement('em');
  timeLabel.className = 'defense-fort-cd-label';
  timeLabel.dataset.repairLabel = '1';
  if (cooling) {
    fill.style.width = `${Math.round(fortressRepairRatio(item.repairUntil, item.repairCooldownMs, Date.now()) * 100)}%`;
    const remain = Math.max(0, (item.repairUntil || 0) - Date.now());
    timeLabel.textContent = remain > 0 ? `${Math.ceil(remain / 1000)}秒` : '';
  }
  track.append(fill, timeLabel);
  cd.append(track);
  li.append(top, meter, cd, actions);
  bindCardBonusTip(li, estateCardBonusText(item));
}

function refreshEstateModal(kind, city) {
  const ui = ESTATE_UI[kind];
  if (!ui) return;
  const mask = document.getElementById(ui.mask);
  if (!mask) return;
  const current = city && city.id === mask.dataset.cityId
    ? city
    : (selectedCity() && selectedCity().id === mask.dataset.cityId ? selectedCity() : null);
  if (!current) return;
  const rules = estateRulesOf(kind);
  const hint = document.getElementById(ui.hint);
  const cancelPickBtn = document.getElementById(ui.cancel);
  if (hint) {
    hint.textContent = rules.defense > 0
      ? `建造 ${rules.buildMoney} 钱 · 防御 ${rules.defense} · ${ui.bonus} +${rules.bonus}% · 修复 ${rules.repairMoney} 钱${estateCooldownText(rules.repairCooldownMs)}`
      : `本局不能建造${ui.label}`;
  }
  if (cancelPickBtn) {
    cancelPickBtn.hidden = !(fortressPick.active && fortressPick.kind === kind && fortressPick.cityId === current.id);
  }
  const list = document.getElementById(ui.list);
  const count = document.getElementById(ui.count);
  const items = cityEstateItems(current, kind);
  if (count) count.textContent = String(items.length);
  if (list) {
    const slot = list.closest('.pp-outdoor-built-slot');
    if (slot) slot.hidden = items.length === 0;
    if (!items.length) {
      releaseCardBonusTips(list);
      list.replaceChildren();
    } else {
      const cards = [...list.querySelectorAll('.defense-fort-card')];
      const same = cards.length === items.length
        && cards.every((card, index) => card.dataset.buildId === estateCardKey(items[index]) && card.dataset.bonusTip === '1');
      if (same) {
        cards.forEach((card, index) => {
          const item = items[index];
          const left = Math.max(0, Math.round(Number(item.defenseLeft) || 0));
          const max = Math.max(0, Math.round(Number(item.defenseMax) || 0));
          const stat = card.querySelector('.defense-fort-stat');
          if (stat) stat.textContent = `${left}/${max}`;
          const fill = card.querySelector('.defense-fort-meter > span');
          if (fill) fill.style.width = `${max > 0 ? Math.round((Math.min(left, max) / max) * 100) : 0}%`;
          card.classList.toggle('is-broken', left <= 0);
        });
      } else {
        renderList(list, items, '', paintEstateCard);
      }
    }
  }
}

function openEstateModal(kind, city) {
  const ui = ESTATE_UI[kind];
  if (!ui) return;
  const existing = document.getElementById(ui.mask);
  if (existing && city && existing.dataset.cityId === city.id) {
    refreshEstateModal(kind, city);
    return;
  }
  existing?.remove();
  if (!city || city.isVassal === true) return;
  const mask = document.createElement('div');
  mask.id = ui.mask;
  mask.className = 'modal-mask';
  mask.dataset.cityId = city.id || '';
  const card = document.createElement('div');
  card.className = 'modal-card manage-action-modal';
  const body = document.createElement('div');
  body.className = 'manage-modal-body defense-body';
  const list = document.createElement('ul');
  list.id = ui.list;
  list.className = 'defense-fort-list';
  body.append(list);
  card.append(body);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  mask.append(card);
  presentBuildSubPane(mask, ui.pane);
  refreshEstateModal(kind, city);
}

export function initPlayerPanel() {
  bindOfficeDrag();
  window.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !fortressPick.active) return;
    stopFortressPick();
    refreshFortressModal(selectedCity());
    refreshEstateModal('farm', selectedCity());
    refreshEstateModal('market', selectedCity());
    refreshOutdoorBuildCards(selectedCity());
  });
  registerCityView('transport', renderTransportView);
  if (!transportDestPickBound) {
    transportDestPickBound = true;
    window.addEventListener('rts:map-city', onTransportMapCity);
  }
  window.addEventListener('rts:city-info-hidden', () => {
    if (isSlitOpen(refs.playerPanel)) setPanelOpen(false);
  });
  window.addEventListener('rts:open-city-ops', (event) => {
    const detail = event.detail || {};
    openOwnCityView(detail.cityId, detail.view);
  });
  window.addEventListener('rts:focus-city', (event) => {
    const detail = event.detail || {};
    if (detail.closeCityOps === true) {
      if (cityOpsOpen()) closePlayerPanel();
      return;
    }
    focusCityPanelFromMap(detail.cityId);
  });
  const outTab = document.getElementById('ppTransportTabOut');
  const inTab = document.getElementById('ppTransportTabIn');
  if (outTab && outTab.dataset.bound !== '1') {
    outTab.dataset.bound = '1';
    outTab.addEventListener('click', () => {
      transportSubTab = 'out';
      renderTransportView();
    });
  }
  if (inTab && inTab.dataset.bound !== '1') {
    inTab.dataset.bound = '1';
    inTab.addEventListener('click', () => {
      transportSubTab = 'in';
      renderTransportView();
    });
  }
  if (!recruitTicker) recruitTicker = setInterval(tickPanelCooldowns, 200);
  window.addEventListener('rts:shields', () => {
    if (!cityPanelOpen()) return;
    const selected = cityList().find((city) => city && city.id === selectedCityId) || null;
    renderManageActions(selected);
  });
  window.addEventListener('rts:redraw', () => {
    const selected = panelCities().find((city) => city && city.id === selectedCityId) || null;
    syncDefenseAlertDots(selected);
    if (!cityPanelOpen()) return;
    paintCityStats(selected);
    if (activeView === 'build' || activeView === 'scheme' || document.getElementById('cityDefenseMask') || document.getElementById('cityFortressMask')) renderPlayerPanel();
  });
  onNpcState(() => {
    if (activeView === 'detail' && manageModalKind === 'office') renderNpcView();
  });
  if (!cityResizeBound) {
    cityResizeBound = true;
    window.addEventListener('resize', () => {
      if (!cityPanelOpen()) return;
      const next = fitCityPageSize();
      if (next !== cityPageSize) {
        cityPageSize = next;
        renderPlayerPanel();
      }
    });
  }
  onPanelOpen((source) => {
    if (source !== 'player') setPanelOpen(false);
    if (source !== 'tasks') setTaskPanelOpen(false);
  });
  document.addEventListener('rts-city-tab', () => {
    renderPlayerPanel();
  });
  document.addEventListener('rts-faction-opened', () => {
    if (cityRosterOpen()) renderPlayerPanel();
  });
  const taskBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="tasks"]');
  if (taskBtn && taskBtn.dataset.bound !== '1') {
    taskBtn.dataset.bound = '1';
    taskBtn.addEventListener('click', toggleTaskPanel);
  }
  if (refs.ppTaskCity && refs.ppTaskCity.dataset.bound !== '1') {
    refs.ppTaskCity.dataset.bound = '1';
    refs.ppTaskCity.addEventListener('change', () => {
      taskCityFilter = refs.ppTaskCity.value;
      renderTransportTasks();
    });
  }
  if (refs.taskPanel && refs.taskPanel.dataset.tabsBound !== '1') {
    refs.taskPanel.dataset.tabsBound = '1';
    refs.taskPanel.addEventListener('click', (event) => {
      const tab = event.target instanceof Element ? event.target.closest('[data-task-tab]') : null;
      if (!tab || !TASK_TABS.some((item) => item.id === tab.dataset.taskTab)) return;
      taskKindFilter = tab.dataset.taskTab;
      renderTransportTasks();
    });
  }
  if (refs.ppViewTabs && refs.ppViewTabs.dataset.bound !== '1') {
    refs.ppViewTabs.dataset.bound = '1';
    refs.ppViewTabs.addEventListener('click', (event) => {
      const tab = event.target instanceof Element ? event.target.closest('.pp-view-tab') : null;
      if (!tab || tab.disabled || !refs.ppViewTabs.contains(tab)) return;
      setActiveView(tab.dataset.view || 'detail');
    });
  }
  net.on('recruit-boost', (msg) => {
    myRecruitBoost.until = Number(msg && msg.until) || 0;
    myRecruitBoost.percent = myRecruitBoost.until > serverNowMs()
      ? Math.max(0, Math.round(Number(msg && msg.percent) || 20))
      : 0;
    const city = cityList().find((item) => item.id === selectedCityId) || null;
    paintRecruitProgress(city);
    if (refs.taskPanel && !refs.taskPanel.classList.contains('hidden')) renderTransportTasks();
  });
  if (refs.ppOpenRecruitBtn && refs.ppOpenRecruitBtn.dataset.bound !== '1') {
    refs.ppOpenRecruitBtn.dataset.bound = '1';
    refs.ppOpenRecruitBtn.addEventListener('click', () => openRecruitModal());
  }
  const officeTab = document.getElementById('ppOfficeTab');
  if (officeTab && officeTab.dataset.bound !== '1') {
    officeTab.dataset.bound = '1';
    officeTab.addEventListener('click', () => {
      if (officeTab.disabled) return;
      showOfficePane();
    });
  }
  onBuildSubTabChange((tab) => {
    if (tab !== 'construct') {
      document.getElementById('cityDefenseMask')?.remove();
      if (fortressPick.active) stopFortressPick();
    }
    if (tab !== 'built') {
      document.getElementById('cityFortressMask')?.remove();
      document.getElementById('cityFarmMask')?.remove();
      document.getElementById('cityMarketMask')?.remove();
    }
    const city = selectedCity();
    if (tab === 'construct') {
      openDefenseModal(city);
      renderOutdoorBuildCards(city);
    }
    if (tab === 'built') showOutdoorBuilt(city);
  });
  if (refs.ppAbandonCityBtn && refs.ppAbandonCityBtn.dataset.bound !== '1') {
    refs.ppAbandonCityBtn.dataset.bound = '1';
    refs.ppAbandonCityBtn.addEventListener('click', confirmAbandonCity);
  }
  if (refs.ppMoveCapitalBtn && refs.ppMoveCapitalBtn.dataset.bound !== '1') {
    refs.ppMoveCapitalBtn.dataset.bound = '1';
    refs.ppMoveCapitalBtn.addEventListener('click', () => openMoveCapitalPane());
  }
  if (refs.ppRecruitAmount) {
    refs.ppRecruitAmount.addEventListener('input', () => {
      recruitNotice = '';
      const selected = cityList().find((city) => city.id === selectedCityId) || null;
      renderRecruit(selected);
    });
  }
  if (refs.ppRecruitBtn) {
    refs.ppRecruitBtn.addEventListener('click', () => {
      const selected = cityList().find((city) => city.id === selectedCityId) || null;
      sendRecruit(selected);
    });
  }
  net.on('recruit-result', (msg) => {
    recruitBusy = false;
    if (msg && msg.ok && msg.cityId) {
      const city = myCities.list.find((item) => item && item.id === msg.cityId);
      if (city) applyRecruitResult(city, msg);
      if (msg.cancelled === true) {
        setManageModalNote(recruitModalMask, '招兵已取消', true);
        renderPlayerPanel();
        paintRecruitProgress(city);
        renderTransportTasks();
        return;
      }
      setManageModalNote(recruitModalMask, '已成功创建招兵', true);
      paintRecruitProgress(city);
      renderTransportTasks();
      return;
    }
    setManageModalNote(recruitModalMask, msg && msg.text ? String(msg.text) : '招兵未开始', false);
    const city = msg && msg.cityId ? myCities.list.find((item) => item && item.id === msg.cityId) : null;
    paintRecruitProgress(city);
  });
  net.on('city-defense-result', (msg) => {
    const mask = document.getElementById('cityDefenseMask');
    const repair = msg && msg.action === 'repair';
    const ok = !!(msg && msg.ok);
    const text = ok
      ? (repair ? '已成功修复城防' : '已成功提升城防')
      : String((msg && msg.text) || (repair ? '城防没有修复' : '城防没有提升'));
    setManageModalNote(defenseNoteHost(), text, ok);
    refreshDefenseModal(selectedCity());
  });
  net.on('fortress-result', (msg) => {
    const mask = document.getElementById('cityFortressMask');
    const ok = !!(msg && msg.ok);
    const text = String((msg && msg.text) || (ok ? '堡垒已更新' : '堡垒没有变更'));
    if (mask) setManageModalNote(mask, text, ok);
    forgetOutdoorPending(msg);
    if (ok && msg.action !== 'build') stopFortressPick();
    renderPlayerPanel();
  });
  net.on('estate-result', (msg) => {
    const kind = msg && msg.kind === 'market' ? 'market' : 'farm';
    const mask = document.getElementById(kind === 'market' ? 'cityMarketMask' : 'cityFarmMask');
    const ok = !!(msg && msg.ok);
    const label = kind === 'market' ? '市场' : '农庄';
    const text = String((msg && msg.text) || (ok ? `${label}已更新` : `${label}没有变更`));
    if (mask) setManageModalNote(mask, text, ok);
    forgetOutdoorPending(msg);
    if (ok && msg.action !== 'build') stopFortressPick();
    renderPlayerPanel();
  });
  net.on('transport-tasks', (msg) => {
    const rows = Array.isArray(msg && msg.tasks) ? msg.tasks : [];
    transportTasks = rows.filter((task) => task && !(task.status === 'done' && task.periodic !== true));
    const incoming = Array.isArray(msg && msg.incoming) ? msg.incoming : [];
    incomingTransportTasks = incoming.filter((task) => task && !(task.status === 'done' && task.periodic !== true));
    renderTransportTasks();
    if (activeView === 'transport') {
      const city = cityList().find((item) => item && item.id === selectedCityId) || null;
      renderIncomingList(city);
      renderOutgoingList(city);
    }
  });
  net.on('transport-task-result', (msg) => {
    const mask = document.getElementById('transportTaskMask');
    const error = mask && mask.querySelector('.transport-task-error');
    const targetBtn = mask && mask.querySelector('.transport-dest-btn');
    if (msg && msg.ok === false) {
      if (error) error.textContent = '';
      clearTransportNoteTimers();
      setTransportSuccessTools(mask, false);
      setManageModalNote(mask, String(msg.text || '运输任务没有创建'), false);
      if (targetBtn) targetBtn.disabled = false;
      return;
    }
    showTransportSuccessNote(mask);
    const city = cityList().find((item) => item && item.id === selectedCityId) || null;
    renderOutgoingList(city);
  });
  const meBtns = refs.gameOps ? refs.gameOps.querySelectorAll('[data-action="me"]') : [];
  for (const meBtn of meBtns) {
    if (meBtn.dataset.playerPanelBound === '1') continue;
    meBtn.dataset.playerPanelBound = '1';
    meBtn.addEventListener('click', togglePlayerPanel);
  }
}
