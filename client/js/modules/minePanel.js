/**
 * 「人物」面板：点击操作区头像和昵称打开。
 * 显示人物属性、主公技能、获取NPC。城池、人才、俘虏分三个标签页。每次打开势力面板停在城池。
 */

import { avatarFrameCatalog, avatarFrameOpening, isAvatarFrame } from '../avatarFrames.js';
import { applyAvatar } from './avatar.js';
import { net } from '../net.js';
import { onPanelOpen, openFactionTab, schedulePaint } from './panelBus.js';
import { motionReduced, runSlit } from './panelMotion.js';
import { mountMapModal, showGameToast } from './modals.js';
import { paintResourceValues } from '../resourceKinds.js';
import { getGameMap, hasEnteredGame, lobby, lordHexPick, marchView, me, myCities, myPremium, myResources, refs, relations, roundClock, roundRoster } from './state.js';
import { acceptHoverTip } from '../longPressTip.js';
import { toLayoutLength, toLayoutX, toLayoutY } from '../stageScale.js';

const TRAITS = [
  { key: 'politics', name: '政治', effect: '粮产出', configKey: 'traitPoliticsPercent' },
  { key: 'commerce', name: '商业', effect: '钱产出', configKey: 'traitCommercePercent' },
  { key: 'military', name: '军事', effect: '粮耗 / 招兵时间', configKey: 'traitMilitaryPercent' },
];

/** 人才、俘虏都是两列，一页三行 */
const NPC_PAGE_SIZE = 6;
const CAPTIVE_PAGE_SIZE = 6;
const GENDER_LABEL = { male: '男', female: '女' };

let npcState = { poolLeft: 0, pending: [], owned: [], maxOwned: 12 };
let npcKnown = false;
let familyPage = 0;
let selectedFamilyId = '';
let selectedCaptiveId = '';
let captivePage = 0;
let familyOpenFrom = null;
let captiveOpenFrom = null;
let familyShown = false;
let captiveShown = false;
let familyLeaving = false;
let captiveLeaving = false;
let ransomForId = '';
let childShownId = '';
let childClosing = false;
let drawOpen = false;
let awaitingDraw = false;
let drawPayPending = false;
let recycleArrival = false;
const recyclingIds = new Set();
const resolvingIds = new Set();
const inflightOwned = new Set();

function lordStat(value) {
  const n = Math.round(Number(value));
  return Number.isFinite(n) ? Math.max(0, Math.min(99, n)) : null;
}

function lordStats(lord) {
  if (!lord) return null;
  const politics = lordStat(lord.politics);
  const commerce = lordStat(lord.commerce);
  const military = lordStat(lord.military);
  if (politics === null || commerce === null || military === null) return null;
  return { politics, commerce, military };
}

function pointPercent(configKey) {
  const raw = lobby.config && lobby.config[configKey];
  if (raw === undefined || raw === null || raw === '') return 1;
  const n = Math.round(Number(raw));
  return Math.max(0, Math.min(100, Number.isFinite(n) ? n : 1));
}

function bonusText(def, stat) {
  const perPoint = pointPercent(def.configKey);
  const delta = stat - 10;
  const pct = Math.abs(delta) * perPoint;
  if (def.key === 'military') {
    if (delta === 0 || perPoint === 0) return '加成 0% · 粮耗不变 · 招兵时间不变';
    const signed = delta > 0 ? `+${pct}%` : `-${pct}%`;
    const food = delta > 0 ? `-${pct}%` : `+${pct}%`;
    return `加成 ${signed} · 粮耗 ${food} · 招兵时间 ${food}`;
  }
  if (delta === 0 || perPoint === 0) return `${def.effect}无加成`;
  const signed = delta > 0 ? `+${pct}%` : `-${pct}%`;
  return `${def.effect} ${signed}`;
}

function traitItem(def, stat) {
  const li = document.createElement('li');
  const delta = stat - 10;
  li.className = `mine-trait${delta > 0 ? ' is-up' : delta < 0 ? ' is-down' : ''}`;
  li.tabIndex = 0;
  const name = document.createElement('span');
  name.className = 'mine-trait-name';
  name.textContent = def.name;
  const value = document.createElement('b');
  value.className = 'mine-trait-value';
  value.textContent = String(stat);
  const tip = document.createElement('span');
  tip.className = 'mine-trait-effect';
  tip.setAttribute('role', 'tooltip');
  tip.textContent = bonusText(def, stat);
  li.append(name, value, tip);
  return li;
}

let mineTraitSignature = '';
let mineSkillSignature = '';

function myRoundPlayer() {
  return (roundRoster.players || []).find((item) => item && item.id === me.id) || null;
}

function myLord() {
  const row = myRoundPlayer();
  return row && row.lord && row.lord.name ? row.lord : null;
}

function paintLordFrame(code) {
  const box = document.querySelector('#mineLord .mine-lord-portrait');
  const frame = document.getElementById('mineLordFrame');
  if (!box || !frame) return;
  const item = isAvatarFrame(code) ? avatarFrameCatalog().find((row) => row.code === code) : null;
  if (!item) {
    box.classList.remove('has-frame');
    box.style.removeProperty('--open-x');
    box.style.removeProperty('--open-y');
    box.style.removeProperty('--open-w');
    box.style.removeProperty('--open-h');
    frame.hidden = true;
    frame.removeAttribute('src');
    return;
  }
  const opening = avatarFrameOpening(code);
  box.classList.add('has-frame');
  box.style.setProperty('--open-x', `${opening.x * 100}%`);
  box.style.setProperty('--open-y', `${opening.y * 100}%`);
  box.style.setProperty('--open-w', `${opening.w * 100}%`);
  box.style.setProperty('--open-h', `${opening.h * 100}%`);
  frame.hidden = false;
  frame.src = `/assets/frames/${item.file}?v=2`;
}

function lordSkillKind(skill) {
  const name = skill && skill.name ? skill.name : '';
  if (name === '图穷匕见') return { key: 'active', label: '主动' };
  const text = String(skill && skill.type || '');
  if (text.includes('被动')) return { key: 'passive', label: '被动' };
  if (text.includes('切换')) return { key: 'toggle', label: '切换' };
  return { key: 'active', label: '主动' };
}

const SKILL_TARGET = {
  知己知彼: 'city',
  多计并施: 'city',
  囤积居奇: 'player',
  据水断桥: 'bridge-city',
  白衣渡江: 'march',
  愿者上钩: 'hex',
};

/** 和主公界面一样，技能冷却按一天 10 秒折成天，不跟本局规则里的一天长度走。 */
const SKILL_CATALOG_DAY_MS = 10 * 1000;

function skillDayMs() {
  return SKILL_CATALOG_DAY_MS;
}

function skillNow() {
  return Date.now() + (Number(roundClock.serverOffsetMs) || 0);
}

/** 还剩多少真实毫秒。新冷却看结束时刻；旧的按天冷却在当天内连续减少。 */
function skillLeftMs(skill) {
  if (!skill) return 0;
  const now = skillNow();
  const readyAt = Number(skill.readyAt) || 0;
  if (readyAt > now) return readyAt - now;
  const day = Number(roundClock.day) || 0;
  const readyDay = Number(skill.readyDay) || 0;
  if (readyDay > day) {
    const dayMs = skillDayMs();
    const started = Number(roundClock.dayStartedAt) || 0;
    const into = started > 0 ? Math.max(0, Math.min(dayMs - 1, now - started)) : 0;
    return Math.max(0, (readyDay - day) * dayMs - into);
  }
  return 0;
}

/** 技能配置的冷却毫秒。新数据直接给毫秒；旧数据只有天数或秒数。 */
function skillConfiguredMs(skill) {
  if (!skill) return 0;
  if (skill.cooldownMs !== undefined && skill.cooldownMs !== null && skill.cooldownMs !== '') {
    const ms = Number(skill.cooldownMs);
    return Number.isFinite(ms) && ms > 0 ? ms : 0;
  }
  const days = Number(skill.skillCooldownDays);
  const seconds = Number(skill.skillCooldownSeconds);
  if (days > 0) return days * skillDayMs();
  if (seconds > 0) return seconds * 1000;
  return 0;
}

function skillTotalMs(skill) {
  const live = Number(skill && skill.cooldownTotalMs) || 0;
  if (live > 0) return live;
  return skillConfiguredMs(skill);
}

/** 剩余冷却占整段冷却的比例。1 是刚进入冷却，0 是已经结束。 */
function skillCoolRatio(skill) {
  const left = skillLeftMs(skill);
  if (left <= 0) return 0;
  const total = skillTotalMs(skill);
  if (total > 0) return Math.max(0, Math.min(1, left / total));
  return 1;
}

/** 真实毫秒折成游戏天。不足 0.1 天但仍有剩余时显示 0.1 天。 */
function formatSkillDays(ms) {
  const days = Math.max(0, Number(ms) || 0) / skillDayMs();
  if (days <= 0) return '0天';
  const rounded = Math.round(days * 10) / 10;
  const shown = rounded > 0 ? rounded : 0.1;
  const text = Number.isInteger(shown) ? String(shown) : shown.toFixed(1);
  return `${text}天`;
}

function skillCoolingText(skill) {
  const left = skillLeftMs(skill);
  if (left <= 0) return '';
  return `冷却还剩 ${formatSkillDays(left)}`;
}

function skillDurationText(skill) {
  const ms = skillConfiguredMs(skill);
  if (ms > 0) return `冷却 ${formatSkillDays(ms)}`;
  return '';
}

function paintSkillPie(pie, ratio) {
  if (!pie) return;
  if (ratio <= 0) {
    pie.hidden = true;
    pie.style.removeProperty('--pie');
    return;
  }
  pie.hidden = false;
  pie.style.setProperty('--pie', `${(Math.max(0, Math.min(1, ratio)) * 360).toFixed(2)}deg`);
}

function paintSkillPies(skill) {
  const ratio = skillCoolRatio(skill);
  const modal = document.querySelector('#lordSkillMask [data-skill-pie]');
  const modalId = document.getElementById('lordSkillMask')?.dataset.skillId;
  if (modal && String(skill && skill.id) === String(modalId || '')) paintSkillPie(modal, ratio);
  const pie = document.querySelector(`#mineSkillList [data-skill-use="${skill && skill.id}"] .mine-skill-use-pie`);
  paintSkillPie(pie, ratio);
  return ratio;
}

/** 使用按钮上的扇形和剩余天数。冷却结束就藏起来，按钮回到「使用」。 */
function paintUseCooldown(skill) {
  const use = document.querySelector(`#mineSkillList [data-skill-use="${skill && skill.id}"]`);
  if (!use) return false;
  const label = use.querySelector('[data-skill-label]');
  const left = use.querySelector('[data-skill-left]');
  const pie = use.querySelector('.mine-skill-use-pie');
  const kind = skill && skill.name ? lordSkillKind(skill) : null;
  const passive = !!(kind && kind.key === 'passive');
  const cooling = !passive && skillLeftMs(skill) > 0;
  if (label) {
    const next = passive ? '被动' : '使用';
    if (label.textContent !== next) label.textContent = next;
  }
  if (left) {
    const text = cooling ? formatSkillDays(skillLeftMs(skill)) : '';
    if (left.textContent !== text) left.textContent = text;
    left.hidden = !text;
  }
  paintSkillPie(pie, cooling ? skillCoolRatio(skill) : 0);
  use.classList.toggle('is-cooling', cooling);
  use.disabled = !kind || passive || cooling;
  if (cooling) use.setAttribute('aria-label', `冷却 ${formatSkillDays(skillLeftMs(skill))}`);
  else use.removeAttribute('aria-label');
  return cooling;
}

function paintSkillCoolCopy(skill) {
  const duration = skillDurationText(skill);
  const cool = document.querySelector(`#mineSkillList [data-skill-cool="${skill && skill.id}"]`);
  if (cool) {
    if (cool.textContent !== duration) cool.textContent = duration;
    cool.hidden = !duration;
  }
  const mask = document.getElementById('lordSkillMask');
  const showing = mask && String(mask.dataset.skillId) === String(skill && skill.id);
  const cooling = skillLeftMs(skill) > 0 ? `冷却 ${formatSkillDays(skillLeftMs(skill))}` : '';
  const modalCool = showing ? mask.querySelector('[data-skill-cooling]') : null;
  if (modalCool && modalCool.textContent !== cooling) modalCool.textContent = cooling;
  const modalUse = showing ? mask.querySelector('[data-skill-ok]') : null;
  if (modalUse) modalUse.disabled = !!cooling;
  paintUseCooldown(skill);
  return cooling;
}

function genderMark(gender) {
  const text = String(gender || '');
  if (text.includes('女') || text === 'female') return '♀';
  if (text.includes('男') || text === 'male') return '♂';
  return '';
}

function lordSkillRows(lord) {
  return lord && Array.isArray(lord.skills) ? lord.skills : [];
}

