/**
 * 「计谋」子视图（城池面板内）+ 幕府技能
 *
 * 当前城池已建成的每座幕府单独一页，左侧竖排按钮用幕府名称切换。每座幕府的技能冷却各自计算。
 * 情报、盗窃、策反、放火、宣传的冷却都按真实毫秒计算。宣传结束时获得游戏规则里配置的荣誉。
 *
 * 技能执行统一由服务端校验和结算；客户端只负责目标选择、冷却扇形和结果弹窗。
 */

import { net } from '../net.js';
import { acceptHoverTip } from '../longPressTip.js';
import { toLayoutX, toLayoutY } from '../stageScale.js';
import { RESOURCE_LABELS, paintResourceValues } from '../resourceKinds.js';
import {
  daggerCityPick,
  schemeCityPick,
  getGameMap,
  hasEnteredGame,
  lobby,
  lordHexPick,
  me,
  myBuildings,
  myDailyOutput,
  neutralCities,
  occupationShieldOf,
  refs,
  relations,
  roundClock,
  roundRoster,
  tileCodeAt,
  tileIndexOfCode,
} from './state.js';
import { focusBuildConstruct } from './buildPanel.js';
import { chineseOrdinal, cityOpsOpen, registerCityView, selectedCity } from './playerPanel.js';
import { showNotice } from './march.js';
import { badgeForPlayer, NEUTRAL_BADGE } from './factionBadge.js';

let selectedOfficeCityId = '';
let selectedOfficeSlot = 0;
/** 阻断、宣传点开后，内容显示在操作区，不再弹窗。 */
let schemeOpsSkill = '';
let blockOpsText = null;

const COST_LABELS = {
  money: '钱',
  food: '粮',
  troops: '兵',
  premium: '元宝',
  honor: '荣誉',
};

const COOLDOWN_KEYS = ['intel', 'steal', 'incite', 'fire', 'publicity'];

// 后台技能 key 与面板文案的对应；后台没勾选的 key 不会出现在面板里
const SKILL_META = {
  fire: { mark: '火', name: '放火', desc: '指定焚毁目标城池的一座已建成建筑' },
  incite: { mark: '策', name: '策反', desc: '从目标城池策反兵力到自己名下' },
  steal: { mark: '盗', name: '盗窃', desc: '按后台配置比例偷取目标城池的钱或粮' },
  intel: { mark: '情', name: '情报', desc: '侦察目标城池资源、建筑与产出' },
  block: { mark: '阻', name: '阻断', desc: '开启后阻挡其他玩家对你使用计谋' },
  publicity: { mark: '宣', name: '宣传', desc: '立即获得荣誉，冷却结束前不能再次使用' },
};

const runtime = {
  config: null,
  cooldowns: {},
  block: { active: false, since: 0, paidDay: 0 },
  blocks: {},
  offices: [],
  daggerCities: [],
  daggerSuccessRate: 50,
  day: 0,
  offset: 0,
  observedAt: 0,
};

const skillNodes = new Map();
const pendingResults = [];
const FIRE_WALL_RESULT_DELAY_MS = 1500;
let tickTimer = null;
let resultVisible = false;
let visibleResultId = '';

/** 计谋视图是否真的可见：城池面板和计谋子视图都没被收起 */
function viewVisible() {
  return Boolean(
    refs.schemePanel &&
      !refs.schemePanel.classList.contains('hidden') &&
      cityOpsOpen(),
  );
}

function isShogunateEntry(entry) {
  return Boolean(entry) && (entry.id === 'shogunate' || entry.name === '幕府');
}

/** 火牛破敌已释放、还没在下一次放火成功时用掉 */
function fireOxArmed() {
  const mine = roundRoster.players.find((player) => player && player.id === me.id);
  const skills = mine && mine.lord && Array.isArray(mine.lord.skills) ? mine.lord.skills : [];
  return skills.some((row) => row && row.name === '火牛破敌' && (row.fireOx === true || String(row.status || '').includes('额外烧毁')));
}

function clearFireOx() {
  const mine = roundRoster.players.find((player) => player && player.id === me.id);
  const skills = mine && mine.lord && Array.isArray(mine.lord.skills) ? mine.lord.skills : [];
  for (const row of skills) {
    if (!row || row.name !== '火牛破敌') continue;
    row.fireOx = false;
    if (String(row.status || '').includes('额外烧毁')) row.status = '';
  }
}

const FIRE_WALL_TIP = '下一次放火成功时，波及周围非己方城池，无视阻断';

/** 火烧赤壁已释放、还没在下一次放火成功时用掉 */
function fireWallSkill() {
  const mine = roundRoster.players.find((player) => player && player.id === me.id);
  const skills = mine && mine.lord && Array.isArray(mine.lord.skills) ? mine.lord.skills : [];
  return skills.find((row) => row && row.name === '火烧赤壁' && (row.fireWall === true || String(row.status || '').includes('赤壁'))) || null;
}

function clearFireWall() {
  const mine = roundRoster.players.find((player) => player && player.id === me.id);
  const skills = mine && mine.lord && Array.isArray(mine.lord.skills) ? mine.lord.skills : [];
  for (const row of skills) {
    if (!row || row.name !== '火烧赤壁') continue;
    row.fireWall = false;
    if (String(row.status || '').includes('赤壁')) row.status = '';
  }
}

/** 旧建筑没有 cityId 时归当前主城，和城池面板、服务端同一口径 */
function primaryOwnCityId() {
  const mine = roundRoster.players.find((player) => player && player.id === me.id);
  const cities = mine && Array.isArray(mine.cities) ? mine.cities : [];
  const main = cities.find((city) => city && city.isMain === true);
  return String((main && main.id) || (cities[0] && cities[0].id) || '');
}

function shogunateCityId(entry) {
  if (entry && entry.cityId) return String(entry.cityId);
  return primaryOwnCityId();
}

/** 某个城池自己的幕府状态：已建成 / 建造中 */
function cityShogunateState(cityId) {
  const id = String(cityId || '');
  if (!id) return { built: false, pending: false };
  const built = (Array.isArray(myBuildings.completed) ? myBuildings.completed : []).some(
    (entry) => isShogunateEntry(entry) && shogunateCityId(entry) === id,
  );
  const pending = (Array.isArray(myBuildings.pending) ? myBuildings.pending : []).some(
    (entry) => isShogunateEntry(entry) && shogunateCityId(entry) === id,
  );
  return { built, pending };
}

function actingCity() {
  const city = selectedCity();
  return city && city.id ? city : null;
}

function shogunateDef() {
  return (Array.isArray(lobby.buildings) ? lobby.buildings : []).find((item) => item.id === 'shogunate') || null;
}

function configuredSkills() {
  const def = shogunateDef();
  const keys = def && Array.isArray(def.skills) ? def.skills : [];
  return keys
    .filter((key) => SKILL_META[key])
    .map((key) => ({ key, ...SKILL_META[key] }));
}

/** 后台勾选的幕府技能。宣传始终在列表里，冷却和荣誉数量来自游戏规则。 */
function panelSkills() {
  const skills = configuredSkills();
  if (!skills.some((skill) => skill.key === 'publicity')) {
    skills.push({ key: 'publicity', ...SKILL_META.publicity });
  }
  const publicity = skills.find((skill) => skill.key === 'publicity');
  const conf = configOf('publicity');
  if (publicity && conf && (conf.cooldownMs !== undefined || conf.cooldownDays !== undefined || conf.honor !== undefined)) {
    const honor = Math.max(0, Math.round(Number(conf.honor) || 0));
    const gain = `立即获得荣誉 ${honor}`;
    const pay = costText(costOf('publicity'));
    publicity.desc = pay === '免费' ? gain : `消耗 ${pay}，${gain}`;
  }
  const office = selectedOffice();
  const here = office && runtime.daggerCities.includes(String(office.cityId));
  if (here) {
    skills.push({
      key: 'dagger',
      mark: '匕',
      name: '图穷匕见',
      desc: `在地图上点击城池核心后直接发动。成功率 ${runtime.daggerSuccessRate}%。命中则视为攻破目标；未命中或被阻断则放出计谋的这座城视为被目标攻破。占领保护中的城池，以及领主、附庸、内阁成员的城池不能选择。主城弹出是否成为附庸的城破提示，副城由对方占有并弹出破城提示。`,
    });
  }
  return skills;
}

function cityNameById(id) {
  const players = Array.isArray(roundRoster.players) ? roundRoster.players : [];
  for (const player of players) {
    const cities = player && Array.isArray(player.cities) ? player.cities : [];
    const hit = cities.find((city) => city && city.id === id);
    if (hit && hit.name) return hit.name;
  }
  return '';
}

/** 建筑清单里的幕府。服务端还没下发办公室列表时先用它占位 */
function localShogunateOffices(cityId) {
  const completed = Array.isArray(myBuildings.completed) ? myBuildings.completed : [];
  const offices = [];
  const used = new Set();
  for (const entry of completed) {
    if (!isShogunateEntry(entry)) continue;
    if (shogunateCityId(entry) !== cityId) continue;
    let key = entry && entry.key ? String(entry.key) : '';
    if (!key || used.has(key)) key = `local-sg${offices.length + 1}`;
    used.add(key);
    offices.push({
      key,
      cityId,
      cityName: cityNameById(cityId) || '城池',
    });
  }
  return offices;
}