/** 技能卡上的固定文案。冷却剩余时间不在这里，避免资源推送把整段技能拆掉重画。 */
function skillListSignature(lord, skills) {
  if (!skills.length) return lord ? 'empty-lord' : 'empty';
  return skills.map((skill) => [
    skill && skill.id,
    skill && skill.name,
    skill && skill.type,
    skill && skill.effect,
    skill && skill.condition,
    skill && skill.costLine,
    skill && skill.iconUrl,
    skill && skill.cooldownMs,
    skill && skill.skillCooldownDays,
    skill && skill.skillCooldownSeconds,
  ].map((part) => (part == null ? '' : String(part))).join('\u0001')).join('\u0002');
}

function skillCard(skill) {
  const card = document.createElement('div');
  card.className = 'mine-skill-card';
  const side = document.createElement('div');
  side.className = 'mine-skill-side';
  if (skill.iconUrl) {
    const wrap = document.createElement('span');
    wrap.className = 'mine-skill-icon-wrap';
    const icon = document.createElement('img');
    icon.className = 'mine-skill-icon';
    icon.src = skill.iconUrl;
    icon.alt = '';
    wrap.append(icon);
    side.append(wrap);
  }
  const use = document.createElement('button');
  use.type = 'button';
  use.className = 'mine-skill-use';
  use.dataset.skillUse = String(skill.id);
  const pie = document.createElement('span');
  pie.className = 'mine-skill-use-pie';
  pie.hidden = true;
  const label = document.createElement('span');
  label.dataset.skillLabel = '1';
  label.textContent = '使用';
  const left = document.createElement('span');
  left.className = 'mine-skill-use-left';
  left.dataset.skillLeft = '1';
  left.hidden = true;
  use.append(pie, label, left);
  use.addEventListener('click', () => {
    const live = lordSkillRows(myLord()).find((row) => String(row.id) === String(skill.id)) || skill;
    openLordSkillModal(live);
  });
  side.append(use);
  const copy = document.createElement('div');
  copy.className = 'mine-skill-copy';
  const titleRow = document.createElement('div');
  titleRow.className = 'mine-skill-title';
  const title = document.createElement('strong');
  title.textContent = skill.name || '技能';
  const cool = document.createElement('span');
  cool.className = 'mine-skill-cd';
  cool.dataset.skillCool = String(skill.id);
  titleRow.append(title, cool);
  const desc = document.createElement('div');
  desc.className = 'mine-skill-desc';
  copy.append(titleRow, desc);
  card.append(side, copy);
  paintUseCooldown(skill);
  paintSkillCoolCopy(skill);
  paintSkillDesc(desc, skill);
  return card;
}

function paintLordSkills() {
  const root = document.getElementById('mineSkillList');
  if (!root) return;
  const lord = myLord();
  const skills = lordSkillRows(lord);
  const signature = skillListSignature(lord, skills);
  if (signature === mineSkillSignature && root.childElementCount) {
    for (const skill of skills) paintSkillCoolCopy(skill);
    for (const desc of root.querySelectorAll('.mine-skill-desc')) desc.style.fontSize = '';
    kickSkillPie();
    return;
  }
  mineSkillSignature = signature;
  root.replaceChildren();
  if (!skills.length) {
    const empty = document.createElement('p');
    empty.className = 'pp-empty';
    empty.textContent = lord ? '这位主公还没有技能' : '还没有技能';
    root.append(empty);
    return;
  }
  for (const skill of skills) root.append(skillCard(skill));
  kickSkillPie();
}

function syncSkillButton() {
  paintLordSkills();
}

function skillCostLine(skill) {
  const line = String(skill && skill.costLine || '').trim();
  if (line) return line;
  if (skill && (skill.name || skill.effect || skill.id)) return '消耗：无';
  return '';
}

/** 技能描述：消耗在效果上方、黄色；效果保持原色；触发条件另起一行 */
function paintSkillDesc(desc, skill) {
  if (!desc) return;
  const effect = skill && skill.effect ? String(skill.effect) : '';
  const condition = skill && skill.condition ? String(skill.condition) : '';
  const cost = skillCostLine(skill);
  const signature = `${effect}\n${condition}\n${cost}`;
  desc.hidden = !effect && !condition && !cost;
  desc.style.fontSize = '';
  if (desc.dataset.skillText === signature) return;
  desc.dataset.skillText = signature;
  desc.replaceChildren();
  desc.scrollTop = 0;
  if (cost) {
    const pay = document.createElement('span');
    pay.className = 'mine-skill-cost';
    pay.textContent = cost;
    desc.append(pay);
  }
  if (effect) {
    const body = document.createElement('span');
    body.className = 'mine-skill-effect';
    body.textContent = effect;
    desc.append(body);
  }
  if (condition) {
    const trigger = document.createElement('span');
    trigger.className = 'mine-skill-trigger';
    const label = document.createElement('span');
    label.textContent = '触发条件';
    trigger.append(label, document.createTextNode(` ${condition}`));
    desc.append(trigger);
  }
}

let skillPieRaf = 0;
let skillPieSettling = false;

/** 冷却中每帧按已经过去的毫秒重算扇形，避免隔一段时间才跳一块 */
function stepSkillPie() {
  skillPieRaf = 0;
  const panelOpen = refs.minePanel && !refs.minePanel.classList.contains('hidden');
  const modalOpen = !!document.getElementById('lordSkillMask');
  if (!panelOpen && !modalOpen) return;
  const skills = lordSkillRows(myLord());
  let left = 0;
  for (const skill of skills) {
    left = Math.max(left, skillLeftMs(skill));
    paintSkillCoolCopy(skill);
  }
  const mask = document.getElementById('lordSkillMask');
  const modalSkill = skills.find((skill) => mask && String(skill.id) === String(mask.dataset.skillId));
  if (modalSkill) paintSkillPies(modalSkill);
  if (left > 0) {
    skillPieRaf = requestAnimationFrame(stepSkillPie);
    return;
  }
  if (skillPieSettling) return;
  skillPieSettling = true;
  syncSkillButton();
  skillPieSettling = false;
}

function kickSkillPie() {
  if (skillPieRaf || skillPieSettling) return;
  const pending = lordSkillRows(myLord()).some((skill) => skillLeftMs(skill) > 0);
  if (!pending) return;
  const panelOpen = refs.minePanel && !refs.minePanel.classList.contains('hidden');
  const modalOpen = !!document.getElementById('lordSkillMask');
  if (!panelOpen && !modalOpen) return;
  skillPieRaf = requestAnimationFrame(stepSkillPie);
}

function paintLordSkillModal() {
  const mask = document.getElementById('lordSkillMask');
  if (!mask) return;
  const skill = lordSkillRows(myLord()).find((row) => String(row.id) === String(mask.dataset.skillId));
  if (!skill) return;
  paintSkillCoolCopy(skill);
  paintSkillPies(skill);
  kickSkillPie();
}

function rosterCities(predicate) {
  const rows = [];
  for (const player of roundRoster.players || []) {
    if (!player || (predicate && !predicate(player))) continue;
    const list = Array.isArray(player.cities) && player.cities.length
      ? player.cities
      : (player.city ? [player.city] : []);
    for (const city of list) {
      if (!city || !city.id) continue;
      rows.push({ id: String(city.id), label: `${city.name || '城池'}（${player.name || '玩家'}）` });
    }
  }
  return rows;
}

function marchOnCityCore(cell) {
  const map = getGameMap();
  if (!map || !cell || !Array.isArray(map.cities)) return !cell;
  return map.cities.some((city) => {
    const core = city && (city.core || city);
    return core && core.x === cell.x && core.y === cell.y;
  });
}

/** 白衣渡江只能选自己已经派出的部队。城池核心上的守军不出现。 */
function dispatchedOwnMarch(march) {
  if (!march || march.abandoned === true || !(Number(march.troops) > 0)) return false;
  const mine = march.isOwn === true
    || String(march.playerId) === String(me.id)
    || String(march.uid) === String(me.uid);
  if (!mine) return false;
  if (march.hidden === true) return false;
  if (march.status === 'fighting' || march.battleId) return false;
  if (march.status === 'garrison') {
    const cell = march.target || march.from;
    return !!cell && !marchOnCityCore(cell);
  }
  return march.status === 'marching' || march.status === 'returning';
}

function skillTargetRows(name) {
  const mode = SKILL_TARGET[name];
  if (mode === 'player') {
    return (roundRoster.players || [])
      .filter((player) => player && player.id !== me.id)
      .map((player) => ({ id: String(player.uid || player.id), label: player.name || '玩家' }));
  }
  if (mode === 'occupied-city') return rosterCities((player) => player.id !== me.id);
  if (mode === 'city') return rosterCities((player) => player.id !== me.id);
  if (mode === 'bridge-city') {
    const mine = (relations.list || []).find((row) => row && String(row.vassalId) === String(me.id));
    if (mine && mine.cabinet !== true) return rosterCities((player) => String(player.id) === String(me.id));
    const lordId = mine && mine.lordId ? String(mine.lordId) : String(me.id);
    const isLeader = !mine;
    const members = new Set([lordId]);
    for (const row of relations.list || []) {
      if (!row || String(row.lordId) !== lordId) continue;
      if (!isLeader && row.cabinet !== true) continue;
      members.add(String(row.vassalId));
    }
    return rosterCities((player) => members.has(String(player.id)));
  }
  if (mode === 'march') {
    return (marchView.marches || [])
      .filter(dispatchedOwnMarch)
      .map((march) => ({
        id: String(march.id),
        label: `${march.name || '军队'} · ${march.troops || 0} 兵 · ${march.targetCityName || march.status || ''}`,
      }));
  }
  return [];
}

function cancelLordHexPick() {
  if (!lordHexPick.active) return;
  lordHexPick.active = false;
  if (refs.canvas) refs.canvas.style.cursor = '';
  if (refs.opsHint) refs.opsHint.textContent = '';
  document.removeEventListener('keydown', onLordHexKey);
}

function onLordHexKey(event) {
  if (event.key !== 'Escape') return;
  cancelLordHexPick();
  showGameToast('已取消设伏');
}

function startLordHexPick() {
  lordHexPick.active = true;
  if (refs.canvas) refs.canvas.style.cursor = 'crosshair';
  if (refs.opsHint) refs.opsHint.textContent = '愿者上钩：点击地图格子设伏。每个格子只能有一支。设在己方城池的格子上时，非己方攻打这座城会先触发（Esc 取消）';
  document.addEventListener('keydown', onLordHexKey);
  showGameToast('请点击地图格子设下伏兵，每个格子只能放一支');
}

export function handleLordHexPick(hit) {
  if (!lordHexPick.active) return false;
  if (!hit || !Number.isInteger(hit.x) || !Number.isInteger(hit.y)) {
    showGameToast('请点击地图内的格子');
    return true;
  }
  cancelLordHexPick();
  net.send({ t: 'lord-skill-use', skillId: lordHexPick.skillId, x: hit.x, y: hit.y });
  return true;
}

function openLordSkillModal(skill) {
  document.getElementById('lordSkillMask')?.remove();
  const lord = myLord();
  if (!skill || !skill.name) {
    showGameToast(lord ? '这位主公还没有技能' : '还没有主公');
    return;
  }
  const kind = lordSkillKind(skill);
  if (kind.key === 'passive') return;
  const mask = document.createElement('div');
  mask.id = 'lordSkillMask';
  mask.dataset.skillId = String(skill.id);
  mask.className = 'modal-mask';
  mask.setAttribute('role', 'dialog');
  const card = document.createElement('div');
  card.className = 'modal-card';
  const title = document.createElement('h2');
  title.textContent = skill.name;
  if (skill.iconUrl) {
    const wrap = document.createElement('span');
    wrap.className = 'lord-skill-icon-wrap';
    const icon = document.createElement('img');
    icon.className = 'lord-skill-icon';
    icon.src = skill.iconUrl;
    icon.alt = '';
    const pie = document.createElement('span');
    pie.className = 'mine-skill-pie';
    pie.dataset.skillPie = '1';
    wrap.append(icon, pie);
    card.append(wrap);
  }
  card.append(title);
  const badge = document.createElement('p');
  badge.className = `mine-skill-kind is-${kind.key}`;
  badge.textContent = kind.key === 'passive' ? '被动技能' : kind.key === 'toggle' ? '切换技能' : '主动技能';
  const effect = document.createElement('p');
  effect.className = 'attack-desc';
  const costLine = skillCostLine(skill);
  if (costLine) {
    const pay = document.createElement('span');
    pay.className = 'mine-skill-cost';
    pay.textContent = costLine;
    effect.append(pay);
  }
  if (skill.effect) effect.append(document.createTextNode(skill.effect));
  const detail = [];
  if (!costLine && skill.costText) detail.push(`消耗 ${skill.costText}`);
  if (skill.condition) detail.push(skill.condition);
  const duration = skillDurationText(skill);
  if (duration) detail.push(duration);
  if (skill.status) detail.push(skill.status);
  const meta = document.createElement('p');
  meta.className = 'attack-desc';
  meta.textContent = detail.join('。');
  const note = document.createElement('p');
  note.className = 'attack-desc';
  note.textContent = kind.key === 'passive' ? '被动技能随主公生效，不能手动使用。' : '';
  const cooling = document.createElement('p');
  cooling.className = 'transport-task-error';
  cooling.dataset.skillCooling = '1';
  const error = document.createElement('p');
  error.className = 'transport-task-error';
  error.dataset.skillError = '1';
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'ghost';
  closeBtn.textContent = '关闭';
  const close = () => mask.remove();
  closeBtn.addEventListener('click', close);
  mask.addEventListener('click', (event) => {
    if (event.target === mask) close();
  });
  const targetMode = SKILL_TARGET[skill.name] || '';
  let targetSelect = null;
  let reformField = null;
  if (skill.name === '变法') {
    const status = String(skill.status || '');
    const current = status.includes('降低20%钱收入以提升30%粮收入')
      ? 'food'
      : status.includes('降低20%粮收入以提升30%钱收入')
        ? 'money'
        : '';
    const options = current
      ? [
        current === 'food'
          ? { id: 'money', label: '降低20%粮收入以提升30%钱收入' }
          : { id: 'food', label: '降低20%钱收入以提升30%粮收入' },
        { id: 'clear', label: '取消当前方案' },
      ]
      : [
        { id: 'food', label: '降低20%钱收入以提升30%粮收入' },
        { id: 'money', label: '降低20%粮收入以提升30%钱收入' },
      ];
    reformField = document.createElement('div');
    reformField.className = 'lord-reform-choices';
    if (current) {
      const now = document.createElement('p');
      now.className = 'attack-desc';
      now.textContent = current === 'food'
        ? '当前方案：降低20%钱收入以提升30%粮收入。不能再次选择这一方案。'
        : '当前方案：降低20%粮收入以提升30%钱收入。不能再次选择这一方案。';
      reformField.append(now);
    }
    for (const option of options) {
      const label = document.createElement('label');
      label.className = 'lord-reform-choice';
      const input = document.createElement('input');
      input.type = 'radio';
      input.name = `reform-${skill.id}`;
      input.value = option.id;
      label.append(input, document.createTextNode(option.label));
      reformField.append(label);
    }
  }
  if (targetMode && targetMode !== 'hex') {
    const rows = skillTargetRows(skill.name);
    targetSelect = document.createElement('select');
    targetSelect.className = 'attack-desc';
    const empty = document.createElement('option');
    empty.value = '';
    empty.textContent = rows.length ? '请选择目标' : '没有可选目标';
    targetSelect.append(empty);
    for (const row of rows) {
      const option = document.createElement('option');
      option.value = row.id;
      option.textContent = row.label;
      targetSelect.append(option);
    }
  }
  actions.append(closeBtn);
  if (kind.key !== 'passive') {
    const use = document.createElement('button');
    use.type = 'button';
    use.dataset.skillOk = '1';
    use.textContent = targetMode === 'hex' ? '去地图选格子' : '使用';
    use.addEventListener('click', () => {
      error.textContent = '';
      if (targetMode === 'hex') {
        close();
        lordHexPick.skillId = skill.id;
        startLordHexPick();
        return;
      }
      const payload = { t: 'lord-skill-use', skillId: skill.id };
      const picked = targetSelect ? targetSelect.value : '';
      const reform = reformField ? reformField.querySelector('input[type="radio"]:checked') : null;
      if (reformField && !(reform && (reform.value === 'food' || reform.value === 'money' || reform.value === 'clear'))) {
        error.textContent = '请选择变法方案';
        return;
      }
      if (targetMode && !picked) {
        error.textContent = '请先选择目标';
        return;
      }
      if (targetMode === 'player') payload.playerId = picked;
      else if (targetMode === 'march') payload.marchId = picked;
      else if (targetMode) payload.cityId = picked;
      if (reform) payload.reform = reform.value;
      use.disabled = true;
      net.send(payload);
    });
    actions.append(use);
  }
  card.append(title, badge, effect);
  if (meta.textContent) card.append(meta);
  if (note.textContent) card.append(note);
  if (targetSelect) card.append(targetSelect);
  if (reformField) card.append(reformField);
  card.append(cooling, error, actions);
  mask.append(card);
  mountMapModal(mask);
  paintLordSkillModal();
}

function renderLordCard() {
  const box = document.getElementById('mineLord');
  const empty = document.getElementById('mineLordEmpty');
  if (!box) return;
  const lord = myLord();
  const portrait = document.getElementById('mineLordPortrait');
  const name = document.getElementById('mineLordName');
  if (!lord) {
    box.hidden = true;
    if (empty) empty.hidden = false;
    const gender = document.getElementById('mineLordGender');
    if (gender) gender.hidden = true;
    return;
  }
  box.hidden = false;
  if (empty) empty.hidden = true;
  if (name) name.textContent = `主公：${lord.name}`;
  const gender = document.getElementById('mineLordGender');
  if (gender) {
    const mark = genderMark(lord.gender);
    gender.hidden = !mark;
    gender.textContent = mark;
    gender.classList.toggle('is-male', mark === '♂');
    gender.classList.toggle('is-female', mark === '♀');
  }
  if (portrait) {
    const src = lord.avatarUrl || '';
    if (src) {
      portrait.hidden = false;
      portrait.src = src;
      portrait.alt = lord.name;
    } else portrait.hidden = true;
  }
  paintLordFrame(myRoundPlayer() && myRoundPlayer().avatarFrame);
}

export function renderMinePanel() {
  if (refs.opsAvatar) applyAvatar(refs.opsAvatar, me);
  if (refs.opsName) refs.opsName.textContent = me.name || me.id || '—';
  if (!refs.mineTraitList) return;
  renderLordCard();
  syncSkillButton();
  paintLordSkillModal();
  const lord = myLord();
  const stats = lordStats(lord);
  const signature = `${lord ? lord.id : 0}|${stats ? TRAITS.map((def) => stats[def.key]).join(',') : 'none'}`;
  if (signature === mineTraitSignature && refs.mineTraitList.childElementCount) return;
  mineTraitSignature = signature;
  if (!stats) {
    const empty = document.createElement('li');
    empty.className = 'pp-empty';
    empty.textContent = '还没有主公';
    refs.mineTraitList.replaceChildren(empty);
    return;
  }
  refs.mineTraitList.replaceChildren(
    ...TRAITS.map((def) => traitItem(def, stats[def.key])),
  );
}

function genderText(gender) {
  return GENDER_LABEL[gender] || '—';
}

function npcStat(label, value) {
  const row = document.createElement('span');
  row.className = 'npc-stat';
  const name = document.createElement('em');
  name.textContent = label;
  const num = document.createElement('b');
  num.textContent = String(value);
  row.append(name, num);
  return row;
}

export function familyAllianceChoices() {
  return familyMembers().filter((entry) => entry
    && entry.phase !== 'growing'
    && entry.phase !== 'pending'
    && !entry.married
    && entry.alliance !== 'pending'
    && entry.alliance !== 'linked'
    && (entry.gender === 'male' || entry.gender === 'female'));
}

export function myGender() {
  return npcState.gender === 'male' || npcState.gender === 'female' ? npcState.gender : '';
}

function lordBreedGender() {
  const lord = myLord();
  const text = String(lord && lord.gender || '');
  if (text.includes('女') || text === 'female') return 'female';
  if (text.includes('男') || text === 'male') return 'male';
  return '';
}

function familyMembers() {
  const owned = Array.isArray(npcState.owned) ? npcState.owned : [];
  const children = (Array.isArray(npcState.children) ? npcState.children : [])
    .filter((child) => child && (child.phase === 'growing' || child.phase === 'grown'));
  return [...owned, ...children];
}

function familyUsedCount() {
  const reported = Number(npcState.familyUsed);
  if (Number.isFinite(reported)) return reported;
  return familyMembers().length;
}

const FAMILY_FULL_TEXT = '人才数量已超限额，需要先放弃一名人才';
const DRAW_SLOT_NEED = 3;
const DRAW_SLOT_TEXT = '空位不足 3 个，请先预留出足够的位置才能继续抽卡';

function familyAtLimit() {
  return familyUsedCount() >= (npcState.maxOwned || 12);
}

function familySlotsLeft() {
  return (npcState.maxOwned || 12) - familyUsedCount();
}

function syncDrawRecruitBtn() {
  if (!refs.mineDrawBtn) return;
  const poolLeft = Number(npcState.poolLeft) || 0;
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  const full = familyAtLimit();
  const needsRoom = familySlotsLeft() < DRAW_SLOT_NEED;
  const poolEmpty = poolLeft <= 0 && !pending.length && resolvingIds.size === 0;
  refs.mineDrawBtn.textContent = '招募人才';
  refs.mineDrawBtn.disabled = npcKnown && (full || poolEmpty);
  refs.mineDrawBtn.title = needsRoom ? DRAW_SLOT_TEXT : '';
}

function progressFraction(start, total) {
  const days = Math.max(1, Number(total) || 1);
  const day = Number(roundClock.day) || Number(npcState.day) || 1;
  const elapsed = Math.max(0, day - Number(start || 0));
  const span = (Number(roundClock.daySeconds) || Number(npcState.daySeconds) || 0) * 1000;
  const started = Number(roundClock.dayStartedAt) || Number(npcState.dayStartedAt) || 0;
  const now = Date.now() + (Number(roundClock.serverOffsetMs) || 0);
  const part = span > 0 && started ? Math.max(0, Math.min(0.999, (now - started) / span)) : 0;
  return Math.max(0, Math.min(1, (elapsed + part) / days));
}

function tickFamilyBars() {
  document.querySelectorAll('.family-bar').forEach((bar) => {
    const fill = bar.querySelector('b');
    if (!fill) return;
    fill.style.width = `${Math.round(progressFraction(bar.dataset.start, bar.dataset.total) * 100)}%`;
  });
}

function progressBar(label, start, total) {
  const wrap = document.createElement('div');
  wrap.className = 'family-bar';
  wrap.dataset.start = String(start || 0);
  wrap.dataset.total = String(total || 1);
  const caption = document.createElement('span');
  caption.textContent = label;
  const track = document.createElement('i');
  const fill = document.createElement('b');
  track.append(fill);
  wrap.append(caption, track);
  return wrap;
}

function npcPortraitSrc(raw) {
  const text = String(raw || '').replace(/^\/img\/npc\//, '/assets/npc/');
  if (/^\/assets\/npc\/(?:avatars\/)?[a-z0-9-]+\.(?:png|jpg|webp)$/.test(text)) return text;
  return '';
}

function npcPortrait(entry, className) {
  const figure = npcPortraitSrc(entry && entry.portrait);
  const avatar = className === 'npc-avatar' ? npcPortraitSrc(entry && entry.avatar) : '';
  const src = avatar || figure;
  if (!src) return null;
  const img = document.createElement('img');
  img.className = className;
  img.alt = '';
  img.src = src;
  return img;
}

function npcCard(entry) {
  const growing = entry.phase === 'growing';
  const card = document.createElement('article');
  card.className = `npc-card npc-quality-${entry.quality || 'N'}${growing ? ' is-growing' : ' is-clickable'}`;
  if (!growing) card.tabIndex = 0;

  const head = document.createElement('div');
  head.className = 'npc-card-head';
  const avatar = npcPortrait(entry, 'npc-avatar');
  const quality = document.createElement('b');
  quality.className = 'npc-quality';
  quality.textContent = entry.quality || 'N';
  const meta = document.createElement('span');
  meta.textContent = [entry.name || '人才', genderText(entry.gender), entry.relation, entry.married ? '已婚' : '']
    .filter(Boolean)
    .join(' · ');
  head.append(...[avatar, quality, meta].filter(Boolean));

  const stats = document.createElement('div');
  stats.className = 'npc-stats';
  stats.append(
    npcStat('政', entry.politics),
    npcStat('商', entry.commerce),
    npcStat('军', entry.military),
  );
  card.append(head, stats);
  const place = document.createElement('p');
  const post = postOf(entry);
  place.className = `npc-post is-${post.tone}`;
  place.textContent = `位置 ${post.label}`;
  const times = document.createElement('p');
  times.className = 'npc-breed-count';
  const breedLimit = Math.max(0, Math.round(Number(npcState.breedLimit) || 0));
  const breedUsed = Math.max(0, Math.round(Number(entry.breedCount) || 0));
  times.textContent = `繁衍 ${breedUsed}/${breedLimit}`;
  card.append(place, times);
  if (entry.breedStart) card.append(progressBar('繁衍', entry.breedStart, npcState.breedDays));
  if (growing) card.append(progressBar('成长', entry.growStart, npcState.growthDays));
  if (!growing) {
    const open = (event) => {
      familyOpenFrom = event.currentTarget;
      selectedFamilyId = entry.id;
      renderFamily();
    };
    card.addEventListener('click', open);
    card.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        open(event);
      }
    });
  }
  return card;
}