/** 当前城池的幕府。冷却和阻断都跟着服务端下发的这座幕府自己的 key */
function shogunateOffices() {
  const city = actingCity();
  const wanted = city ? String(city.id) : '';
  if (selectedOfficeCityId !== wanted) {
    selectedOfficeCityId = wanted;
    selectedOfficeSlot = 0;
  }
  const fromServer = runtime.offices.filter((office) => office && String(office.cityId || '') === wanted);
  const source = fromServer.length ? fromServer : localShogunateOffices(wanted);
  return source.map((office, slot) => ({
    slot,
    key: String(office.key || ''),
    cityId: wanted,
    cityName: office.cityName || cityNameById(wanted) || '城池',
    name: `幕府${chineseOrdinal(slot + 1)}`,
  }));
}

function officeButtonLabel(office) {
  return office.name || '幕府';
}

function selectedOffice() {
  const offices = shogunateOffices();
  return offices.find((office) => office.slot === selectedOfficeSlot) || offices[0] || null;
}

function officeCooldowns() {
  const office = selectedOffice();
  const bag = office && runtime.cooldowns ? runtime.cooldowns[office.key] : null;
  return bag && typeof bag === 'object' ? bag : {};
}

function configOf(kind) {
  const all = runtime.config;
  if (!all || typeof all !== 'object') return {};
  const item = all[kind];
  return item && typeof item === 'object' ? item : {};
}

function costParts(cost) {
  if (!cost || typeof cost !== 'object') return [];
  return Object.keys(COST_LABELS)
    .filter((key) => Number(cost[key]) > 0)
    .map((key) => (
      RESOURCE_LABELS[key]
        ? { kind: key, text: String(Number(cost[key])) }
        : { kind: '', text: `${COST_LABELS[key]} ${Number(cost[key])}` }
    ));
}

function costText(cost) {
  const parts = costParts(cost);
  return parts.length ? parts.map((part) => part.text && part.kind ? `${COST_LABELS[part.kind]} ${part.text}` : part.text).join('、') : '免费';
}

/** 消耗或所得。prefix 是前面的说明，四种资源用图标和对应颜色。 */
function paintCostLine(el, prefix, cost) {
  if (!el) return;
  const parts = costParts(cost);
  const stamp = `${prefix}|${parts.map((part) => `${part.kind}:${part.text}`).join(',')}`;
  if (el.dataset.resStamp === stamp) return;
  el.dataset.resStamp = stamp;
  el.replaceChildren();
  if (prefix) el.append(document.createTextNode(prefix));
  if (!parts.length) {
    el.append(document.createTextNode('免费'));
    return;
  }
  const values = document.createElement('span');
  paintResourceValues(values, parts);
  el.append(values);
}

function costOf(kind) {
  return configOf(kind).cost || {};
}

function cooldownDays(kind) {
  return Math.max(0, Number(configOf(kind).cooldownDays) || 0);
}

function gameDayMs() {
  return Math.max(1000, (Number(roundClock.daySeconds) || 10) * 1000);
}

function publicityConfiguredMs(conf) {
  const row = conf && typeof conf === 'object' ? conf : configOf('publicity');
  if (row.cooldownMs !== undefined && row.cooldownMs !== null && row.cooldownMs !== '') {
    return Math.max(0, Math.round(Number(row.cooldownMs) || 0));
  }
  const days = Math.max(0, Math.round(Number(row.cooldownDays) || 0));
  return days * gameDayMs();
}

function configuredCooldownMs(kind) {
  if (kind === 'publicity') return publicityConfiguredMs(configOf('publicity'));
  const conf = configOf(kind);
  if (conf.cooldownMs !== undefined && conf.cooldownMs !== null && conf.cooldownMs !== '') {
    return Math.max(0, Math.round(Number(conf.cooldownMs) || 0));
  }
  return Math.max(0, Number(conf.cooldownDays) || 0) * gameDayMs();
}

function configuredDurationMs(kind) {
  const conf = configOf(kind);
  if (conf.durationMs !== undefined && conf.durationMs !== null && conf.durationMs !== '') {
    return Math.max(0, Math.round(Number(conf.durationMs) || 0));
  }
  return 0;
}