function captiveCard(entry) {
  const card = document.createElement('article');
  card.className = `npc-card npc-quality-${entry.quality || 'N'} is-captive is-clickable`;
  card.tabIndex = 0;
  const head = document.createElement('div');
  head.className = 'npc-card-head';
  const avatar = npcPortrait(entry, 'npc-avatar');
  const quality = document.createElement('b');
  quality.className = 'npc-quality';
  quality.textContent = entry.quality || 'N';
  const meta = document.createElement('span');
  meta.textContent = [entry.name || 'NPC', genderText(entry.gender), entry.ownerName ? `归属 ${entry.ownerName}` : ''].filter(Boolean).join(' · ');
  head.append(...[avatar, quality, meta].filter(Boolean));
  const stats = document.createElement('div');
  stats.className = 'npc-stats';
  stats.append(
    npcStat('政', entry.politics),
    npcStat('商', entry.commerce),
    npcStat('军', entry.military),
  );
  const place = document.createElement('p');
  place.className = 'npc-post is-captive';
  place.textContent = `位置 ${entry.cityName || '城池'}`;
  card.append(head, stats, place);
  const open = (event) => {
    const list = Array.isArray(npcState.captives) ? npcState.captives : [];
    const index = list.findIndex((item) => item && item.id === entry.id);
    if (index >= 0) captivePage = Math.floor(index / CAPTIVE_PAGE_SIZE);
    captiveOpenFrom = event.currentTarget;
    selectedCaptiveId = entry.id;
    renderCaptives();
  };
  card.addEventListener('click', open);
  card.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      open(event);
    }
  });
  return card;
}

function confirmExecute(entry) {
  document.getElementById('npcExecuteMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'npcExecuteMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card npc-kinship-card';
  const title = document.createElement('h2');
  title.textContent = '处死';
  const text = document.createElement('p');
  text.textContent = `处死 ${entry.name || 'NPC'} 后，这名 NPC 会被系统回收，本局不再出现，也不能再被抽到。`;
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = '确定';
  ok.addEventListener('click', () => {
    mask.remove();
    net.send({ t: 'npc-captive-execute', id: entry.id });
  });
  actions.append(cancel, ok);
  card.append(title, text, actions);
  mask.append(card);
  document.body.append(mask);
}

/** 操作界面用和城池详情一样的中缝展开；再次渲染同一界面时不重播。返回时收回。 */
function showNpcPanel(list, panel, shown) {
  list.replaceChildren(panel);
  if (!shown) runSlit(panel, 'enter');
}

function hideNpcPanel(list, restore, done) {
  const panel = list.querySelector(':scope > .npc-interact');
  if (!panel || motionReduced()) {
    restore();
    if (done) done();
    return;
  }
  const top = panel.offsetTop;
  panel.remove();
  restore();
  const cards = [...list.children];
  list.style.position = 'relative';
  panel.classList.add('is-city-leave');
  panel.style.position = 'absolute';
  panel.style.left = '0';
  panel.style.right = '0';
  panel.style.top = `${top}px`;
  panel.style.zIndex = '6';
  list.append(panel);
  for (const card of cards) {
    card.animate(
      [{ opacity: 0.2, transform: 'translateY(8px)' }, { opacity: 1, transform: 'none' }],
      { duration: 340, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' },
    );
  }
  runSlit(panel, 'leave', () => {
    panel.remove();
    if (done) done();
  });
}

function captivePanel(entry) {
  const panel = document.createElement('div');
  panel.className = 'npc-interact';
  const title = document.createElement('strong');
  title.textContent = [entry.name || 'NPC', genderText(entry.gender), entry.ownerName ? `归属 ${entry.ownerName}` : ''].filter(Boolean).join(' · ');
  const status = document.createElement('p');
  status.className = 'npc-interact-status';
  const atMain = entry.isMain === true;
  const breedGender = lordBreedGender();
  const opposite = !!(breedGender && entry.gender && breedGender !== entry.gender);
  const breedLimit = Math.max(0, Math.round(Number(npcState.breedLimit) || 0));
  const breedUsed = Math.max(0, Math.round(Number(entry.breedCount) || 0));
  const young = entry.phase === 'growing' || entry.phase === 'pending';
  if (young) status.textContent = '这名俘虏还不能结婚或繁衍';
  else if (!atMain) status.textContent = '结婚和繁衍需要先把俘虏派在主城';
  else if (!entry.married) status.textContent = '结婚后可以繁衍';
  else if (!breedGender) status.textContent = '主公还没有性别';
  else if (!opposite) status.textContent = '同性不可繁衍';
  else if (breedUsed >= breedLimit) status.textContent = `繁衍次数已用完（${breedUsed}/${breedLimit}）`;
  else if (entry.breedStart) status.textContent = '繁衍进行中';
  else status.textContent = `还可以繁衍 ${Math.max(0, breedLimit - breedUsed)} 次`;
  const place = document.createElement('p');
  place.className = 'npc-post is-captive';
  place.textContent = `位置 ${entry.cityName || '城池'}`;
  const actions = document.createElement('div');
  actions.className = 'npc-interact-actions';
  actions.append(
    interactButton('返回', '', () => {
      selectedCaptiveId = '';
      renderCaptives();
    }),
    interactButton('处死', '', () => confirmExecute(entry)),
    interactButton('通知', '', () => net.send({ t: 'npc-captive-notify', id: entry.id })),
    interactButton('结婚', 'is-acquire', () => openKinshipModal(entry, 'marry', 'npc-captive-marry')),
    interactButton('繁衍', 'is-acquire', () => openBreedModal(entry, 'npc-captive-breed')),
    interactButton('召回', '', () => net.send({ t: 'npc-captive-recall', id: entry.id })),
  );
  panel.append(title, status, place, actions);
  return panel;
}

function renderCaptives() {
  if (!refs.mineCaptiveList) return;
  const list = Array.isArray(npcState.captives) ? npcState.captives : [];
  const maxCaptives = Number.isFinite(Number(npcState.maxCaptives)) ? Math.max(0, Math.round(Number(npcState.maxCaptives))) : 12;
  const pages = Math.max(1, Math.ceil(list.length / CAPTIVE_PAGE_SIZE));
  if (captivePage > pages - 1) captivePage = pages - 1;
  if (captivePage < 0) captivePage = 0;
  const selected = selectedCaptiveId ? list.find((entry) => entry.id === selectedCaptiveId) : null;
  if (selectedCaptiveId && !selected) {
    selectedCaptiveId = '';
  }
  if (refs.mineCaptiveCount) refs.mineCaptiveCount.textContent = `${list.length}/${maxCaptives}`;
  if (refs.mineCaptivePager) refs.mineCaptivePager.classList.toggle('hidden', !!selected || list.length <= CAPTIVE_PAGE_SIZE);
  if (refs.mineCaptivePage) refs.mineCaptivePage.textContent = `${captivePage + 1}/${pages}`;
  if (selected) {
    const typing = document.activeElement instanceof Element
      && refs.mineCaptiveList.contains(document.activeElement)
      && document.activeElement.matches('input, textarea, select');
    if (typing) return;
    captiveLeaving = false;
    const opening = !captiveShown;
    captiveShown = true;
    captiveOpenFrom = null;
    showNpcPanel(refs.mineCaptiveList, captivePanel(selected), !opening);
    return;
  }
  if (captiveShown && !captiveLeaving) {
    captiveShown = false;
    captiveLeaving = true;
    hideNpcPanel(refs.mineCaptiveList, () => {
      captiveLeaving = false;
      renderCaptives();
      captiveLeaving = true;
    }, () => {
      captiveLeaving = false;
    });
    return;
  }
  if (captiveLeaving) return;
  const slice = list.slice(captivePage * CAPTIVE_PAGE_SIZE, captivePage * CAPTIVE_PAGE_SIZE + CAPTIVE_PAGE_SIZE);
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'pp-empty';
    empty.textContent = '暂无俘虏';
    refs.mineCaptiveList.replaceChildren(empty);
    return;
  }
  refs.mineCaptiveList.replaceChildren(...slice.map((entry) => captiveCard(entry)));
}

function interactButton(text, className, onClick, disabled) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = `npc-btn${className ? ` ${className}` : ''}`;
  btn.textContent = text;
  btn.disabled = !!disabled;
  btn.addEventListener('click', onClick);
  return btn;
}

function ownCities() {
  if (Array.isArray(myCities.list) && myCities.list.length) return myCities.list;
  const row = (roundRoster.players || []).find((item) => item && item.id === me.id);
  if (!row) return [];
  if (Array.isArray(row.cities) && row.cities.length) return row.cities;
  return row.city ? [row.city] : [];
}

function postOf(entry) {
  const post = entry && entry.post;
  if (!post || post.tone === 'none' || !post.label) return { label: '未派遣', tone: 'none' };
  return post;
}

function ransomForm(entry) {
  const box = document.createElement('form');
  box.className = 'npc-ransom';
  const pending = (npcState.ransoms || []).find((row) => row && row.role === 'owner' && row.npcId === entry.id);
  if (pending) {
    const wait = document.createElement('p');
    wait.textContent = `已向 ${pending.toName || '对方'} 提出赎回，等待同意`;
    box.append(wait);
    return box;
  }
  const cities = ownCities().filter((city) => city && city.id);
  const main = cities.find((city) => city.isMain === true) || cities[0];
  const subs = cities.filter((city) => city !== main);
  const stock = { money: 0, food: 0, troops: 0 };
  for (const city of subs) {
    const bag = city.resources || {};
    stock.money += Number(bag.money) || 0;
    stock.food += Number(bag.food) || 0;
    stock.troops += Number(bag.troops) || 0;
  }
  const vassals = (relations.list || []).filter((row) => row && row.lordId === me.id);
  const lead = document.createElement('p');
  lead.textContent = '赎回条件可以多选。钱、粮、兵从副城库存扣除，主城不能交出去。选中的附庸在对方同意后改投俘虏方。';
  box.append(lead);

  const cityBox = document.createElement('div');
  cityBox.className = 'npc-ransom-group';
  if (!subs.length) {
    const empty = document.createElement('p');
    empty.textContent = '没有可交出的副城';
    cityBox.append(empty);
  } else {
    for (const city of subs) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = city.id;
      input.className = 'npc-ransom-city';
      label.append(input, document.createTextNode(` 副城 · ${city.name || '城池'}`));
      cityBox.append(label);
    }
  }
  box.append(cityBox);

  for (const kind of [
    ['money', '钱', stock.money],
    ['food', '粮', stock.food],
    ['troops', '兵', stock.troops],
  ]) {
    const row = document.createElement('label');
    row.className = 'npc-ransom-pay';
    const use = document.createElement('input');
    use.type = 'checkbox';
    use.className = 'npc-ransom-use';
    const amount = document.createElement('input');
    amount.type = 'number';
    amount.min = '1';
    amount.max = String(Math.max(0, Math.floor(kind[2])));
    amount.placeholder = '数量';
    amount.className = 'npc-ransom-amount';
    amount.dataset.kind = kind[0];
    amount.disabled = true;
    use.disabled = kind[2] <= 0;
    use.addEventListener('change', () => {
      amount.disabled = !use.checked;
      if (use.checked && !amount.value) amount.value = String(Math.max(1, Math.min(1, Math.floor(kind[2]))));
    });
    row.append(use, document.createTextNode(` ${kind[1]}（副城共 ${Math.floor(kind[2])}）`), amount);
    box.append(row);
  }

  const vassalBox = document.createElement('div');
  vassalBox.className = 'npc-ransom-group';
  if (!vassals.length) {
    const empty = document.createElement('p');
    empty.textContent = '没有可交出的附庸';
    vassalBox.append(empty);
  } else {
    for (const row of vassals) {
      const label = document.createElement('label');
      const input = document.createElement('input');
      input.type = 'checkbox';
      input.value = row.vassalId;
      input.className = 'npc-ransom-vassal';
      label.append(input, document.createTextNode(` 附庸 · ${row.vassalName || row.vassalId}`));
      vassalBox.append(label);
    }
  }
  box.append(vassalBox);

  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.className = 'npc-btn is-acquire';
  submit.textContent = '提出赎回';
  box.append(submit);
  box.addEventListener('submit', (event) => {
    event.preventDefault();
    const payload = {
      t: 'npc-ransom-offer',
      id: entry.id,
      cityIds: [...box.querySelectorAll('.npc-ransom-city:checked')].map((input) => input.value),
      vassalIds: [...box.querySelectorAll('.npc-ransom-vassal:checked')].map((input) => input.value),
      money: 0,
      food: 0,
      troops: 0,
    };
    for (const input of box.querySelectorAll('.npc-ransom-amount')) {
      const use = input.parentElement.querySelector('.npc-ransom-use');
      if (!use || !use.checked) continue;
      payload[input.dataset.kind] = Math.max(0, Math.round(Number(input.value) || 0));
    }
    ransomForId = '';
    net.send(payload);
  });
  return box;
}

function ransomLine(offer) {
  const parts = [];
  if (offer.cities && offer.cities.length) parts.push(`副城 ${offer.cities.map((city) => city.name).join('、')}`);
  if (offer.money) parts.push(`钱 ${offer.money}`);
  if (offer.food) parts.push(`粮 ${offer.food}`);
  if (offer.troops) parts.push(`兵 ${offer.troops}`);
  if (offer.vassals && offer.vassals.length) {
    parts.push(`附庸 ${offer.vassals.map((row) => row.name).join('、')}（同意后改投你）`);
  }
  return parts.length ? parts.join('，') : '没有列出条件';
}