/** 毫秒按当前对局的一天折成天。0 显示 0 天。 */
function formatSpanDays(ms) {
  const n = Math.max(0, Number(ms) || 0);
  if (n === 0) return '0 天';
  const days = n / gameDayMs();
  const rounded = Math.round(days * 100) / 100;
  const text = rounded.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${text} 天`;
}

function cooldownLeftMs(kind) {
  const item = officeCooldowns()[kind];
  if (!item) return 0;
  const readyAt = Number(item.readyAt) || 0;
  if (readyAt > 0) return Math.max(0, readyAt - serverNow());
  return Math.max(0, Math.round(Number(item.remainingMs) || 0));
}

function currentDay() {
  const fromClock = Number(roundClock.day);
  if (Number.isFinite(fromClock) && fromClock > 0) return fromClock;
  return Math.max(0, Number(runtime.day) || 0);
}

function serverNow() {
  return Date.now() + (Number(roundClock.serverOffsetMs) || Number(runtime.offset) || 0);
}

/** 这座幕府这条技能还剩几天。按它自己的结束时刻算，不跟另一座幕府对齐 */
function cooldownLeft(kind) {
  const item = officeCooldowns()[kind];
  if (!item) return 0;
  const readyAt = Number(item.readyAt) || 0;
  if (readyAt > 0) {
    const leftMs = readyAt - serverNow();
    if (leftMs <= 0) return 0;
    const dayMs = Math.max(1000, (Number(roundClock.daySeconds) || 0) * 1000);
    return leftMs / dayMs;
  }
  return Math.max(0, Number(item.untilDay) - currentDay());
}

function officeBlockRow() {
  const office = selectedOffice();
  const row = office && runtime.blocks ? runtime.blocks[office.key] : null;
  return row && typeof row === 'object' ? row : null;
}

/** 按服务端下发的锚点推算剩余。关闭时 remainingMs 已冻结，不再往下减。 */
function blockClock() {
  const row = officeBlockRow();
  if (!row) return { phase: 'idle', left: 0, total: 0, running: false, blocking: false };
  let phase = row.phase || (row.active ? 'hold' : 'idle');
  let left = Math.max(0, Number(row.remainingMs) || 0);
  let total = Math.max(0, Number(row.totalMs) || 0);
  const running = !!row.running && (phase === 'duration' || phase === 'cooldown');
  if (running) {
    const asOf = Number(row.asOf) || serverNow();
    left = Math.max(0, left - (serverNow() - asOf));
  }
  if (running && phase === 'duration' && left <= 0) {
    const cool = Math.max(0, Math.round(Number(configOf('block').cooldownMs) || 0));
    if (cool > 0) {
      phase = 'cooldown';
      total = cool;
      left = cool;
    } else {
      phase = 'idle';
      left = 0;
    }
  } else if (running && phase === 'cooldown' && left <= 0) {
    left = 0;
    running = false;
  }
  const blocking = phase === 'hold'
    ? !!(row.engaged || row.blocking || row.active)
    : phase === 'duration' && left > 0 && !!row.engaged;
  return { phase, left, total, running, blocking, needsPay: !!row.needsPay };
}

/** 当前这座幕府的阻断是否正在挡住别人的计谋。 */
function officeBlockActive() {
  return blockClock().blocking;
}

/**
 * 读条进度 0–1。优先用服务端给出的结束时刻，在当天内按经过时间连续减少，
 * 避免只在换天时整段跳变。
 */
function cooldownFraction(kind) {
  const item = officeCooldowns()[kind];
  if (!item) return 0;
  const readyAt = Number(item.readyAt) || 0;
  const totalMs = Number(item.totalMs) || 0;
  if (readyAt > 0 && totalMs > 0) {
    const left = readyAt - serverNow();
    if (left <= 0) return 0;
    return Math.min(1, left / totalMs);
  }
  const leftDays = cooldownLeft(kind);
  if (leftDays <= 0) return 0;
  const total = Math.max(1, Number(item.cooldownDays) || cooldownDays(kind) || 1);
  const dayMs = Math.max(1000, (Number(roundClock.daySeconds) || 0) * 1000);
  const started = Number(roundClock.dayStartedAt) || 0;
  const progress = dayMs > 0 && started > 0
    ? Math.max(0, Math.min(0.999, (serverNow() - started) / dayMs))
    : 0;
  return Math.max(0, Math.min(1, (leftDays - progress) / total));
}

function formatCooldown(kind) {
  return `${Math.max(1, Math.ceil(cooldownLeftMs(kind)))} 毫秒`;
}

/** 把服务端的计谋运行态合并到本地 */
function applySchemeState(msg) {
  if (!msg || typeof msg !== 'object') return;
  runtime.config = msg.config && typeof msg.config === 'object' ? msg.config : runtime.config;
  runtime.day = Number(msg.day) || Number(runtime.day) || 0;
  runtime.offset = Number(msg.now) - Date.now();
  runtime.blocks = msg.blocks && typeof msg.blocks === 'object' ? msg.blocks : {};
  runtime.actives = msg.actives && typeof msg.actives === 'object' ? msg.actives : {};
  const anyBlock = Object.values(runtime.blocks).some((row) => row && row.active);
  runtime.block = {
    active: !!(msg.block && msg.block.active) || anyBlock,
    since: Number(msg.block && msg.block.since) || 0,
    paidDay: Number(msg.block && msg.block.paidDay) || 0,
  };
  const cooldowns = msg.cooldowns && typeof msg.cooldowns === 'object' ? msg.cooldowns : {};
  runtime.cooldowns = cooldowns;
  if (Array.isArray(msg.offices)) {
    runtime.offices = msg.offices
      .filter((office) => office && office.key)
      .map((office) => ({
        key: String(office.key),
        cityId: String(office.cityId || ''),
        cityName: office.cityName || '',
      }));
  }
  runtime.daggerCities = Array.isArray(msg.daggerCities) ? msg.daggerCities.map((id) => String(id)) : [];
  const daggerRate = Number(msg.daggerSuccessRate);
  runtime.daggerSuccessRate = Number.isFinite(daggerRate)
    ? Math.max(0, Math.min(100, Math.round(daggerRate)))
    : 50;
  if (viewVisible()) {
    renderSchemePanel();
  } else {
    updateBlockBanner();
  }
}

function renderSkillCards(skills) {
  if (!refs.schemeSkills) return;
  const keys = skills.map((skill) => skill.key).join('\u0001');
  const shown = [...refs.schemeSkills.querySelectorAll('.scheme-skill-card')].map((button) => button.dataset.skill || '').join('\u0001');
  if (keys && keys === shown && skillNodes.size === skills.length) {
    for (const skill of skills) {
      const node = skillNodes.get(skill.key);
      if (node) node.button.dataset.desc = skill.desc || '';
    }
    updateCooldownUI();
    return;
  }
  skillNodes.clear();
  refs.schemeSkills.replaceChildren();
  if (!skills.length) {
    const empty = document.createElement('div');
    empty.className = 'pp-empty scheme-empty';
    empty.textContent = '管理后台暂未为幕府勾选技能';
    refs.schemeSkills.append(empty);
    return;
  }
  for (const skill of skills) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scheme-skill-card';
    button.dataset.skill = skill.key;
    button.setAttribute('aria-label', `${skill.name}：点击使用`);

    const ring = document.createElement('span');
    ring.className = 'scheme-skill-ring';
    const mark = document.createElement('span');
    mark.className = 'scheme-skill-mark';
    mark.textContent = skill.mark;
    ring.append(mark);

    const body = document.createElement('span');
    body.className = 'scheme-skill-body';
    const head = document.createElement('span');
    head.className = 'scheme-skill-head';
    const name = document.createElement('strong');
    name.className = 'scheme-skill-name';
    name.textContent = skill.name;
    head.append(name);
    const cooldown = document.createElement('span');
    cooldown.className = 'scheme-skill-meta';
    const duration = document.createElement('span');
    duration.className = 'scheme-skill-meta';
    const cost = document.createElement('span');
    cost.className = 'scheme-skill-cost';
    paintCostLine(cost, '消耗 ', costOf(skill.key));
    body.append(head, cooldown, duration, cost);
    button.dataset.desc = skill.desc || '';

    button.append(ring, body);
    button.addEventListener('click', () => onSkillClick(skill));
    button.addEventListener('mouseenter', () => {
      if (!acceptHoverTip(button)) return;
      showSkillTip(button);
    });
    button.addEventListener('mouseleave', hideSkillTip);
    button.addEventListener('focus', () => {
      if (!acceptHoverTip(button)) return;
      showSkillTip(button);
    });
    button.addEventListener('blur', hideSkillTip);
    refs.schemeSkills.append(button);
    skillNodes.set(skill.key, { button, ring, cooldown, duration, cost });
  }
  updateCooldownUI();
}

function blockSwitchOn(clock = blockClock()) {
  return !!clock.running || (clock.phase === 'hold' && clock.blocking);
}

function updateBlockBanner() {
  if (!refs.schemeBlockBanner) return;
  const clock = blockClock();
  const show = clock.needsPay || clock.phase === 'duration' || clock.phase === 'cooldown' || (clock.phase === 'hold' && clock.blocking);
  refs.schemeBlockBanner.classList.toggle('hidden', !show);
  if (!show) return;
  if (clock.needsPay) {
    refs.schemeBlockBanner.textContent = '冷却结束，这座城库存不足，阻断已暂停';
  } else if (clock.phase === 'duration') {
    refs.schemeBlockBanner.textContent = clock.running
      ? `阻断生效中 · 剩余 ${Math.ceil(clock.left)} 毫秒`
      : `阻断已暂停 · 持续时间还剩 ${Math.ceil(clock.left)} 毫秒`;
  } else if (clock.phase === 'cooldown') {
    refs.schemeBlockBanner.textContent = clock.running
      ? `冷却中 · 剩余 ${Math.ceil(clock.left)} 毫秒，阻断不生效`
      : `冷却已暂停 · 还剩 ${Math.ceil(clock.left)} 毫秒`;
  } else {
    const cost = costText(costOf('block'));
    refs.schemeBlockBanner.textContent = `阻断已开启 · 每天自动扣除 ${cost}，资源不足自动关闭`;
  }
}

function updateCooldownUI() {
  updateBlockBanner();
  for (const [kind, node] of skillNodes) {
    const blockClockView = kind === 'block' ? blockClock() : null;
    const ratio = blockClockView
      ? (blockClockView.total > 0 ? Math.min(1, blockClockView.left / blockClockView.total) : 0)
      : cooldownFraction(kind);
    const cooling = !blockClockView && ratio > 0.001;
    const blockOn = kind === 'block' && officeBlockActive();
    node.ring.style.setProperty('--angle', `${(ratio * 360).toFixed(2)}deg`);
    node.ring.classList.toggle('cooling', cooling);
    node.ring.classList.toggle('is-duration', !!(blockClockView && blockClockView.phase === 'duration' && ratio > 0));
    node.ring.classList.toggle('is-cooldown', !!(blockClockView && blockClockView.phase === 'cooldown' && ratio > 0));
    node.button.classList.toggle('block-active', blockOn);
    node.button.disabled = cooling;
    if (node.cooldown) node.cooldown.textContent = `冷却 ${formatSpanDays(configuredCooldownMs(kind))}`;
    if (node.duration) node.duration.textContent = `持续 ${formatSpanDays(configuredDurationMs(kind))}`;
    paintCostLine(node.cost, '消耗 ', costOf(kind));
  }
  syncBlockOpsText();
}

let skillTipEl = null;

function ensureSkillTip() {
  if (skillTipEl) return skillTipEl;
  skillTipEl = document.createElement('div');
  skillTipEl.className = 'scheme-skill-tip';
  skillTipEl.hidden = true;
  document.body.append(skillTipEl);
  window.addEventListener('scroll', hideSkillTip, true);
  return skillTipEl;
}

function showSkillTip(button) {
  const text = button && button.dataset ? button.dataset.desc : '';
  if (!text) return;
  const tip = ensureSkillTip();
  tip.textContent = text;
  tip.hidden = false;
  const rect = button.getBoundingClientRect();
  const box = tip.getBoundingClientRect();
  const width = box.width || tip.offsetWidth;
  const height = box.height || tip.offsetHeight;
  let left = rect.left;
  let top = rect.bottom + 6;
  if (left + width > window.innerWidth - 8) left = window.innerWidth - width - 8;
  if (left < 8) left = 8;
  if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
  tip.style.left = `${toLayoutX(left)}px`;
  tip.style.top = `${toLayoutY(top)}px`;
}

function hideSkillTip() {
  if (skillTipEl) skillTipEl.hidden = true;
}

function renderOfficeSwitch(offices) {
  if (!refs.schemeOfficeSwitch) return;
  const current = selectedOffice();
  selectedOfficeSlot = current ? current.slot : 0;
  refs.schemeOfficeSwitch.classList.toggle('hidden', offices.length === 0);
  refs.schemeOfficeSwitch.dataset.officeCount = String(offices.length);
  refs.schemeOfficeSwitch.replaceChildren();
  for (const office of offices) {
    const label = officeButtonLabel(office);
    const active = office.slot === selectedOfficeSlot;
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `pp-transport-btn scheme-office-btn${active ? ' is-active' : ''}`;
    button.textContent = label;
    button.title = `${office.cityName} · ${label}`;
    button.dataset.officeSlot = String(office.slot);
    button.dataset.officeMark = chineseOrdinal(office.slot + 1);
    button.setAttribute('role', 'tab');
    button.setAttribute('aria-label', label);
    button.setAttribute('aria-selected', active ? 'true' : 'false');
    button.addEventListener('click', () => {
      selectedOfficeCityId = office.cityId;
      selectedOfficeSlot = office.slot;
      renderSchemePanel();
    });
    refs.schemeOfficeSwitch.append(button);
  }
}

function fireBuildingChoices() {
  return (Array.isArray(lobby.buildings) ? lobby.buildings : [])
    .filter((item) => item && item.id && item.enabled !== false);
}

function renderSchemeOps() {
  const section = refs.schemeOpsSection;
  const body = refs.schemeOpsBody;
  if (!section || !body) return;
  const usable = !!(refs.schemeSkillsSection && !refs.schemeSkillsSection.classList.contains('hidden'));
  section.classList.toggle('hidden', !usable);
  body.replaceChildren();
  blockOpsText = null;
  for (const [key, node] of skillNodes) {
    const picking = (schemeCityPick.active && schemeCityPick.skill === key) || schemeOpsSkill === key;
    node.button.classList.toggle('is-picking', picking);
  }
  if (!usable) return;
  if (schemeCityPick.active && schemeCityPick.skill === 'fire') {
    renderFireOps(body);
    return;
  }
  if (schemeOpsSkill === 'block') {
    renderBlockOps(body);
    return;
  }
  if (schemeOpsSkill === 'publicity') renderPublicityOps(body);
}

function renderFireOps(body) {
  const hint = document.createElement('p');
  hint.className = 'scheme-ops-hint';
  const pickedName = schemeCityPick.buildingName || '建筑';
  const cityName = schemeCityPick.targetCityName || '';
  if (schemeCityPick.buildingId && cityName) hint.textContent = `已选择「${pickedName}」，目标「${cityName}」`;
  else if (schemeCityPick.buildingId) hint.textContent = `已选择「${pickedName}」，请点击地图上的城池`;
  else if (cityName) hint.textContent = `已选择「${cityName}」，选择要烧毁的建筑`;
  else hint.textContent = '选择要烧毁的建筑，再在地图上点选城池';
  body.append(hint);
  const buildings = fireBuildingChoices();
  if (!buildings.length) {
    const empty = document.createElement('p');
    empty.className = 'scheme-ops-hint';
    empty.textContent = '本局没有可选择的建筑';
    body.append(empty);
    return;
  }
  const list = document.createElement('div');
  list.className = 'scheme-ops-list';
  for (const building of buildings) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'scheme-ops-building';
    if (schemeCityPick.buildingId === building.id) button.classList.add('is-selected');
    button.textContent = building.name || building.id;
    button.addEventListener('click', () => chooseFireBuilding(building));
    list.append(button);
  }
  body.append(list);
}

function blockStatusText(clock) {
  if (clock.needsPay) return '冷却已结束。这座城的库存不够再次开启，阻断已暂停。补足后再次开启会支付消耗，并开始新的持续时间。';
  if (clock.phase === 'duration') {
    return clock.running
      ? `持续时间还剩 ${Math.ceil(clock.left)} 毫秒，阻断生效中。`
      : `持续时间已暂停，还剩 ${Math.ceil(clock.left)} 毫秒。再次开启会接着走。`;
  }
  if (clock.phase === 'cooldown') {
    return clock.running
      ? `持续时间已结束，冷却还剩 ${Math.ceil(clock.left)} 毫秒。冷却期间阻断不生效。`
      : `冷却已暂停，还剩 ${Math.ceil(clock.left)} 毫秒。再次开启会接着走完冷却。`;
  }
  return clock.blocking
    ? '这座幕府的阻断已开启：其他玩家对你城池使用的计谋会失败。'
    : '这座幕府的阻断已关闭。开启后其他玩家对你城池使用的计谋会失败。';
}

function blockHintText() {
  const blockDuration = Math.max(0, Math.round(Number(configOf('block').durationMs) || 0));
  const blockCooldown = Math.max(0, Math.round(Number(configOf('block').cooldownMs) || 0));
  const durationHint = blockDuration > 0
    ? `持续时间 ${blockDuration} 毫秒，这段时间用正常进度显示，阻断生效。`
    : '没有持续时间，开启后一直有效，直到手动关闭或资源不足。';
  const cooldownHint = blockDuration > 0 && blockCooldown > 0
    ? `持续时间结束后进入冷却 ${blockCooldown} 毫秒，用灰色进度显示，阻断不再生效。`
    : '没有接在持续时间后面的冷却。';
  return `关闭只停止阻断，并暂停当前的持续时间或冷却；再次开启会把剩下的时间走完。冷却走完后，若这座城的库存够开启消耗，会自动再开一轮；不够则暂停。${durationHint}${cooldownHint}`;
}

function syncBlockOpsText() {
  if (!blockOpsText || !blockOpsText.status.isConnected) return;
  const clock = blockClock();
  const on = blockSwitchOn(clock);
  blockOpsText.status.textContent = blockStatusText(clock);
  const resumeCost = !clock.needsPay && (clock.phase === 'duration' || clock.phase === 'cooldown');
  if (resumeCost) {
    if (blockOpsText.cost.dataset.resStamp !== 'resume') {
      blockOpsText.cost.dataset.resStamp = 'resume';
      blockOpsText.cost.textContent = '接着走剩余时间，不重复扣除开启消耗。';
    }
  } else {
    paintCostLine(blockOpsText.cost, '开启消耗：', costOf('block'));
  }
  blockOpsText.action.textContent = on ? '关闭阻断' : '开启阻断';
  blockOpsText.action.className = on ? 'ghost scheme-danger' : 'primary';
}

function renderBlockOps(body) {
  const status = document.createElement('p');
  status.className = 'scheme-modal-tip';
  const cost = document.createElement('p');
  cost.className = 'scheme-modal-cost';
  const hint = document.createElement('p');
  hint.className = 'scheme-modal-hint';
  hint.textContent = blockHintText();
  const actions = document.createElement('div');
  actions.className = 'scheme-ops-actions';
  const action = document.createElement('button');
  action.type = 'button';
  action.addEventListener('click', sendBlockFromOps);
  actions.append(action);
  body.append(status, cost, hint, actions);
  blockOpsText = { status, cost, action };
  syncBlockOpsText();
}

function renderPublicityOps(body) {
  const office = selectedOffice();
  const conf = configOf('publicity');
  const known = conf && (conf.cooldownMs !== undefined || conf.cooldownDays !== undefined || conf.honor !== undefined);
  const honor = Math.max(0, Math.round(Number(conf.honor) || 0));
  const ms = publicityConfiguredMs(conf);
  const intro = document.createElement('p');
  intro.className = 'scheme-modal-tip';
  intro.textContent = `对「${office ? office.cityName : '这座城'}」的这座幕府使用宣传。`;
  const costLine = document.createElement('p');
  costLine.className = 'scheme-modal-cost';
  costLine.textContent = !known
    ? '立即获得荣誉'
    : `立即获得荣誉 ${honor}${ms > 0 ? `，${ms} 毫秒内不能再次使用` : ''}`;
  body.append(intro, costLine);
  const pay = costText(costOf('publicity'));
  if (pay !== '免费') {
    const payLine = document.createElement('p');
    payLine.className = 'scheme-modal-hint';
    paintCostLine(payLine, '执行消耗：', costOf('publicity'));
    body.append(payLine);
  }
  const actions = document.createElement('div');
  actions.className = 'scheme-ops-actions';
  const start = document.createElement('button');
  start.type = 'button';
  start.className = 'primary';
  start.textContent = '开始';
  start.addEventListener('click', sendPublicityFromOps);
  actions.append(start);
  body.append(actions);
}

function showBlockOps() {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  const next = schemeOpsSkill === 'block' ? '' : 'block';
  cancelSchemeCityPick(true);
  schemeOpsSkill = next;
  renderSchemeOps();
}

function showPublicityOps() {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  if (cooldownLeftMs('publicity') > 0) {
    showNotice(`宣传冷却中，还需 ${Math.ceil(cooldownLeftMs('publicity'))} 毫秒`);
    return;
  }
  const next = schemeOpsSkill === 'publicity' ? '' : 'publicity';
  cancelSchemeCityPick(true);
  schemeOpsSkill = next;
  renderSchemeOps();
}

function sendBlockFromOps() {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  schemeOpsSkill = '';
  renderSchemeOps();
  net.send({ t: 'scheme-block', sourceCityId: office.cityId, buildingKey: office.key });
}

function sendPublicityFromOps() {
  const current = selectedOffice();
  if (!current) {
    showNotice('这座幕府已经不在了');
    return;
  }
  if (cooldownLeftMs('publicity') > 0) {
    showNotice(`宣传冷却中，还需 ${Math.ceil(cooldownLeftMs('publicity'))} 毫秒`);
    return;
  }
  schemeOpsSkill = '';
  renderSchemeOps();
  net.send({ t: 'scheme-publicity', sourceCityId: current.cityId, buildingKey: current.key });
  showNotice('宣传已结算');
}

function chooseFireBuilding(building) {
  if (!schemeCityPick.active || schemeCityPick.skill !== 'fire' || !building || !building.id) return;
  schemeCityPick.buildingId = String(building.id);
  schemeCityPick.buildingName = building.name || building.id;
  if (!schemeCityPick.targetCityId) {
    renderSchemeOps();
    showNotice(`已选择「${schemeCityPick.buildingName}」，请点击绿色闪烁的城池`);
    return;
  }
  tryCastFire();
}

function tryCastFire() {
  if (!schemeCityPick.active || schemeCityPick.skill !== 'fire') return;
  if (!schemeCityPick.buildingId || !schemeCityPick.targetCityId) {
    renderSchemeOps();
    return;
  }
  const payload = {
    t: 'scheme-fire',
    cityId: schemeCityPick.targetCityId,
    sourceCityId: schemeCityPick.sourceCityId,
    buildingKey: schemeCityPick.buildingKey,
    buildingId: schemeCityPick.buildingId,
  };
  cancelSchemeCityPick(true);
  net.send(payload);
  showNotice('已执行放火，结果已结算，冷却结束前不能再次使用');
}

/** 只列出当前城池的幕府，并用左侧竖排名称切换 */
export function renderSchemePanel() {
  if (!refs.schemePanel) return;
  const inRound = hasEnteredGame();
  const offices = inRound ? shogunateOffices() : [];
  const city = actingCity();
  const pending = city ? cityShogunateState(city.id).pending : false;
  const canUse = offices.length > 0;

  if (refs.schemeLockSection) refs.schemeLockSection.classList.toggle('hidden', canUse);
  if (refs.schemeSkillsSection) refs.schemeSkillsSection.classList.toggle('hidden', !canUse);
  if (refs.schemeBlockBanner && !canUse) refs.schemeBlockBanner.classList.add('hidden');
  renderOfficeSwitch(offices);

  if (!canUse) {
    if (refs.schemeLockHint) {
      refs.schemeLockHint.textContent = pending
        ? '幕府正在建造中，建成后才能使用幕府技能。'
        : '还没有幕府，不能使用幕府技能。请先在「建筑」的内城建造中建造幕府。';
    }
    if (refs.schemeBuildBtn) refs.schemeBuildBtn.textContent = '建造幕府';
    if (refs.schemeSkillCount) refs.schemeSkillCount.textContent = '0';
    renderSchemeOps();
    return;
  }

  const skills = panelSkills();
  if (refs.schemeSkillCount) refs.schemeSkillCount.textContent = String(skills.length);
  renderSkillCards(skills);
  renderSchemeOps();
  ensureCooldownPump();
}

/** 图穷匕见不能选领主、自己的附庸或内阁，以及同一领主下的内阁成员。 */
function daggerAllegianceKind(ownerId) {
  const id = String(ownerId || '');
  if (!id) return '';
  const rows = Array.isArray(relations.list) ? relations.list : [];
  const mine = String(me.id || '');
  const mineRow = rows.find((row) => row && String(row.vassalId) === mine);
  if (mineRow && String(mineRow.lordId) === id) return '领主';
  const down = rows.find((row) => row && String(row.lordId) === mine && String(row.vassalId) === id);
  if (down) return down.cabinet === true ? '内阁' : '附庸';
  if (mineRow && mineRow.lordId) {
    const peerCabinet = rows.find((row) => row
      && String(row.lordId) === String(mineRow.lordId)
      && String(row.vassalId) === id
      && row.cabinet === true);
    if (peerCabinet) return '内阁';
  }
  return '';
}

function daggerTargetAllowed(target) {
  if (!target || !target.ownerId) return false;
  if (occupationShieldOf(target.cityId)) return false;
  return !daggerAllegianceKind(target.ownerId);
}

function daggerTargetReason(target) {
  if (!target || !target.ownerId) return '图穷匕见只能对有人占领的城池使用';
  if (occupationShieldOf(target.cityId)) return `「${target.cityName || '这座城'}」处于占领保护，不能使用「图穷匕见」`;
  const kind = daggerAllegianceKind(target.ownerId);
  if (kind === '领主') return '不能对领主的城池使用「图穷匕见」';
  if (kind === '附庸') return '不能对附庸的城池使用「图穷匕见」';
  if (kind === '内阁') return '不能对内阁成员的城池使用「图穷匕见」';
  return '';
}

function cityTargetAt(x, y) {
  const map = getGameMap();
  if (!map || !Array.isArray(map.grid) || !Number.isInteger(x) || !Number.isInteger(y)) return null;
  const row = map.grid[y];
  if (!row) return null;
  const index = tileIndexOfCode(tileCodeAt(row, x));
  if (index < 0 || !map.cities || !map.cities[index]) return null;
  const city = map.cities[index];
  if (!city || !city.id) return null;
  const players = Array.isArray(roundRoster.players) ? roundRoster.players : [];
  const playerCityRows = (player) => {
    if (!player) return [];
    if (Array.isArray(player.cities) && player.cities.length) return player.cities;
    return player.city ? [player.city] : [];
  };
  let owner = null;
  for (const player of players) {
    if (playerCityRows(player).some((item) => item && item.id === city.id)) {
      owner = player;
      break;
    }
  }
  const own = !!(owner && owner.id === me.id);
  return {
    cityId: city.id,
    cityName: city.name || city.id,
    ownerId: own ? '' : (owner ? owner.id : ''),
    own,
    core: Number(city.x) === x && Number(city.y) === y,
  };
}

function cancelDaggerCityPick() {
  if (!daggerCityPick.active) return;
  daggerCityPick.active = false;
  daggerCityPick.sourceCityId = '';
  daggerCityPick.buildingKey = '';
  if (refs.canvas) refs.canvas.style.cursor = '';
  if (refs.opsHint) refs.opsHint.textContent = '';
  document.removeEventListener('keydown', onDaggerCityKey);
}

function onDaggerCityKey(event) {
  if (event.key !== 'Escape' || !daggerCityPick.active) return;
  cancelDaggerCityPick();
  showNotice('已取消图穷匕见');
}

const MAP_SCHEME_KEYS = new Set(['fire', 'incite', 'steal', 'intel']);

function factionPlayerIds() {
  const parent = new Map();
  for (const row of relations.list || []) {
    if (row && row.vassalId && row.lordId) parent.set(String(row.vassalId), String(row.lordId));
  }
  const rootOf = (id) => {
    let cursor = String(id || '');
    const seen = new Set();
    while (cursor && parent.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor);
      cursor = parent.get(cursor);
    }
    return cursor;
  };
  const mine = rootOf(me.id);
  const ids = new Set([mine]);
  for (const player of roundRoster.players || []) {
    if (player && rootOf(player.id) === mine) ids.add(String(player.id));
  }
  return ids;
}

/** 非己方势力：中立城，以及不属于同一宗主链的玩家城。 */
function schemeMapTargets() {
  const faction = factionPlayerIds();
  return targetCities().filter((city) => !city.ownerId || !faction.has(String(city.ownerId)));
}

function cancelSchemeCityPick(silent) {
  if (!schemeCityPick.active) return;
  const name = (SKILL_META[schemeCityPick.skill] && SKILL_META[schemeCityPick.skill].name) || '计谋';
  schemeCityPick.active = false;
  schemeCityPick.skill = '';
  schemeCityPick.sourceCityId = '';
  schemeCityPick.buildingKey = '';
  schemeCityPick.ids.clear();
  schemeCityPick.targetCityId = '';
  schemeCityPick.targetCityName = '';
  schemeCityPick.targetOwnerId = '';
  schemeCityPick.buildingId = '';
  schemeCityPick.buildingName = '';
  if (refs.canvas) refs.canvas.style.cursor = '';
  if (refs.opsHint) refs.opsHint.textContent = '';
  document.removeEventListener('keydown', onSchemeCityKey);
  window.dispatchEvent(new Event('rts:redraw'));
  renderSchemeOps();
  if (!silent) showNotice(`已取消${name}`);
}

function onSchemeCityKey(event) {
  if (event.key !== 'Escape' || !schemeCityPick.active) return;
  cancelSchemeCityPick(false);
}

function beginSchemeCityPick(skill) {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  if (cooldownLeftMs(skill.key) > 0) {
    showNotice(`${skill.name}冷却中，还需 ${Math.ceil(cooldownLeftMs(skill.key))} 毫秒`);
    return;
  }
  const targets = schemeMapTargets();
  if (!targets.length) {
    showNotice('没有可选择的城池');
    return;
  }
  if (schemeCityPick.active && schemeCityPick.skill === skill.key) {
    cancelSchemeCityPick(false);
    return;
  }
  cancelSchemeCityPick(true);
  cancelDaggerCityPick();
  schemeCityPick.active = true;
  schemeCityPick.skill = skill.key;
  schemeCityPick.sourceCityId = String(office.cityId);
  schemeCityPick.buildingKey = String(office.key);
  schemeCityPick.ids = new Set(targets.map((city) => String(city.cityId)));
  if (lordHexPick.active) lordHexPick.active = false;
  if (refs.canvas) refs.canvas.style.cursor = 'crosshair';
  if (refs.opsHint) {
    refs.opsHint.textContent = skill.key === 'fire'
      ? '放火：在操作里选择建筑，再点击绿色闪烁的城池核心（Esc 取消）'
      : `${skill.name}：点击绿色闪烁的城池核心（Esc 取消）`;
  }
  document.removeEventListener('keydown', onSchemeCityKey);
  document.addEventListener('keydown', onSchemeCityKey);
  window.dispatchEvent(new Event('rts:redraw'));
  renderSchemeOps();
  showNotice(skill.key === 'fire'
    ? '请在操作中选择要烧毁的建筑，再点击绿色闪烁的城池'
    : `请点击绿色闪烁的城池核心，发动「${skill.name}」`);
}

function onSchemeMapCity(event) {
  if (!schemeCityPick.active) return;
  if (!hasEnteredGame()) {
    cancelSchemeCityPick(true);
    return;
  }
  const detail = event.detail || {};
  const target = cityTargetAt(Number(detail.x), Number(detail.y));
  if (!target || detail.missing) {
    showNotice('请点击城池核心');
    return;
  }
  if (!target.core) {
    showNotice(`请点击「${target.cityName}」的核心格`);
    return;
  }
  const allowed = schemeCityPick.ids.has(String(target.cityId));
  if (!allowed) {
    showNotice('只能对非己方势力的城池使用');
    return;
  }
  if (schemeCityPick.skill === 'fire') {
    schemeCityPick.targetCityId = String(target.cityId);
    schemeCityPick.targetCityName = target.cityName || '';
    schemeCityPick.targetOwnerId = target.ownerId || '';
    if (!schemeCityPick.buildingId) {
      renderSchemeOps();
      showNotice(`已选择「${target.cityName}」，请在操作中选择要烧毁的建筑`);
      return;
    }
    tryCastFire();
    return;
  }
  const skillKey = schemeCityPick.skill;
  const skillName = (SKILL_META[skillKey] && SKILL_META[skillKey].name) || '计谋';
  const sourceCityId = schemeCityPick.sourceCityId;
  const buildingKey = schemeCityPick.buildingKey;
  const payload = { t: `scheme-${skillKey}`, cityId: target.cityId, sourceCityId, buildingKey };
  cancelSchemeCityPick(true);
  net.send(payload);
  showNotice(`已执行${skillName}，结果已结算，冷却结束前不能再次使用`);
}

function beginDaggerCityPick() {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  if (!runtime.daggerCities.includes(String(office.cityId))) {
    showNotice('这座城的幕府没有「图穷匕见」');
    return;
  }
  cancelSchemeCityPick(true);
  daggerCityPick.active = true;
  daggerCityPick.sourceCityId = String(office.cityId);
  daggerCityPick.buildingKey = String(office.key);
  if (lordHexPick.active) lordHexPick.active = false;
  if (refs.canvas) refs.canvas.style.cursor = 'crosshair';
  if (refs.opsHint) refs.opsHint.textContent = '图穷匕见：点击地图上的城池核心，立即发动（Esc 取消）';
  document.removeEventListener('keydown', onDaggerCityKey);
  document.addEventListener('keydown', onDaggerCityKey);
  showNotice('请点击地图上的城池核心，发动「图穷匕见」');
}

function onDaggerMapCity(event) {
  if (!daggerCityPick.active) return;
  if (!hasEnteredGame()) {
    cancelDaggerCityPick();
    return;
  }
  const detail = event.detail || {};
  const x = Number(detail.x);
  const y = Number(detail.y);
  const target = cityTargetAt(x, y);
  if (!target) {
    showNotice('请点击城池核心');
    return;
  }
  if (!target.core) {
    showNotice(`请点击「${target.cityName}」的核心格`);
    return;
  }
  if (target.own || !target.ownerId) {
    showNotice('图穷匕见只能对有人占领的城池使用');
    return;
  }
  const reason = daggerTargetReason(target);
  if (reason) {
    showNotice(reason);
    return;
  }
  const sourceCityId = daggerCityPick.sourceCityId;
  const buildingKey = daggerCityPick.buildingKey;
  cancelDaggerCityPick();
  net.send({ t: 'scheme-dagger', cityId: target.cityId, sourceCityId, buildingKey });
}

/** 地图上存在的全部城池，排除自己拥有的城池；没有城主的显示为中立城 */
function targetCities() {
  const players = Array.isArray(roundRoster.players) ? roundRoster.players : [];
  const playerCityRows = (player) => {
    if (!player) return [];
    if (Array.isArray(player.cities) && player.cities.length) return player.cities;
    return player.city ? [player.city] : [];
  };
  const mine = players.find((player) => player && player.id === me.id);
  const ownIds = new Set(playerCityRows(mine).map((city) => city && city.id).filter(Boolean));
  const owners = new Map();
  for (const player of players) {
    for (const city of playerCityRows(player)) {
      if (city && city.id) owners.set(city.id, player);
    }
  }

  const map = getGameMap();
  const rows = map && Array.isArray(map.cities) && map.cities.length ? map.cities : [];
  if (rows.length) {
    const list = [];
    for (const city of rows) {
      if (!city || !city.id || ownIds.has(city.id)) continue;
      const owner = owners.get(city.id);
      list.push({
        cityId: city.id,
        cityName: city.name || city.id,
        cityColor: city.color || '#7f8b93',
        playerName: owner ? owner.name || owner.id : '中立城',
        ownerId: owner ? owner.id : '',
        badge: owner ? badgeForPlayer(owner) : NEUTRAL_BADGE,
      });
    }
    return list;
  }

  // 地图数据尚未下发时退回按玩家城池拼列表，避免弹窗直接空掉
  const list = [];
  for (const player of players) {
    if (!player || player.id === me.id) continue;
    for (const city of playerCityRows(player)) {
      if (!city || !city.id) continue;
      list.push({
        cityId: city.id,
        cityName: city.name || city.id,
        cityColor: city.color || '#7f8b93',
        playerName: player.name || player.id,
        ownerId: player.id,
        badge: badgeForPlayer(player),
      });
    }
  }
  return list;
}

/** 目标城当前已建成的建筑；玩家城按建筑 cityId 过滤，中立城用服务端下发的运行态 */
function targetBuildingsOf(target) {
  if (!target || !target.cityId) return [];
  if (target.ownerId) {
    const owner = roundRoster.players.find((player) => player && player.id === target.ownerId);
    const completed = owner && owner.buildings && Array.isArray(owner.buildings.completed)
      ? owner.buildings.completed
      : [];
    return completed.filter((entry) => entry && entry.cityId === target.cityId);
  }
  const neutral = neutralCities.list.find((row) => row && row.cityId === target.cityId);
  return neutral && Array.isArray(neutral.buildings) ? neutral.buildings : [];
}

function openSchemeModal(title, bodyNode, actions) {
  const modal = document.getElementById('schemeModal');
  const titleEl = document.getElementById('schemeModalTitle');
  const body = document.getElementById('schemeModalBody');
  const actionBox = document.getElementById('schemeModalActions');
  if (!modal || !titleEl || !body || !actionBox) return;
  titleEl.replaceChildren();
  if (title && typeof title === 'object') {
    const label = document.createElement('span');
    label.textContent = title.text || '';
    titleEl.append(label);
    if (title.mark) {
      const mark = document.createElement('span');
      mark.className = 'scheme-modal-skill-mark';
      mark.textContent = `【${title.mark}】`;
      mark.title = title.tip || '';
      mark.setAttribute('aria-label', title.tip || title.mark);
      titleEl.append(mark);
    }
  } else {
    titleEl.textContent = title;
  }
  body.replaceChildren(bodyNode);
  actionBox.replaceChildren();
  for (const action of actions) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = action.className || 'ghost';
    button.textContent = action.label;
    button.addEventListener('click', action.onClick);
    actionBox.append(button);
  }
  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
}

function closeSchemeModal() {
  const modal = document.getElementById('schemeModal');
  if (!modal) return;
  modal.classList.add('hidden');
  modal.setAttribute('aria-hidden', 'true');
}

function infoRow(label, value) {
  const row = document.createElement('div');
  row.className = 'scheme-info-row';
  const key = document.createElement('span');
  key.textContent = label;
  const val = document.createElement('strong');
  val.textContent = value;
  row.append(key, val);
  return row;
}

function resourceInfoRow(label, parts) {
  const row = infoRow(label, '');
  const val = row.querySelector('strong');
  paintResourceValues(val, parts);
  return row;
}

function openTargetModal(skill) {
  const office = selectedOffice();
  if (!office) {
    showNotice('只有建造了幕府才能使用幕府技能');
    return;
  }
  if (skill.key !== 'block' && cooldownLeftMs(skill.key) > 0) {
    showNotice(`${skill.name}冷却中，还需 ${Math.ceil(cooldownLeftMs(skill.key))} 毫秒`);
    return;
  }
  const targets = skill.key === 'dagger'
    ? targetCities().filter((item) => daggerTargetAllowed(item))
    : targetCities();
  const body = document.createElement('div');
  const intro = document.createElement('p');
  intro.className = 'scheme-modal-tip';
  intro.textContent = skill.key === 'dagger'
    ? `在「${office.cityName || '这座城'}」的幕府释放。成功率 ${runtime.daggerSuccessRate}%。命中则视为攻破目标城池；未命中或被阻断则这座城视为被目标攻破。占领保护中的城池，以及领主、附庸、内阁成员的城池不能选择。${actingCity() && actingCity().role === '主城' ? '主城弹出是否成为附庸的城破提示。' : '副城由对方占有并弹出破城提示。'}释放后所有城池的幕府都会移除该计谋。`
    : skill.desc;
  body.append(intro);

  const costLine = document.createElement('p');
  costLine.className = 'scheme-modal-cost';
  paintCostLine(costLine, '执行消耗：', costOf(skill.key));
  body.append(costLine);

  const field = document.createElement('div');
  field.className = 'scheme-modal-label';
  const caption = document.createElement('span');
  caption.textContent = '目标城池';
  field.append(caption);

  const picker = document.createElement('div');
  picker.className = 'scheme-target-picker';

  const badgeNode = (badge) => {
    const node = document.createElement('span');
    node.className = 'faction-badge';
    node.style.setProperty('--badge-color', badge.color || NEUTRAL_BADGE.color);
    node.style.setProperty('--badge-text', badge.textColor || NEUTRAL_BADGE.textColor);
    node.textContent = badge.glyph || NEUTRAL_BADGE.glyph;
    if (node.textContent.length > 1) node.style.fontSize = '9px';
    return node;
  };

  const fillTargetCell = (host, target) => {
    host.append(badgeNode(target.badge));
    const swatch = document.createElement('span');
    swatch.className = 'scheme-target-citycolor';
    swatch.style.backgroundColor = target.cityColor || '#7f8b93';
    host.append(swatch);
    const text = document.createElement('span');
    text.className = 'scheme-target-text';
    const name = document.createElement('span');
    name.className = 'scheme-target-name';
    name.textContent = target.cityName;
    const owner = document.createElement('span');
    owner.className = 'scheme-target-owner';
    owner.textContent = target.playerName;
    text.append(name, owner);
    host.append(text);
  };

  let selectedCityId = targets.length ? targets[0].cityId : '';
  let fireBuildingSelect = null;
  let selectedFireBuildingIndex = -1;

  const refreshFireBuildings = () => {
    if (!fireBuildingSelect) return;
    const target = targets.find((item) => item.cityId === selectedCityId) || null;
    const buildings = target ? targetBuildingsOf(target) : [];
    fireBuildingSelect.replaceChildren();
    if (!buildings.length) {
      const empty = document.createElement('option');
      empty.value = '';
      empty.textContent = '该城暂无可焚毁建筑';
      fireBuildingSelect.append(empty);
      fireBuildingSelect.disabled = true;
      selectedFireBuildingIndex = -1;
      return;
    }
    buildings.forEach((building, index) => {
      const option = document.createElement('option');
      option.value = String(index);
      option.textContent = building.name || building.id || '建筑';
      fireBuildingSelect.append(option);
    });
    fireBuildingSelect.disabled = false;
    selectedFireBuildingIndex = 0;
    fireBuildingSelect.value = '0';
  };

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'scheme-target-trigger';
  trigger.setAttribute('aria-haspopup', 'listbox');
  trigger.setAttribute('aria-expanded', 'false');

  const menu = document.createElement('div');
  menu.className = 'scheme-target-menu';
  menu.setAttribute('role', 'listbox');
  menu.hidden = true;

  const optionNodes = new Map();
  const renderTrigger = () => {
    trigger.replaceChildren();
    const target = targets.find((item) => item.cityId === selectedCityId) || null;
    if (!target) {
      const empty = document.createElement('span');
      empty.className = 'scheme-target-name';
      empty.textContent = targets.length ? '请选择目标城池' : '暂无可选目标';
      trigger.append(empty);
      trigger.disabled = true;
      return;
    }
    fillTargetCell(trigger, target);
    const chevron = document.createElement('span');
    chevron.className = 'scheme-target-chevron';
    chevron.textContent = '▾';
    trigger.append(chevron);
  };

  const syncSelected = () => {
    for (const [cityId, node] of optionNodes) {
      const active = cityId === selectedCityId;
      node.classList.toggle('is-selected', active);
      node.setAttribute('aria-selected', active ? 'true' : 'false');
    }
  };

  for (const target of targets) {
    const option = document.createElement('button');
    option.type = 'button';
    option.className = 'scheme-target-option';
    option.setAttribute('role', 'option');
    fillTargetCell(option, target);
    const check = document.createElement('span');
    check.className = 'scheme-target-check';
    check.textContent = '✓';
    option.append(check);
    option.addEventListener('click', () => {
      selectedCityId = target.cityId;
      syncSelected();
      renderTrigger();
      refreshFireBuildings();
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    });
    optionNodes.set(target.cityId, option);
    menu.append(option);
  }

  if (targets.length) {
    const closeMenu = () => {
      menu.hidden = true;
      trigger.setAttribute('aria-expanded', 'false');
    };
    trigger.addEventListener('click', () => {
      menu.hidden = !menu.hidden;
      trigger.setAttribute('aria-expanded', menu.hidden ? 'false' : 'true');
    });
    trigger.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeMenu();
    });
    const onOutside = (event) => {
      if (!trigger.isConnected) {
        document.removeEventListener('pointerdown', onOutside, true);
        return;
      }
      if (!picker.contains(event.target)) closeMenu();
    };
    document.addEventListener('pointerdown', onOutside, true);
  }

  renderTrigger();
  syncSelected();
  picker.append(trigger, menu);
  field.append(picker);
  body.append(field);

  if (skill.key === 'fire') {
    const buildingField = document.createElement('div');
    buildingField.className = 'scheme-modal-label';
    const caption = document.createElement('span');
    caption.textContent = '目标建筑';
    fireBuildingSelect = document.createElement('select');
    fireBuildingSelect.className = 'scheme-target-trigger';
    fireBuildingSelect.setAttribute('aria-label', '选择要焚毁的建筑');
    fireBuildingSelect.addEventListener('change', () => {
      selectedFireBuildingIndex = Number(fireBuildingSelect.value);
      if (!Number.isInteger(selectedFireBuildingIndex)) selectedFireBuildingIndex = -1;
    });
    buildingField.append(caption, fireBuildingSelect);
    body.append(buildingField);
    refreshFireBuildings();
  }

  const hint = document.createElement('p');
  hint.className = 'scheme-modal-hint';
  hint.textContent =
    skill.key === 'block' || skill.key === 'dagger'
      ? ''
      : skill.key === 'intel'
        ? '目标开启阻断时侦查会失败。结果立即弹出，冷却结束前不能再次使用。'
        : skill.key === 'steal'
          ? '从后台勾选的种类中随机偷取一种，数量按后台配置的目标当前资源百分比结算。目标开启阻断时盗窃会失败。结果立即弹出，冷却结束前不能再次使用。'
          : skill.key === 'incite'
            ? '成功后目标扣兵、你获得兵。成功或失败都会立即弹出结果，冷却结束前不能再次使用。'
            : skill.key === 'fire' && fireOxArmed()
              ? '指定焚毁目标城池的一座已建成建筑。火牛破敌会再烧毁这座城的另一座建筑。目标开启阻断时放火会失败。结果立即弹出，冷却结束前不能再次使用。'
              : '指定焚毁目标城池的一座已建成建筑。目标开启阻断时放火会失败。结果立即弹出，冷却结束前不能再次使用。';
  if (hint.textContent) body.append(hint);

  const fireOx = skill.key === 'fire' && fireOxArmed();
  const actions = [
    { label: '取消', className: 'ghost', onClick: closeSchemeModal },
    {
      label: fireOx ? '火牛破敌' : '执行',
      className: 'primary',
      onClick: () => {
        const cityId = selectedCityId;
        if (!cityId) {
          showNotice('没有可选的城池');
          return;
        }
        if (skill.key === 'fire' && (!Number.isInteger(selectedFireBuildingIndex) || selectedFireBuildingIndex < 0)) {
          showNotice('请选择要焚毁的建筑');
          return;
        }
        const office = selectedOffice();
        if (!office) {
          showNotice('只有建造了幕府才能使用幕府技能');
          return;
        }
        closeSchemeModal();
        const payload = { t: `scheme-${skill.key}`, cityId, sourceCityId: office.cityId, buildingKey: office.key };
        if (skill.key === 'fire') payload.buildingIndex = selectedFireBuildingIndex;
        net.send(payload);
        if (skill.key === 'dagger') return;
        showNotice(
          fireOx
            ? '已执行火牛破敌，结果已结算，冷却结束前不能再次使用'
            : `已执行${skill.name}，结果已结算，冷却结束前不能再次使用`,
        );
      },
    },
  ];
  if (!targets.length) actions[1].label = '关闭';
  if (!targets.length) actions[1].onClick = closeSchemeModal;
  const wall = skill.key === 'fire' ? fireWallSkill() : null;
  const title = wall
    ? {
      text: `${skill.name} · 选择目标`,
      mark: '火烧赤壁',
      tip: String(wall.effect || '').trim() || FIRE_WALL_TIP,
    }
    : `${skill.name} · 选择目标`;
  openSchemeModal(title, body, actions);
}

function onSkillClick(skill) {
  if (skill.key === 'publicity') {
    showPublicityOps();
    return;
  }
  if (skill.key === 'block') {
    showBlockOps();
    return;
  }
  if (schemeOpsSkill) {
    schemeOpsSkill = '';
    renderSchemeOps();
  }
  if (skill.key === 'dagger') {
    beginDaggerCityPick();
    return;
  }
  if (MAP_SCHEME_KEYS.has(skill.key)) {
    beginSchemeCityPick(skill);
    return;
  }
  openTargetModal(skill);
}

function renderResultBody(result) {
  const body = document.createElement('div');
  const text = document.createElement('p');
  text.className = 'scheme-result-text';
  text.textContent = result.text || (result.ok ? '计谋成功' : '计谋失败');
  body.append(text);

  if (result.intel) {
    const city = result.intel.city || {};
    const resources = result.intel.resources || {};
    const daily = result.intel.daily || {};
    const buildings = Array.isArray(result.intel.buildings) ? result.intel.buildings : [];
    const grid = document.createElement('div');
    grid.className = 'scheme-intel-grid';
    grid.append(
      infoRow('城池', `${city.name || result.cityName || '-'} · ${city.owner || result.targetName || '-'}`),
      infoRow('城池类型', city.role === '主城' || city.role === '副城' ? city.role : '中立'),
      infoRow('坐标', Number.isFinite(Number(city.x)) && Number.isFinite(Number(city.y)) ? `${city.x}, ${city.y}` : '-'),
      resourceInfoRow('资源', [
        { kind: 'money', text: String(resources.money || 0) },
        { kind: '', text: ' · ' },
        { kind: 'food', text: String(resources.food || 0) },
        { kind: '', text: ` · 守军 ${resources.troops || 0} · ` },
        { kind: 'honor', text: String(resources.honor || 0) },
      ]),
      resourceInfoRow('每日产出', [
        { kind: 'money', text: String(daily.money || 0) },
        { kind: '', text: ' · ' },
        { kind: 'food', text: String(daily.food || 0) },
        { kind: '', text: ' · ' },
        { kind: 'troops', text: String(daily.troops || 0) },
      ]),
      infoRow('建筑数量', String(result.intel.buildingCount || 0)),
      infoRow('建筑', buildings.map((item) => item.name || item.id).join('、') || '暂无建筑'),
      infoRow('阻断', result.intel.blockActive ? '已开启' : '未开启'),
    );
    body.append(grid);
  }

  if (result.reward && Object.keys(result.reward).length) {
    const reward = document.createElement('p');
    reward.className = 'scheme-result-reward';
    paintCostLine(reward, '所得：', result.reward);
    body.append(reward);
  }
  if (result.building && result.building.name) {
    const building = document.createElement('p');
    building.className = 'scheme-result-reward';
    building.textContent = `被摧毁建筑：${result.building.name}`;
    body.append(building);
  }
  return body;
}

function showSchemeResult(result) {
  if (!result || !hasEnteredGame()) return;
  const id = String(result.id || '');
  if (id && (id === visibleResultId || pendingResults.some((item) => item.id === id))) return;
  if (resultVisible) {
    pendingResults.push(result);
    return;
  }
  presentSchemeResult(result);
}

function presentSchemeResult(result) {
  const modal = document.getElementById('schemeResultModal');
  const titleEl = document.getElementById('schemeResultTitle');
  const body = document.getElementById('schemeResultBody');
  const actions = document.getElementById('schemeResultActions');
  if (!modal || !titleEl || !body || !actions) return;
  resultVisible = true;
  visibleResultId = String(result.id || '');
  const title = result.title || (result.ok ? '计谋成功' : '计谋失败');
  titleEl.textContent = result.officeLabel ? `${title} · ${result.officeLabel}` : title;
  body.replaceChildren(renderResultBody(result));
  actions.replaceChildren();

  const close = document.createElement('button');
  close.type = 'button';
  close.className = 'ghost';
  close.textContent = '关闭';
  close.addEventListener('click', closeResultModal);
  actions.append(close);

  if (result.claimable && !result.claimed) {
    const claim = document.createElement('button');
    claim.type = 'button';
    claim.className = 'primary';
    claim.textContent = '领取';
    claim.addEventListener('click', () => {
      net.send({ t: 'scheme-claim', resultId: result.id });
      closeResultModal();
      showNotice('正在领取计谋所得…');
    });
    actions.append(claim);
  }

  modal.classList.remove('hidden');
  modal.setAttribute('aria-hidden', 'false');
}

function closeResultModal() {
  const modal = document.getElementById('schemeResultModal');
  if (modal) {
    modal.classList.add('hidden');
    modal.setAttribute('aria-hidden', 'true');
  }
  resultVisible = false;
  visibleResultId = '';
  const next = pendingResults.shift();
  if (next) presentSchemeResult(next);
}

/** 离开对局时由城池面板统一收起，这里只需要让视图回到不可见 */
export function closeSchemePanel() {
  if (refs.schemePanel) refs.schemePanel.classList.add('hidden');
  schemeOpsSkill = '';
  blockOpsText = null;
  closeSchemeModal();
  cancelDaggerCityPick();
  cancelSchemeCityPick(true);
}

function pumpCooldown() {
  tickTimer = 0;
  if (!viewVisible()) return;
  updateCooldownUI();
  tickTimer = requestAnimationFrame(pumpCooldown);
}

function ensureCooldownPump() {
  if (tickTimer) return;
  tickTimer = requestAnimationFrame(pumpCooldown);
}

export function initSchemePanel() {
  registerCityView('scheme', () => {
    renderSchemePanel();
    ensureCooldownPump();
  });
  ensureCooldownPump();

  if (refs.schemeBuildBtn && refs.schemeBuildBtn.dataset.bound !== '1') {
    refs.schemeBuildBtn.dataset.bound = '1';
    refs.schemeBuildBtn.addEventListener('click', () => {
      // 就在同一个城池面板里切到建筑页的建造标签，城池上下文不动
      focusBuildConstruct();
    });
  }

  net.on('scheme-state', applySchemeState);
  net.on('scheme-result', (msg) => {
    if (msg && msg.fireOxSpent) clearFireOx();
    if (msg && msg.fireWallSpent) clearFireWall();
    if (msg && msg.fireWallSpent) {
      setTimeout(() => showSchemeResult(msg), FIRE_WALL_RESULT_DELAY_MS);
      return;
    }
    showSchemeResult(msg);
  });
  net.on('scheme-config', (msg) => {
    if (!msg || !msg.scheme) return;
    runtime.config = msg.scheme;
    if (viewVisible()) renderSchemePanel();
  });
  net.on('scheme-fail', (msg) => {
    if (msg && msg.text) showNotice(msg.text);
  });
  net.on('scheme-alert', (msg) => {
    if (msg && msg.text) showNotice(msg.text);
  });
  net.on('scheme-claimed', (msg) => {
    closeResultModal();
    if (msg && msg.text) showNotice(msg.text);
    if (viewVisible()) renderSchemePanel();
  });

  net.on('round-end', () => {
    schemeOpsSkill = '';
    blockOpsText = null;
    cancelDaggerCityPick();
    cancelSchemeCityPick(true);
  });
  net.on('game-start', () => {
    schemeOpsSkill = '';
    blockOpsText = null;
    cancelDaggerCityPick();
    cancelSchemeCityPick(true);
    runtime.config = null;
    runtime.cooldowns = {};
    runtime.block = { active: false, since: 0, paidDay: 0 };
    runtime.blocks = {};
    runtime.offices = [];
    runtime.daggerCities = [];
    pendingResults.length = 0;
    resultVisible = false;
    visibleResultId = '';
    runtime.offset = 0;
    skillNodes.clear();
    closeSchemeModal();
    closeResultModal();
  });

  window.addEventListener('rts:scheme-city', onSchemeMapCity);
  window.addEventListener('rts:scheme-city-cancel', () => cancelSchemeCityPick(false));
  window.addEventListener('rts:dagger-city', onDaggerMapCity);
  window.addEventListener('rts:dagger-city-cancel', () => {
    if (!daggerCityPick.active) return;
    cancelDaggerCityPick();
    showNotice('已取消图穷匕见');
  });

  // 建造完成 / 拆除 / 每日资源刷新后，如果面板开着就同步一次
  for (const event of ['resources', 'build-started', 'build-complete', 'build-cancelled', 'building-demolished']) {
    net.on(event, () => {
      if (viewVisible()) renderSchemePanel();
    });
  }
}