function captiveNoticeCard(npc) {
  const card = document.createElement('article');
  card.className = `npc-card npc-quality-${npc.quality || 'N'}`;
  const head = document.createElement('div');
  head.className = 'npc-card-head';
  const quality = document.createElement('b');
  quality.className = 'npc-quality';
  quality.textContent = npc.quality || 'N';
  const meta = document.createElement('span');
  meta.textContent = [npc.name || 'NPC', genderText(npc.gender)].filter(Boolean).join(' · ');
  head.append(quality, meta);
  const stats = document.createElement('div');
  stats.className = 'npc-stats';
  stats.append(
    npcStat('政', npc.politics),
    npcStat('商', npc.commerce),
    npcStat('军', npc.military),
  );
  card.append(head, stats);
  if (npc.place) {
    const place = document.createElement('p');
    place.className = 'npc-post is-captive';
    place.textContent = `位置 ${npc.place}`;
    card.append(place);
  }
  return card;
}

function openCaptiveNotice(msg) {
  const old = document.getElementById('npcCaptiveMask');
  if (old) old.remove();
  const npcs = Array.isArray(msg && msg.npcs) ? msg.npcs.filter((npc) => npc && npc.id) : [];
  if (!npcs.length) return;
  const mask = document.createElement('div');
  mask.id = 'npcCaptiveMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card npc-captive-notice';
  const title = document.createElement('h2');
  title.textContent = '俘虏提示';
  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  desc.textContent = `${(msg && msg.captorName) || '攻方'} 俘虏了你的 NPC，关在「${(msg && msg.cityName) || '城池'}」。`;
  const list = document.createElement('div');
  list.className = 'npc-captive-list';
  for (const npc of npcs) {
    const item = document.createElement('div');
    item.className = 'npc-captive-item';
    const ransom = document.createElement('button');
    ransom.type = 'button';
    ransom.className = 'npc-btn is-acquire npc-captive-ransom';
    ransom.textContent = '赎人';
    const slot = document.createElement('div');
    ransom.addEventListener('click', () => {
      if (slot.childElementCount) {
        slot.replaceChildren();
        return;
      }
      slot.append(ransomForm({ id: npc.id }));
    });
    item.append(captiveNoticeCard(npc), ransom, slot);
    list.append(item);
  }
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const close = document.createElement('button');
  close.type = 'button';
  close.textContent = '关闭';
  close.addEventListener('click', () => {
    net.send({ t: 'npc-captive-notice-close' });
    mask.remove();
  });
  actions.append(close);
  card.append(title, desc, list, actions);
  mask.append(card);
  document.body.append(mask);
}

function showRansomPrompt(offer) {
  const mask = document.createElement('div');
  mask.id = 'npcRansomMask';
  mask.className = 'modal-mask';
  mask.dataset.id = offer.id;
  const card = document.createElement('div');
  card.className = 'modal-card npc-ransom-card';
  const title = document.createElement('h2');
  title.textContent = '赎回请求';
  const desc = document.createElement('p');
  desc.textContent = `${offer.fromName || '玩家'} 想赎回 ${offer.npcName || 'NPC'}。同意后这名成员回到对方名下，位置变为未派遣。`;
  const terms = document.createElement('p');
  terms.textContent = ransomLine(offer);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const reject = document.createElement('button');
  reject.type = 'button';
  reject.textContent = '拒绝';
  const agree = document.createElement('button');
  agree.type = 'button';
  agree.className = 'primary';
  agree.textContent = '同意';
  const reply = (accept) => {
    mask.remove();
    net.send({ t: 'npc-ransom-reply', id: offer.id, accept });
  };
  reject.addEventListener('click', () => reply(false));
  agree.addEventListener('click', () => reply(true));
  actions.append(reject, agree);
  card.append(title, desc, terms, actions);
  mask.append(card);
  document.body.append(mask);
}

function syncRansomPrompt() {
  const incoming = (npcState.ransoms || []).filter((row) => row && row.role === 'captor');
  const current = document.getElementById('npcRansomMask');
  if (!incoming.length) {
    if (current) current.remove();
    return;
  }
  const offer = incoming[0];
  if (current && current.dataset.id === offer.id) return;
  if (current) current.remove();
  showRansomPrompt(offer);
}

const PAY_KINDS = [
  ['money', '钱'],
  ['food', '粮'],
  ['troops', '兵'],
  ['honor', '荣誉'],
  ['premium', '元宝'],
];

function haveResource(key) {
  if (key === 'premium') return Math.max(0, Math.round(Number(myPremium.value) || 0));
  return Math.max(0, Math.round(Number(myResources[key]) || 0));
}

function payParts(source) {
  const src = source && typeof source === 'object' ? source : {};
  return PAY_KINDS.map(([key, name]) => ({
    key,
    name,
    need: Math.max(0, Math.round(Number(src[key]) || 0)),
    have: haveResource(key),
  }));
}

function costBox(raw) {
  const box = { money: 0, food: 0, troops: 0, honor: 0, premium: 0 };
  for (const part of payParts(raw)) box[part.key] = part.need;
  return box;
}

function appendPayAmounts(el, rows, field) {
  rows.forEach((part, index) => {
    if (index) el.append(document.createTextNode('、'));
    if (part.key === 'premium') {
      el.append(document.createTextNode(`${part.name} ${part[field]}`));
      return;
    }
    const values = document.createElement('span');
    paintResourceValues(values, [{ kind: part.key, text: String(part[field]) }]);
    el.append(values);
  });
}

function openPayModal({ title, who, parts, okText, onOk }) {
  document.getElementById('npcKinshipMask')?.remove();
  const rows = Array.isArray(parts) ? parts : [];
  const short = rows.some((part) => part.need > part.have);
  const mask = document.createElement('div');
  mask.id = 'npcKinshipMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card npc-kinship-card';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const line = document.createElement('p');
  line.textContent = who;
  const cost = document.createElement('p');
  const priced = rows.filter((part) => part.need > 0);
  if (priced.length) {
    cost.append(document.createTextNode('消耗 '));
    appendPayAmounts(cost, priced, 'need');
  } else {
    cost.textContent = '本次不消耗资源';
  }
  card.append(heading, line, cost);
  for (const part of priced) {
    const row = document.createElement('p');
    row.className = part.need > part.have ? 'is-short' : '';
    row.append(document.createTextNode('现有 '));
    appendPayAmounts(row, [part], 'have');
    card.append(row);
  }
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => mask.remove());
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.className = 'primary';
  ok.textContent = okText || '确定';
  ok.disabled = short;
  ok.addEventListener('click', () => {
    if (ok.disabled) return;
    mask.remove();
    onOk();
  });
  actions.append(cancel, ok);
  card.append(actions);
  mask.append(card);
  document.body.append(mask);
}

function openKinshipModal(entry, kind, messageType) {
  const verb = kind === 'divorce' ? '离婚' : '结婚';
  openPayModal({
    title: verb,
    who: `与 ${entry.name || '人才'} ${verb}`,
    parts: payParts(kind === 'divorce' ? npcState.divorceCost : npcState.marryCost),
    okText: kind === 'divorce' ? '支付并离婚' : '支付并结婚',
    onOk: () => {
      net.send({ t: messageType || (kind === 'divorce' ? 'npc-divorce' : 'npc-marry'), id: entry.id });
    },
  });
}

function breedRequirementRows(entry, captive) {
  const post = entry && entry.post;
  const atMain = captive
    ? entry.isMain === true
    : !!(post && post.tone === 'own' && post.isMain === true);
  const breedGender = lordBreedGender();
  const opposite = !!(breedGender && entry.gender && breedGender !== entry.gender);
  const linked = entry.alliance === 'linked';
  const partnerOpposite = !!(entry.allianceGender && entry.gender && entry.allianceGender !== entry.gender);
  const breeding = !!entry.breedStart;
  const limit = Math.max(0, Math.round(Number(npcState.breedLimit) || 0));
  const used = Math.max(0, Math.round(Number(entry.breedCount) || 0));
  const young = entry.phase === 'growing' || entry.phase === 'pending';
  const short = payParts(npcState.breedCost).some((part) => part.need > part.have);
  const rows = [];
  if (!hasEnteredGame()) rows.push({ ok: false, text: '需要在对局中' });
  rows.push(
    { ok: !!entry.married, text: entry.married ? '已经结婚' : '需要先结婚' },
    { ok: !young, text: young ? '还没有成年，不能繁衍' : '已经成年' },
    { ok: atMain, text: atMain ? 'NPC 在自己的主城' : '需要把这名 NPC 派在自己的主城' },
    linked
      ? {
        ok: partnerOpposite,
        text: partnerOpposite
          ? '与联姻对象性别不同'
          : (entry.allianceGender ? '同性不能繁衍' : '联姻对象没有性别'),
      }
      : { ok: opposite, text: opposite ? '与主公性别不同' : (breedGender ? '同性不能繁衍' : '主公还没有性别') },
    { ok: !breeding, text: breeding ? '繁衍还在进行' : '当前没有进行中的繁衍' },
    { ok: used < limit, text: used < limit ? `还可以繁衍 ${Math.max(0, limit - used)} 次` : `繁衍次数已用完（${used}/${limit}）` },
    { ok: !short, text: short ? '资源不足' : '资源足够支付繁衍消耗' },
  );
  return rows;
}

function openBreedModal(entry, messageType) {
  const captive = messageType === 'npc-captive-breed';
  const rows = breedRequirementRows(entry, captive);
  const blocked = rows.some((row) => !row.ok);
  document.getElementById('npcKinshipMask')?.remove();
  const mask = document.createElement('div');
  mask.id = 'npcKinshipMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card npc-kinship-card';
  const heading = document.createElement('h2');
  heading.textContent = '繁衍';
  const line = document.createElement('p');
  line.textContent = `与 ${entry.name || 'NPC'} 繁衍`;
  const list = document.createElement('div');
  list.className = 'npc-breed-conditions';
  for (const row of rows) {
    const item = document.createElement('p');
    item.className = row.ok ? '' : 'is-short';
    item.textContent = `${row.ok ? '满足' : '未满足'}：${row.text}`;
    list.append(item);
  }
  const parts = payParts(npcState.breedCost);
  const priced = parts.filter((part) => part.need > 0);
  const cost = document.createElement('p');
  cost.textContent = priced.length
    ? `消耗 ${priced.map((part) => `${part.name} ${part.need}`).join('、')}`
    : '本次不消耗资源';
  card.append(heading, line, list, cost);
  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  const ok = document.createElement('button');
  ok.type = 'button';
  ok.textContent = blocked ? '条件不足' : '支付并繁衍';
  ok.disabled = blocked;
  cancel.addEventListener('click', () => mask.remove());
  mask.addEventListener('click', (event) => {
    if (event.target === mask) mask.remove();
  });
  ok.addEventListener('click', () => {
    if (ok.disabled) return;
    mask.remove();
    net.send({ t: messageType || 'npc-breed', id: entry.id });
  });
  actions.append(cancel, ok);
  card.append(actions);
  mask.append(card);
  document.body.append(mask);
}

function placeNpcHelpTip(btn, tip) {
  const rect = btn.getBoundingClientRect();
  const margin = 8;
  const gap = 6;
  const width = Math.min(240, Math.max(160, window.innerWidth - margin * 2));
  let left = rect.right - width;
  if (left < margin) left = margin;
  if (left + width > window.innerWidth - margin) left = window.innerWidth - margin - width;
  const spaceBelow = window.innerHeight - rect.bottom - gap - margin;
  const spaceAbove = rect.top - gap - margin;
  const above = spaceBelow < 140 && spaceAbove > spaceBelow;
  const limit = Math.max(72, Math.min(320, above ? spaceAbove : spaceBelow));
  tip.style.width = `${toLayoutLength(width)}px`;
  tip.style.maxHeight = `${toLayoutLength(limit)}px`;
  tip.style.left = `${toLayoutX(left)}px`;
  tip.style.right = 'auto';
  tip.style.bottom = 'auto';
  tip.style.top = `${toLayoutY(above ? margin : rect.bottom + gap)}px`;
  tip.style.display = 'block';
  if (above) {
    const height = tip.getBoundingClientRect().height || limit;
    tip.style.top = `${toLayoutY(Math.max(margin, rect.top - gap - height))}px`;
  }
}

function npcHelp() {
  const wrap = document.createElement('span');
  wrap.className = 'pp-help';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'pp-help-btn';
  btn.setAttribute('aria-label', '人才操作说明');
  btn.textContent = '?';
  const tip = document.createElement('span');
  tip.className = 'pp-help-tip';
  tip.setAttribute('role', 'tooltip');
  let scrollEl = null;
  const place = () => placeNpcHelpTip(btn, tip);
  const onScroll = () => {
    if (tip.style.display === 'block') place();
  };
  const show = () => {
    place();
    if (scrollEl) return;
    scrollEl = btn.closest('.vassal-scroll') || btn.closest('.player-panel') || wrap;
    scrollEl.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
  };
  const hide = () => {
    tip.style.display = '';
    scrollEl?.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onScroll);
    scrollEl = null;
  };
  wrap.addEventListener('pointerenter', () => {
    if (!acceptHoverTip(wrap)) return;
    show();
  });
  wrap.addEventListener('pointerleave', hide);
  wrap.addEventListener('focusin', show);
  wrap.addEventListener('focusout', (event) => {
    if (!wrap.contains(event.relatedTarget)) hide();
  });
  const lines = [
    ['结婚', '按钮始终可以点。消耗由游戏规则统一配置，所有人才相同。资源足够并确定后结为夫妻。'],
    ['离婚', '解除夫妻关系，进行中的繁衍也会中止。消耗由游戏规则统一配置，资源足够并确定后才会离婚。'],
    ['任免', '在城池面板的管理页、官员子标签任命。太守政、商、军都生效，司农只生效政，司商只生效商，校尉只生效军。'],
    ['召回', '取消驻城，该城不再享受这名人才的加成，位置变为未派遣。'],
    ['赎回', '人才在非己方城池时出现。可选副城、钱、粮、兵或附庸，对方同意后位置变为未派遣。'],
    ['放弃', '放回卡池，本局还可以再被抽到。'],
    ['繁衍', '按钮始终可以点。能否繁衍在弹窗里逐条列出：对局中、已结婚、已成年、派在自己的主城、与当前主公性别不同、没有进行中的繁衍、次数未用完、资源足够。联姻后改看联姻对象。男女人才都可以。条件不足时不能确认。'],
    ['馈赠', '还没有结算规则。'],
  ];
  for (const [label, text] of lines) {
    const name = document.createElement('b');
    name.textContent = label;
    const detail = document.createElement('span');
    detail.textContent = text;
    tip.append(name, detail);
  }
  wrap.append(btn, tip);
  return wrap;
}

function interactPanel(entry) {
  const panel = document.createElement('div');
  panel.className = 'npc-interact';
  const title = document.createElement('strong');
  title.textContent = entry.name || '人才';
  const head = document.createElement('div');
  head.className = 'npc-interact-head';
  const back = interactButton('返回', '', () => {
    selectedFamilyId = '';
    ransomForId = '';
    renderFamily();
  });
  head.append(back, title);
  const status = document.createElement('p');
  status.className = 'npc-interact-status';
  const post = postOf(entry);
  const breedGender = lordBreedGender();
  const opposite = !!(breedGender && entry.gender && breedGender !== entry.gender);
  const atMain = post.tone === 'own' && post.isMain === true;
  const partnerSame = !!(entry.allianceGender && entry.gender && entry.allianceGender === entry.gender);
  const breedLimit = Math.max(0, Math.round(Number(npcState.breedLimit) || 0));
  const breedUsed = Math.max(0, Math.round(Number(entry.breedCount) || 0));
  const breedLeft = Math.max(0, breedLimit - breedUsed);
  const pendingAlliance = entry.alliance === 'pending';
  if (pendingAlliance) status.textContent = `联姻中，等待 ${entry.allianceWith || '对方'}`;
  else if (!entry.married) status.textContent = '可以结婚';
  else if (entry.alliance === 'linked' && !atMain) status.textContent = `联姻 ${entry.allianceWith}。需要把人才派在自己的主城`;
  else if (entry.alliance === 'linked' && partnerSame) status.textContent = `联姻 ${entry.allianceWith}。同性不能繁衍`;
  else if (entry.alliance === 'linked' && entry.breedStart) status.textContent = `联姻 ${entry.allianceWith}。繁衍进行中`;
  else if (entry.alliance === 'linked' && breedUsed >= breedLimit) status.textContent = `联姻 ${entry.allianceWith}。繁衍次数已用完（${breedUsed}/${breedLimit}）`;
  else if (entry.alliance === 'linked') status.textContent = `联姻 ${entry.allianceWith}。还可以繁衍 ${breedLeft} 次`;
  else if (!atMain) status.textContent = '需要把这名人才派在自己的主城';
  else if (!breedGender) status.textContent = '主公还没有性别';
  else if (!opposite) status.textContent = '同性不可繁衍';
  else if (breedUsed >= breedLimit) status.textContent = `繁衍次数已用完（${breedUsed}/${breedLimit}）`;
  else if (entry.breedStart) status.textContent = '繁衍进行中';
  else status.textContent = `还可以繁衍 ${breedLeft} 次`;
  const actions = document.createElement('div');
  actions.className = 'npc-interact-actions';
  const captured = post.tone === 'captive';
  const stationed = post.tone === 'own' || post.tone === 'vassal' || post.tone === 'lost';
  const stationButton = captured
    ? interactButton('赎回', 'is-acquire', () => {
      ransomForId = ransomForId === entry.id ? '' : entry.id;
      renderFamily();
    })
    : stationed
      ? interactButton('召回', '', () => net.send({ t: 'npc-recall', id: entry.id }))
      : null;
  const buttons = [
    interactButton(entry.married ? '离婚' : '结婚', entry.married ? '' : 'is-acquire', () => {
      openKinshipModal(entry, entry.married ? 'divorce' : 'marry');
    }, entry.married && pendingAlliance),
  ];
  if (stationButton) buttons.push(stationButton);
  buttons.push(
    interactButton('放弃', '', () => net.send({ t: 'npc-release', id: entry.id }), pendingAlliance),
    interactButton('繁衍', 'is-acquire', () => {
      openBreedModal(entry);
    }),
    interactButton('馈赠', '', () => showGameToast('馈赠还没有结算规则')),
  );
  actions.append(...buttons);
  const place = document.createElement('p');
  place.className = `npc-post is-${post.tone}`;
  place.textContent = captured
    ? `位置 ${post.label} · 被 ${post.captorName || '其他玩家'} 俘虏`
    : `位置 ${post.label}`;
  const times = document.createElement('p');
  times.className = 'npc-breed-count';
  times.textContent = `繁衍 ${breedUsed}/${breedLimit}`;
  panel.append(head, status, place, times, actions);
  if (captured && ransomForId === entry.id) panel.append(ransomForm(entry));
  return panel;
}

function setMineRosterTab(tab) {
  const name = tab === 'family' || tab === 'captive' || tab === 'lord' ? tab : 'city';
  const panes = {
    lord: document.getElementById('mineLordSection'),
    family: document.getElementById('mineFamilySection'),
    captive: document.getElementById('mineCaptiveSection'),
    city: document.getElementById('mineCitySection'),
  };
  const tabs = {
    lord: document.getElementById('mineTabLord'),
    family: document.getElementById('mineTabFamily'),
    captive: document.getElementById('mineTabCaptive'),
    city: document.getElementById('mineTabCity'),
  };
  for (const key of Object.keys(panes)) {
    if (panes[key]) panes[key].hidden = key !== name;
    if (tabs[key]) {
      tabs[key].classList.toggle('is-active', key === name);
      tabs[key].setAttribute('aria-selected', String(key === name));
    }
  }
  document.dispatchEvent(new CustomEvent(name === 'city' ? 'rts-city-tab' : 'rts-city-tab-hide'));
}

function renderFamily() {
  syncDrawRecruitBtn();
  if (!refs.mineFamilyList) return;
  const members = familyMembers();
  const maxOwned = npcState.maxOwned || 12;
  const used = familyUsedCount();
  const pages = Math.max(1, Math.ceil(members.length / NPC_PAGE_SIZE));
  if (familyPage > pages - 1) familyPage = pages - 1;
  if (familyPage < 0) familyPage = 0;
  const selected = selectedFamilyId ? members.find((entry) => entry.id === selectedFamilyId) : null;
  if (selectedFamilyId && !selected) selectedFamilyId = '';
  if (refs.mineFamilyCount) refs.mineFamilyCount.textContent = `${used}/${maxOwned}`;
  if (refs.mineFamilyPager) refs.mineFamilyPager.classList.toggle('hidden', !!selected || members.length <= NPC_PAGE_SIZE);
  if (refs.mineFamilyPage) refs.mineFamilyPage.textContent = `${familyPage + 1}/${pages}`;
  if (selected) {
    const typing = document.activeElement instanceof Element
      && refs.mineFamilyList.contains(document.activeElement)
      && document.activeElement.matches('input, textarea, select');
    if (typing) return;
    familyLeaving = false;
    const opening = !familyShown;
    familyShown = true;
    familyOpenFrom = null;
    showNpcPanel(refs.mineFamilyList, interactPanel(selected), !opening);
  } else if (familyShown && !familyLeaving) {
    familyShown = false;
    familyLeaving = true;
    hideNpcPanel(refs.mineFamilyList, () => {
      familyLeaving = false;
      renderFamily();
      familyLeaving = true;
    }, () => {
      familyLeaving = false;
    });
  } else if (!familyLeaving) {
    const slice = members
      .slice(familyPage * NPC_PAGE_SIZE, familyPage * NPC_PAGE_SIZE + NPC_PAGE_SIZE)
      .filter((entry) => !inflightOwned.has(entry.id));
    if (!members.length) {
      const empty = document.createElement('div');
      empty.className = 'pp-empty';
      empty.textContent = '暂无人才';
      refs.mineFamilyList.replaceChildren(empty);
    } else if (!slice.length) {
      const pending = document.createElement('div');
      pending.className = 'pp-empty';
      pending.textContent = '收入人才中';
      refs.mineFamilyList.replaceChildren(pending);
    } else {
      refs.mineFamilyList.replaceChildren(...slice.map((entry) => npcCard(entry)));
    }
  }
  tickFamilyBars();
  syncDrawRecruitBtn();
  if (drawOpen) syncDrawBoard();
}

function setDrawHint(text) {
  if (!refs.npcDrawHint) return;
  refs.npcDrawHint.textContent = text || '';
  refs.npcDrawHint.classList.toggle('hidden', !text);
}

function setOpsActionsHidden(hidden) {
  const actions = refs.gameOps && refs.gameOps.querySelector('.ops-actions');
  if (!actions) return;
  actions.classList.toggle('hidden', hidden);
  actions.setAttribute('aria-hidden', String(hidden));
}

function setDrawOpen(open) {
  drawOpen = open;
  document.documentElement.classList.toggle('is-npc-draw', open);
  if (!refs.npcDrawStage) return;
  refs.npcDrawStage.classList.toggle('hidden', !open);
  refs.npcDrawStage.setAttribute('aria-hidden', String(!open));
  setOpsActionsHidden(open);
  if (refs.npcDrawOpsTitle) {
    refs.npcDrawOpsTitle.classList.toggle('hidden', !open);
    refs.npcDrawOpsTitle.setAttribute('aria-hidden', String(!open));
  }
  if (!open) {
    awaitingDraw = false;
    if (refs.npcDrawBoard) refs.npcDrawBoard.replaceChildren();
    resolvingIds.clear();
  }
  syncDrawConfirm();
}

function closeDrawStage() {
  if (!drawOpen) return;
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  const unclaimed = pending.filter((npc) => !resolvingIds.has(npc.id));
  for (const npc of unclaimed) {
    recyclingIds.add(npc.id);
    net.send({ t: 'npc-abandon', id: npc.id });
  }
  recycleArrival = awaitingDraw && !unclaimed.length;
  if (pending.length) {
    npcState = {
      ...npcState,
      pending: pending.filter((npc) => resolvingIds.has(npc.id)),
      poolLeft: (Number(npcState.poolLeft) || 0) + unclaimed.length,
    };
    renderFamily();
  }
  setDrawOpen(false);
}

function spawnSparks(host, count, color) {
  const layer = document.createElement('div');
  layer.className = 'draw-particles';
  for (let i = 0; i < count; i += 1) {
    const spark = document.createElement('i');
    const angle = (Math.PI * 2 * i) / count + Math.random() * 0.4;
    const dist = 46 + Math.random() * 70;
    spark.style.setProperty('--dx', `${Math.cos(angle) * dist}px`);
    spark.style.setProperty('--dy', `${Math.sin(angle) * dist}px`);
    spark.style.background = color;
    spark.style.animationDelay = `${Math.random() * 0.08}s`;
    layer.append(spark);
  }
  host.append(layer);
  window.setTimeout(() => layer.remove(), 800);
}

function qualityColor(quality) {
  if (quality === 'SSR') return '#e8b45a';
  if (quality === 'SR') return '#c9a7ff';
  if (quality === 'R') return '#7eb6ff';
  return '#3fe0c8';
}

function finishResolve(slot, id) {
  if (slot.dataset.resolved === '1') return;
  slot.dataset.resolved = '1';
  resolvingIds.delete(id);
  const landed = inflightOwned.delete(id);
  slot.remove();
  if (landed) {
    const owned = Array.isArray(npcState.owned) ? npcState.owned : [];
    const index = owned.findIndex((npc) => npc.id === id);
    if (index >= 0) familyPage = Math.floor(index / NPC_PAGE_SIZE);
    renderFamily();
  }
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  if (!pending.length && resolvingIds.size === 0) setDrawHint('');
}

function ensureMinePanel() {
  if (!refs.minePanel || !refs.minePanel.classList.contains('hidden')) return;
  openFactionTab('self');
}

function focusLandingPage(id) {
  const owned = Array.isArray(npcState.owned) ? npcState.owned : [];
  const index = owned.findIndex((npc) => npc.id === id);
  if (index < 0) return;
  const page = Math.floor(index / NPC_PAGE_SIZE);
  if (familyPage === page) return;
  familyPage = page;
  renderFamily();
}

function familyTargetRect() {
  const list = refs.mineFamilyList;
  if (!list) return null;
  ensureMinePanel();
  list.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  const cards = [...list.querySelectorAll('.npc-card')];
  const listRect = list.getBoundingClientRect();
  const gap = 8;
  const used = cards.length + document.querySelectorAll('.draw-flyer-wrap').length;
  const sample = cards[0] ? cards[0].getBoundingClientRect() : null;
  const width = sample ? sample.width : Math.max(72, (listRect.width - gap) / 2);
  const height = sample ? sample.height : Math.max(72, listRect.height);
  if (used < NPC_PAGE_SIZE) {
    const col = used % 2;
    const row = Math.floor(used / 2);
    return {
      left: listRect.left + col * (width + gap),
      top: listRect.top + row * (height + gap),
      width,
      height,
    };
  }
  return {
    left: listRect.left + (listRect.width - width) / 2,
    top: listRect.top + Math.max(0, (listRect.height - height) / 2),
    width,
    height,
  };
}

function flyAcquire(slot, id, onDone) {
  const complete = () => {
    finishResolve(slot, id);
    if (typeof onDone === 'function') onDone();
  };
  if (!slot.isConnected) {
    complete();
    return;
  }
  focusLandingPage(id);
  const target = familyTargetRect();
  const from = slot.getBoundingClientRect();
  const host = refs.gameViewport || document.body;
  if (!target || !from.width || !from.height) {
    complete();
    return;
  }
  const hostRect = host.getBoundingClientRect();
  const front = slot.querySelector('.draw-front');
  const face = (front || slot).cloneNode(true);
  face.classList.add('draw-flyer');
  face.querySelectorAll('.npc-actions, .draw-particles').forEach((el) => el.remove());
  const quality = [...slot.querySelector('.draw-card')?.classList || []].find((name) => name.startsWith('npc-quality-'));
  const flyer = document.createElement('div');
  flyer.className = `draw-flyer-wrap ${quality || 'npc-quality-N'}`;
  flyer.style.left = `${toLayoutLength(from.left - hostRect.left)}px`;
  flyer.style.top = `${toLayoutLength(from.top - hostRect.top)}px`;
  flyer.style.width = `${toLayoutLength(from.width)}px`;
  flyer.style.height = `${toLayoutLength(from.height)}px`;
  flyer.append(face);
  host.append(flyer);
  slot.classList.add('is-flying');

  const scale = Math.min(
    1,
    Math.max(0.18, Math.min(target.width / from.width, target.height / from.height)),
  );
  const dx = (target.left + target.width / 2) - (from.left + from.width / 2);
  const dy = (target.top + target.height / 2) - (from.top + from.height / 2);
  const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  let settled = false;
  const done = () => {
    if (settled) return;
    settled = true;
    flyer.remove();
    complete();
  };
  if (typeof flyer.animate === 'function') {
    const anim = flyer.animate([
      { transform: 'translate(0px, 0px) scale(1)', opacity: 1, filter: 'brightness(1.5)' },
      { transform: `translate(${dx}px, ${dy}px) scale(${scale})`, opacity: 0.92, filter: 'brightness(1)' },
    ], {
      duration: reduce ? 1 : 680,
      easing: 'cubic-bezier(0.2, 0.75, 0.2, 1)',
      fill: 'forwards',
    });
    anim.onfinish = done;
    anim.oncancel = done;
  }
  window.setTimeout(done, reduce ? 40 : 900);
}

function playResolve(slot, kind) {
  const id = slot.dataset.id;
  if (!id || resolvingIds.has(id)) return;
  resolvingIds.add(id);
  slot.classList.add(kind === 'acquire' ? 'is-acquire-fx' : 'is-abandon-fx');
  spawnSparks(slot, kind === 'acquire' ? 16 : 12, kind === 'acquire' ? '#e8b45a' : '#ff6b5e');
  net.send({ t: kind === 'acquire' ? 'npc-acquire' : 'npc-abandon', id });
  if (kind === 'acquire') {
    window.setTimeout(() => flyAcquire(slot, id), 280);
    return;
  }
  slot.addEventListener('animationend', (event) => {
    if (event.target !== slot) return;
    if (event.animationName !== 'draw-abandon') return;
    finishResolve(slot, id);
  });
}

function buildDrawCard(npc, index) {
  const slot = document.createElement('div');
  slot.className = 'draw-slot';
  slot.dataset.id = npc.id;
  slot.style.setProperty('--i', String(index));

  const card = document.createElement('article');
  card.className = `draw-card npc-quality-${npc.quality || 'N'}`;

  const back = document.createElement('div');
  back.className = 'draw-face draw-back';
  back.innerHTML = '<span>召</span>';

  const front = document.createElement('div');
  front.className = 'draw-face draw-front';
  front.dataset.mark = npc.quality || 'N';
  const head = document.createElement('div');
  head.className = 'npc-card-head';
  const quality = document.createElement('b');
  quality.className = 'npc-quality';
  quality.textContent = npc.quality || 'N';
  const meta = document.createElement('span');
  meta.textContent = `${npc.name || 'NPC'} · ${genderText(npc.gender)}`;
  head.append(quality, meta);
  const stand = npcPortrait(npc, 'draw-stand');
  const stats = document.createElement('div');
  stats.className = 'npc-stats';
  stats.append(
    npcStat('政', npc.politics),
    npcStat('商', npc.commerce),
    npcStat('军', npc.military),
  );
  front.append(...[head, stand, stats].filter(Boolean));
  card.append(back, front);
  slot.append(card);

  const sparks = npc.quality === 'SSR' ? 18 : npc.quality === 'SR' ? 12 : 8;
  window.setTimeout(() => {
    if (slot.isConnected) spawnSparks(slot, sparks, qualityColor(npc.quality));
  }, 520 + index * 180);
  return slot;
}

function syncDrawBoard() {
  if (!drawOpen || !refs.npcDrawBoard) return;
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  const ids = new Set(pending.map((npc) => npc.id));
  for (const el of [...refs.npcDrawBoard.children]) {
    if (!ids.has(el.dataset.id) && !resolvingIds.has(el.dataset.id)) el.remove();
  }
  pending.forEach((npc, index) => {
    if (resolvingIds.has(npc.id)) return;
    if (refs.npcDrawBoard.querySelector(`[data-id="${CSS.escape(npc.id)}"]`)) return;
    refs.npcDrawBoard.append(buildDrawCard(npc, index));
  });
  if (pending.length) {
    awaitingDraw = false;
    setDrawHint('');
  } else if (resolvingIds.size === 0 && !awaitingDraw) {
    setDrawHint('');
  }
  syncDrawConfirm();
}

function syncDrawConfirm() {
  const button = refs.npcDrawConfirm;
  if (!button) return;
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  button.disabled = !drawOpen || !pending.some((npc) => npc && !resolvingIds.has(npc.id));
}

function confirmDraw() {
  const board = refs.npcDrawBoard;
  const slots = board
    ? [...board.querySelectorAll('.draw-slot')].filter((slot) => slot.dataset.id && slot.dataset.resolved !== '1')
    : [];
  if (!slots.length) return;
  openFactionTab('self');
  setMineRosterTab('family');
  if (refs.npcDrawConfirm) refs.npcDrawConfirm.disabled = true;
  let left = slots.length;
  const finished = () => {
    left -= 1;
    if (left > 0) return;
    setDrawOpen(false);
  };
  slots.forEach((slot, index) => {
    const id = slot.dataset.id;
    if (!resolvingIds.has(id)) {
      resolvingIds.add(id);
      net.send({ t: 'npc-acquire', id });
    }
    window.setTimeout(() => flyAcquire(slot, id, finished), index * 90);
  });
}

function closeOverlaysForDraw() {
  document.dispatchEvent(new CustomEvent('rts-close-in-chat'));
  document.dispatchEvent(new CustomEvent('rts-collapse-goal'));
  document.dispatchEvent(new CustomEvent('rts-hide-city-info'));
}

function showDrawStage() {
  closeOverlaysForDraw();
  recycleArrival = false;
  setPanelOpen(true);
  setDrawOpen(true);
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  if (pending.length) {
    awaitingDraw = false;
    setDrawHint('');
    syncDrawBoard();
    return;
  }
  awaitingDraw = true;
  setDrawHint('星门开启中');
  if (refs.npcDrawBoard) refs.npcDrawBoard.replaceChildren();
}

function abandonUnclaimed() {
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  const unclaimed = pending.filter((npc) => npc && !resolvingIds.has(npc.id));
  for (const npc of unclaimed) {
    recyclingIds.add(npc.id);
    net.send({ t: 'npc-abandon', id: npc.id });
  }
  if (!unclaimed.length) return;
  npcState = {
    ...npcState,
    pending: pending.filter((npc) => npc && resolvingIds.has(npc.id)),
    poolLeft: (Number(npcState.poolLeft) || 0) + unclaimed.length,
  };
  if (refs.npcDrawBoard) {
    for (const npc of unclaimed) {
      refs.npcDrawBoard.querySelector(`[data-id="${CSS.escape(npc.id)}"]`)?.remove();
    }
  }
}

function requestDraw() {
  if (familyAtLimit()) return;
  const pending = Array.isArray(npcState.pending) ? npcState.pending : [];
  const resume = (!drawOpen && pending.length > 0) || resolvingIds.size > 0;
  if (!resume && familySlotsLeft() < DRAW_SLOT_NEED) {
    showGameToast(DRAW_SLOT_TEXT, 'warn');
    return;
  }
  closeOverlaysForDraw();
  if (!drawOpen && pending.length) {
    showDrawStage();
    return;
  }
  if (drawOpen) abandonUnclaimed();
  if (resolvingIds.size) {
    showDrawStage();
    return;
  }
  openPayModal({
    title: '招募人才',
    who: '支付成功后招募人才',
    parts: payParts(npcState.drawCost),
    okText: '支付并招募',
    onOk: () => {
      drawPayPending = true;
      showDrawStage();
      awaitingDraw = true;
      setDrawHint('星门开启中');
      if (refs.npcDrawBoard) refs.npcDrawBoard.replaceChildren();
      net.send({ t: 'npc-draw' });
    },
  });
}

function pendingChildren() {
  return (Array.isArray(npcState.children) ? npcState.children : []).filter((child) => child && child.phase === 'pending');
}

function buildChildCard(child) {
  const card = document.createElement('article');
  card.className = `npc-child-card npc-quality-${child.quality || 'N'}`;
  const stand = npcPortrait(child, 'npc-child-stand');
  const title = document.createElement('strong');
  title.textContent = '获得后代';
  const meta = document.createElement('p');
  meta.textContent = `${child.quality || 'N'} · ${genderText(child.gender)} · ${child.relation || ''}`;
  const stats = document.createElement('div');
  stats.className = 'npc-stats';
  stats.append(
    npcStat('政', child.politics),
    npcStat('商', child.commerce),
    npcStat('军', child.military),
  );
  const bornAt = postOf(child);
  const place = document.createElement('p');
  place.className = `npc-post is-${bornAt.tone}`;
  place.textContent = `位置 ${bornAt.label}`;
  const name = document.createElement('input');
  name.type = 'text';
  name.maxLength = 8;
  name.placeholder = '给后代起名';
  name.className = 'npc-child-name';
  name.setAttribute('aria-label', '后代名字');
  const actions = document.createElement('div');
  actions.className = 'npc-actions';
  const abandon = document.createElement('button');
  abandon.type = 'button';
  abandon.className = 'npc-btn';
  abandon.textContent = '放弃';
  const raise = document.createElement('button');
  raise.type = 'button';
  raise.className = 'npc-btn is-acquire npc-child-raise';
  raise.textContent = '抚养';
  const fullNote = document.createElement('p');
  fullNote.className = 'npc-child-full';
  fullNote.textContent = FAMILY_FULL_TEXT;
  const syncRaise = () => {
    const full = familyAtLimit();
    fullNote.classList.toggle('hidden', !full);
    raise.disabled = full || !name.value.trim();
    raise.title = full ? FAMILY_FULL_TEXT : '';
  };
  syncRaise();
  name.addEventListener('input', syncRaise);
  abandon.addEventListener('click', () => playChildAction('abandon', child));
  raise.addEventListener('click', () => {
    if (familyAtLimit()) {
      showGameToast(FAMILY_FULL_TEXT);
      syncRaise();
      return;
    }
    const value = name.value.trim();
    if (!value) return;
    playChildAction('raise', child, value);
  });
  actions.append(abandon, raise);
  card.append(...[stand, title, meta, stats, place, fullNote, name, actions].filter(Boolean));
  return card;
}

function openChildStage(child) {
  if (!refs.npcChildStage || !refs.npcChildBoard) return;
  childShownId = child.id;
  childClosing = false;
  refs.npcChildBoard.replaceChildren(buildChildCard(child));
  if (familyAtLimit()) showGameToast(FAMILY_FULL_TEXT);
  refs.npcChildStage.classList.remove('hidden', 'is-leave');
  refs.npcChildStage.classList.add('is-arrive');
  refs.npcChildStage.setAttribute('aria-hidden', 'false');
}

function closeChildStage() {
  if (!refs.npcChildStage || refs.npcChildStage.classList.contains('hidden')) {
    childShownId = '';
    return;
  }
  if (childClosing) return;
  childClosing = true;
  refs.npcChildStage.classList.remove('is-arrive');
  refs.npcChildStage.classList.add('is-leave');
  window.setTimeout(() => {
    if (!refs.npcChildStage) return;
    refs.npcChildStage.classList.add('hidden');
    refs.npcChildStage.classList.remove('is-leave');
    refs.npcChildStage.setAttribute('aria-hidden', 'true');
    if (refs.npcChildBoard) refs.npcChildBoard.replaceChildren();
    childShownId = '';
    childClosing = false;
    const next = pendingChildren()[0];
    if (next) openChildStage(next);
  }, 420);
}

function playChildAction(kind, child, name) {
  const card = refs.npcChildBoard && refs.npcChildBoard.querySelector('.npc-child-card');
  if (!card || card.dataset.busy === '1') return;
  card.dataset.busy = '1';
  card.classList.add(kind === 'raise' ? 'is-raise-fx' : 'is-abandon-fx');
  spawnSparks(card, kind === 'raise' ? 18 : 12, kind === 'raise' ? '#e8b45a' : '#ff6b5e');
  window.setTimeout(() => {
    if (kind === 'raise') net.send({ t: 'npc-child-raise', id: child.id, name });
    else net.send({ t: 'npc-child-abandon', id: child.id });
    closeChildStage();
  }, 460);
}

function syncChildRaiseState() {
  const card = refs.npcChildBoard && refs.npcChildBoard.querySelector('.npc-child-card');
  if (!card) return;
  const full = familyAtLimit();
  const note = card.querySelector('.npc-child-full');
  const raise = card.querySelector('.npc-child-raise');
  const name = card.querySelector('.npc-child-name');
  if (note) note.classList.toggle('hidden', !full);
  if (raise) {
    raise.disabled = full || !(name && name.value.trim());
    raise.title = full ? FAMILY_FULL_TEXT : '';
  }
}

function syncChildStage() {
  const pending = pendingChildren();
  if (!refs.npcChildStage) return;
  if (!pending.length) {
    if (!refs.npcChildStage.classList.contains('hidden')) closeChildStage();
    return;
  }
  const current = pending.find((child) => child.id === childShownId);
  if (current && !refs.npcChildStage.classList.contains('hidden')) {
    syncChildRaiseState();
    return;
  }
  if (!childClosing) openChildStage(current || pending[0]);
}

function maybeAskGender() {
  document.getElementById('genderChoiceMask')?.remove();
}

function setNpcState(msg) {
  npcKnown = true;
  const serverPending = Array.isArray(msg && msg.pending) ? msg.pending : [];
  npcState = {
    poolLeft: Number(msg && msg.poolLeft) || 0,
    pending: serverPending,
    owned: Array.isArray(msg && msg.owned) ? msg.owned : [],
    children: Array.isArray(msg && msg.children) ? msg.children : [],
    gender: msg && (msg.gender === 'male' || msg.gender === 'female') ? msg.gender : '',
    maxOwned: Number.isFinite(Number(msg && msg.maxOwned)) ? Math.max(1, Math.round(Number(msg.maxOwned))) : 12,
    maxCaptives: Number.isFinite(Number(msg && msg.maxCaptives)) ? Math.max(0, Math.round(Number(msg.maxCaptives))) : 12,
    familyUsed: Number(msg && msg.familyUsed) || 0,
    breedDays: Number(msg && msg.breedDays) || 3,
    growthDays: Number(msg && msg.growthDays) || 5,
    breedLimit: Number.isFinite(Number(msg && msg.breedLimit)) ? Math.max(0, Math.round(Number(msg.breedLimit))) : 1,
    drawCost: costBox(msg && msg.drawCost),
    marryCost: costBox(msg && msg.marryCost),
    divorceCost: costBox(msg && msg.divorceCost),
    breedCost: costBox(msg && msg.breedCost),
    day: Number(msg && msg.day) || 0,
    dayStartedAt: Number(msg && msg.dayStartedAt) || 0,
    daySeconds: Number(msg && msg.daySeconds) || 0,
    ransoms: Array.isArray(msg && msg.ransoms) ? msg.ransoms : [],
    captives: Array.isArray(msg && msg.captives) ? msg.captives : [],
  };
  inflightOwned.clear();
  for (const npc of npcState.owned) {
    if (resolvingIds.has(npc.id)) inflightOwned.add(npc.id);
  }
  if (recycleArrival && !drawOpen) {
    recycleArrival = false;
    const unclaimed = serverPending.filter((npc) => !resolvingIds.has(npc.id));
    for (const npc of unclaimed) {
      recyclingIds.add(npc.id);
      net.send({ t: 'npc-abandon', id: npc.id });
    }
    if (unclaimed.length) {
      npcState = {
        ...npcState,
        pending: serverPending.filter((npc) => resolvingIds.has(npc.id)),
        poolLeft: (Number(npcState.poolLeft) || 0) + unclaimed.length,
      };
    }
  }
  if (recyclingIds.size) {
    const stillPending = new Set(serverPending.map((npc) => npc.id));
    for (const id of recyclingIds) {
      if (!stillPending.has(id)) recyclingIds.delete(id);
    }
    const pending = npcState.pending.filter((npc) => !recyclingIds.has(npc.id));
    if (pending.length !== npcState.pending.length) {
      npcState = { ...npcState, pending };
    }
  }
  if (drawPayPending && (npcState.pending || []).length) {
    drawPayPending = false;
    showDrawStage();
  }
  renderMinePanel();
  renderFamily();
  renderCaptives();
  syncChildStage();
  syncRansomPrompt();
  maybeAskGender();
  for (const listener of npcStateListeners) listener();
}

function setPanelOpen(open) {
  if (!open) document.getElementById('lordSkillMask')?.remove();
  if (!open) openFactionTab('');
}

export function heldCaptives() {
  return Array.isArray(npcState.captives) ? npcState.captives.slice() : [];
}

/** 可以任免到城池官职的 NPC：已成年的家族、后代和俘虏。 */
export function officeCandidates() {
  const rows = [];
  for (const entry of Array.isArray(npcState.owned) ? npcState.owned : []) {
    if (entry && entry.phase !== 'growing' && entry.phase !== 'pending') rows.push(entry);
  }
  for (const entry of Array.isArray(npcState.children) ? npcState.children : []) {
    if (entry && entry.phase !== 'growing' && entry.phase !== 'pending') rows.push(entry);
  }
  for (const entry of Array.isArray(npcState.captives) ? npcState.captives : []) {
    if (entry && entry.phase !== 'growing' && entry.phase !== 'pending') rows.push(entry);
  }
  return rows;
}

/** 派到这座城的 NPC：自己的家族、后代，以及关在这座城的俘虏。 */
export function npcsPostedIn(cityId) {
  const id = String(cityId || '');
  if (!id) return [];
  const rows = [];
  for (const entry of Array.isArray(npcState.owned) ? npcState.owned : []) {
    if (entry && entry.post && String(entry.post.cityId || '') === id) rows.push({ ...entry, postedAs: 'family' });
  }
  for (const entry of Array.isArray(npcState.children) ? npcState.children : []) {
    if (entry && entry.post && String(entry.post.cityId || '') === id) rows.push({ ...entry, postedAs: 'child' });
  }
  for (const entry of Array.isArray(npcState.captives) ? npcState.captives : []) {
    if (entry && String(entry.cityId || '') === id) rows.push({ ...entry, postedAs: 'captive' });
  }
  return rows;
}

const npcStateListeners = new Set();

export function onNpcState(listener) {
  if (typeof listener === 'function') npcStateListeners.add(listener);
}

export function closeMinePanel() {
  setPanelOpen(false);
}

export function initMinePanel() {
  onPanelOpen((source) => {
    if (source !== 'mine' && source !== 'vassal') setPanelOpen(false);
  });
  document.addEventListener('rts-self-tab', () => {
    renderMinePanel();
    renderFamily();
    renderCaptives();
  });
  net.on('resources', () => {
    if (refs.minePanel && !refs.minePanel.classList.contains('hidden')) schedulePaint(renderMinePanel);
  });
  net.on('npc-state', setNpcState);
  net.on('npc-captive-notice', openCaptiveNotice);
  net.on('toast', (msg) => {
    if (drawPayPending && msg && msg.topic === 'npc-draw') {
      drawPayPending = false;
    }
    if (!awaitingDraw || !drawOpen) return;
    awaitingDraw = false;
    setDrawHint((msg && msg.text) || '抽卡没有成功');
  });
  if (refs.mineFamilyHelp && refs.mineFamilyHelp.dataset.bound !== '1') {
    refs.mineFamilyHelp.dataset.bound = '1';
    refs.mineFamilyHelp.append(npcHelp());
  }
  net.on('lord-skill-result', (msg) => {
    const text = msg && msg.text ? String(msg.text) : '';
    const lord = myLord();
    const skill = lord && Array.isArray(lord.skills)
      ? lord.skills.find((row) => Number(row.id) === Number(msg && msg.skillId))
      : null;
    if (skill && msg) {
      if ('readyDay' in msg) skill.readyDay = Number(msg.readyDay) || 0;
      if ('readyAt' in msg) skill.readyAt = Number(msg.readyAt) || 0;
      if ('cooldownTotalMs' in msg) skill.cooldownTotalMs = Number(msg.cooldownTotalMs) || 0;
      if ('status' in msg) skill.status = String(msg.status || '');
      if (skill.name === '火牛破敌' && 'fireOx' in msg) skill.fireOx = msg.fireOx === true;
      if (skill.name === '火烧赤壁' && 'fireWall' in msg) skill.fireWall = msg.fireWall === true;
      if (skill.name === '图穷匕见' && 'daggerCities' in msg) skill.dagger = Array.isArray(msg.daggerCities) && msg.daggerCities.length > 0;
    }
    if (msg && msg.ok) {
      document.getElementById('lordSkillMask')?.remove();
      showGameToast(text || '已使用技能');
      syncSkillButton();
      return;
    }
    const error = document.querySelector('#lordSkillMask [data-skill-error]');
    if (error) error.textContent = text || '技能没有使用';
    else showGameToast(text || '技能没有使用');
    paintLordSkillModal();
    const use = document.querySelector('#lordSkillMask [data-skill-ok]');
    if (use && skill && !skillCoolingText(skill)) use.disabled = false;
  });
  if (refs.mineDrawBtn && refs.mineDrawBtn.dataset.bound !== '1') {
    refs.mineDrawBtn.dataset.bound = '1';
    refs.mineDrawBtn.addEventListener('click', requestDraw);
  }
  if (refs.npcDrawClose && refs.npcDrawClose.dataset.bound !== '1') {
    refs.npcDrawClose.dataset.bound = '1';
    refs.npcDrawClose.addEventListener('click', closeDrawStage);
  }
  if (refs.npcDrawConfirm && refs.npcDrawConfirm.dataset.bound !== '1') {
    refs.npcDrawConfirm.dataset.bound = '1';
    refs.npcDrawConfirm.addEventListener('click', confirmDraw);
  }
  document.addEventListener('rts-mine-roster-reset', () => setMineRosterTab('city'));
  for (const button of document.querySelectorAll('#mineRosterSection [data-mine-tab]')) {
    if (button.dataset.bound === '1') continue;
    button.dataset.bound = '1';
    button.addEventListener('click', () => setMineRosterTab(button.dataset.mineTab));
  }
  if (refs.mineFamilyPrev && refs.mineFamilyPrev.dataset.bound !== '1') {
    refs.mineFamilyPrev.dataset.bound = '1';
    refs.mineFamilyPrev.addEventListener('click', () => {
      familyPage -= 1;
      renderFamily();
    });
  }
  if (refs.mineFamilyNext && refs.mineFamilyNext.dataset.bound !== '1') {
    refs.mineFamilyNext.dataset.bound = '1';
    refs.mineFamilyNext.addEventListener('click', () => {
      familyPage += 1;
      renderFamily();
    });
  }
  if (refs.mineCaptivePrev && refs.mineCaptivePrev.dataset.bound !== '1') {
    refs.mineCaptivePrev.dataset.bound = '1';
    refs.mineCaptivePrev.addEventListener('click', () => {
      captivePage -= 1;
      renderCaptives();
    });
  }
  if (refs.mineCaptiveNext && refs.mineCaptiveNext.dataset.bound !== '1') {
    refs.mineCaptiveNext.dataset.bound = '1';
    refs.mineCaptiveNext.addEventListener('click', () => {
      captivePage += 1;
      renderCaptives();
    });
  }
  renderFamily();
  window.setInterval(tickFamilyBars, 500);
}
