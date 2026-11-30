/**
 * 攻打 / 出征
 * - 「攻打」按钮打开右侧「攻打面板」（与城池面板同尺寸），画布切攻击光标，再次点击收回
 * - 面板里点选目标城池或点地图选目标，选出兵城池 / 野外驻军并逐项填数量，确认后发给服务端
 * - 服务端算最短路径、行军速度并广播给所有对局玩家
 * - 本模块同时接收 march-state，供 view.js 绘制所有玩家的行军路线
 */

import { net } from '../net.js';
import { notifyPanelOpen, onPanelOpen } from './panelBus.js';
import {
  CITY_TILE_CHARS,
  attackState,
  getGameMap,
  inGameView,
  lobby,
  marchView,
  me,
  myResources,
  refs,
  relations,
  retargetPick,
  roundRoster,
} from './state.js';

let dialog = null;
let noticeEl = null;
let noticeTimer = null;

function numberOrZero(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

/**
 * 只保留仍有兵的部队。
 * 服务端历史上可能残留兵力为 0 的部队记录（粮耗裁兵只置 0 未删除），
 * 客户端不接收这类记录，避免地图继续画士兵贴图、悬浮提示显示“兵力：0”。
 */
function liveMarches(rows) {
  return (Array.isArray(rows) ? rows : []).filter((row) => row && numberOrZero(row.troops) > 0);
}

function cityAtCell(map, x, y) {
  if (!map || !Array.isArray(map.grid)) return null;
  const row = map.grid[y];
  if (!row) return null;
  const index = CITY_TILE_CHARS.indexOf(row[x] || '');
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

/** 同势力所有城池，用于势力根玩家判断前线是否接壤 */
function factionCities() {
  const ids = factionPlayerIds();
  const out = [];
  for (const p of roundRoster.players) {
    if (ids.has(p.id)) out.push(...playerCitiesOf(p));
  }
  return out;
}

function isVassalPlayer() {
  return (relations.list || []).some((row) => row && row.vassalId === me.id);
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

/** 两座城的领地是否接壤（与服务端 citiesAdjacent 同口径） */
function citiesAdjacent(map, cityA, cityB) {
  if (!map || !cityA || !cityB || cityA.id === cityB.id) return false;
  const indexA = (map.cities || []).findIndex((c) => c && c.id === cityA.id);
  const indexB = (map.cities || []).findIndex((c) => c && c.id === cityB.id);
  if (indexA < 0 || indexB < 0) return false;
  const charA = CITY_TILE_CHARS[indexA];
  const charB = CITY_TILE_CHARS[indexB];
  if (!charA || !charB) return false;
  for (let y = 0; y < map.height; y += 1) {
    const row = map.grid[y];
    if (!row) continue;
    for (let x = 0; x < map.width; x += 1) {
      if (row[x] !== charA) continue;
      for (const n of hexNeighbors(x, y, map.width, map.height)) {
        const nRow = map.grid[n.y];
        if (nRow && nRow[n.x] === charB) return true;
      }
    }
  }
  return false;
}

/** 城池核心格（与服务端 cityCore 同口径） */
function cityCoreOf(city) {
  if (!city) return null;
  if (Number.isInteger(city.x) && Number.isInteger(city.y)) return { x: city.x, y: city.y };
  const map = getGameMap();
  if (!map || !Array.isArray(map.cities) || !Array.isArray(map.grid)) return null;
  const index = map.cities.findIndex((item) => item && item.id === city.id);
  const char = index >= 0 ? CITY_TILE_CHARS[index] : '';
  if (!char) return null;
  for (let y = 0; y < map.height; y += 1) {
    const row = map.grid[y];
    if (!row) continue;
    for (let x = 0; x < map.width; x += 1) {
      if (row[x] === char) return { x, y };
    }
  }
  return null;
}

/**
 * 与服务端 shortestPath 同口径的步数：只在城池格之间走，返回格数（不含起点）。
 * 仅用于弹窗里展示「多少格 / 大约多久」，真正行军路线仍由服务端计算。
 */
function mapStepCount(map, from, to) {
  if (!map || !from || !to || !Array.isArray(map.grid)) return null;
  const { width, height } = map;
  if (from.x < 0 || from.y < 0 || to.x < 0 || to.y < 0) return null;
  if (from.x >= width || from.y >= height || to.x >= width || to.y >= height) return null;
  const tileAt = (x, y) => {
    const row = map.grid[y];
    if (!row) return -1;
    return CITY_TILE_CHARS.indexOf(row[x] || '');
  };
  if (tileAt(from.x, from.y) < 0 || tileAt(to.x, to.y) < 0) return null;
  const startIdx = from.y * width + from.x;
  const goalIdx = to.y * width + to.x;
  if (startIdx === goalIdx) return 0;
  const dist = new Int32Array(width * height).fill(-1);
  const queue = [startIdx];
  dist[startIdx] = 0;
  for (let head = 0; head < queue.length; head += 1) {
    const cur = queue[head];
    if (cur === goalIdx) return dist[cur];
    const cx = cur % width;
    const cy = Math.floor(cur / width);
    for (const n of hexNeighbors(cx, cy, width, height)) {
      if (tileAt(n.x, n.y) < 0) continue;
      const idx = n.y * width + n.x;
      if (dist[idx] !== -1) continue;
      dist[idx] = dist[cur] + 1;
      queue.push(idx);
    }
  }
  return null;
}

/** 单城库存兵力；game-start / resources 都会下发每城的 resources */
function cityTroopsOf(city) {
  if (!city) return 0;
  const stock = city.resources && typeof city.resources === 'object' ? city.resources : null;
  const raw = stock ? stock.troops : city.troops;
  return Math.max(0, Math.floor(numberOrZero(raw)));
}

/**
 * 本次出兵可选的来源：自己的城池（带可用兵力、行军格数），
 * 攻打核心时再加上自己的野外驻军。行军的合法性（接壤 / 路线）按服务端同口径预判。
 */
function collectMarchSources(map, city, hit, marching, stepSeconds) {
  const list = [];
  if (!map) return list;
  const occupied = new Set(
    marchView.battles.filter((b) => b && b.cityId).map((b) => String(b.cityId)),
  );
  const vassal = isVassalPlayer();
  const factionTouches = factionCities().some((front) => citiesAdjacent(map, front, city));
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const troops = cityTroopsOf(origin);
    if (troops <= 0) continue;
    if (occupied.has(String(origin.id))) continue;
    if (!marching) {
      if (vassal && !citiesAdjacent(map, origin, city)) continue;
      if (!vassal && !factionTouches) continue;
    }
    const core = cityCoreOf(origin);
    if (!core) continue;
    const steps = mapStepCount(map, core, hit);
    if (steps === null || steps < 1) continue;
    list.push({
      type: 'city',
      cityId: origin.id,
      name: origin.name || '城池',
      isMain: origin.isMain === true,
      troops,
      steps,
      seconds: stepSeconds ? steps * stepSeconds : 0,
    });
  }
  if (!marching) {
    for (const march of marchView.marches) {
      if (!march || march.isOwn !== true || march.status !== 'garrison' || march.battleId) continue;
      const cell = march.target || march.from;
      if (!cell || isCityCoreCellClient(cell)) continue;
      const troops = Math.max(0, Math.floor(numberOrZero(march.troops)));
      if (troops <= 0) continue;
      const steps = mapStepCount(map, cell, hit);
      if (steps === null || steps < 1) continue;
      list.push({
        type: 'garrison',
        marchId: march.id,
        name: `野外驻军 (${cell.x}, ${cell.y})`,
        troops,
        steps,
        seconds: stepSeconds ? steps * stepSeconds : 0,
      });
    }
  }
  return list;
}

/**
 * 征调面板（附庸侧）用：列出自己能出兵的城池 —— 有兵、未交战、能沿城池格走到宗主指定城池的核心。
 * 征调不要求与目标接壤，只要路线可达（与服务端 resolveVassalOrder 的口径一致）。
 */
export function collectMobilizeSources(city) {
  const map = getGameMap();
  const core = city ? cityCoreOf(city) : null;
  if (!map || !core) return [];
  const stepSeconds = stepSecondsPerTile();
  const occupied = new Set(
    marchView.battles.filter((b) => b && b.cityId).map((b) => String(b.cityId)),
  );
  const list = [];
  for (const origin of ownCities()) {
    if (!origin || !origin.id) continue;
    const troops = cityTroopsOf(origin);
    if (troops <= 0) continue;
    if (occupied.has(String(origin.id))) continue;
    const from = cityCoreOf(origin);
    if (!from) continue;
    const steps = mapStepCount(map, from, core);
    if (steps === null || steps < 1) continue;
    list.push({
      type: 'city',
      cityId: origin.id,
      name: origin.name || '城池',
      isMain: origin.isMain === true,
      troops,
      steps,
      seconds: stepSeconds ? steps * stepSeconds : 0,
    });
  }
  list.sort((a, b) => a.steps - b.steps);
  return list;
}

/** 轻提示：只在画布上方闪一下，不打断操作 */export function showNotice(text) {
  if (!refs.gameViewport) return;
  if (!noticeEl) {
    noticeEl = document.createElement('div');
    noticeEl.className = 'game-toast';
    refs.gameViewport.append(noticeEl);
  }
  noticeEl.textContent = text;
  noticeEl.classList.add('show');
  if (noticeTimer) clearTimeout(noticeTimer);
  noticeTimer = setTimeout(() => {
    noticeEl?.classList.remove('show');
  }, 2200);
}

export function setAttackMode(open) {
  const next = Boolean(open) && inGameView();
  const wasActive = attackState.active;
  attackState.active = next;
  if (!next) attackState.target = null;
  const btn = refs.gameOps && refs.gameOps.querySelector('[data-action="attack"]');
  if (btn) btn.classList.toggle('active', next);
  if (refs.canvas) {
    refs.canvas.dataset.attack = next ? '1' : '0';
    refs.canvas.style.cursor = next ? 'crosshair' : '';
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
  showNotice('请点击地图：领地空格＝改派驻扎，城池核心格＝改打该城（Esc 取消）');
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
  if (!city) {
    showNotice('只能改派到城池领地内的格子');
    return true;
  }
  const isCore =
    Number.isInteger(city.x) && Number.isInteger(city.y) && city.x === hit.x && city.y === hit.y;
  if (isCore) {
    // 「变更目标」只改驻扎点：城池核心格不是合法的驻扎点。
    // 想攻城请用顶部的「攻打」按钮（那条流程会走接壤/兵力校验），这里一律拦掉，
    // 避免点一下核心格就把部队从驻扎改成了攻城、直接撞进守军。
    showNotice(`「${city.name}」核心格不能作为驻扎点：请点它领地里的空格；要攻城请用「攻打」按钮`);
    return true;
  }
  net.send({ t: 'retarget-cell', id, x: hit.x, y: hit.y });
  showNotice(`驻扎点改为 (${hit.x}, ${hit.y})「${city.name}」领地，部队开始行军`);
  return true;
}

export function toggleAttackMode() {
  if (!inGameView()) return;
  if (attackState.active) {
    setAttackMode(false);
    return;
  }
  setAttackMode(true);
  if (refs.opsHint) refs.opsHint.textContent = '攻打模式：点击地图上的城池核心格选目标';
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
  // 出兵来源标签页：'own' 己方 | 'vassal' 附庸
  tab: 'own',
  // { hit:{x,y}, city, owner, mode:'attack'|'move' }
  target: null,
  // [{ src, checkbox, input, row }]
  rows: [],
  // 征调状态：{ [vassalId]: { status:'pending'|'obeyed'|'defied', targetCityName, decideSeconds } }
  vassalOrderStatus: {},
};

function stepSecondsPerTile() {
  return Math.max(0, Number((lobby.config && lobby.config.marchSecondsPerTile) || 0));
}

function setAttackPanelError(text) {
  if (!refs.apError) return;
  refs.apError.textContent = text || '';
  refs.apError.classList.toggle('hidden', !text);
}

/** 显示 / 隐藏攻打面板；隐藏时一并清掉已选目标和行状态 */
function setAttackPanelVisible(visible) {
  if (!refs.attackPanel) return;
  refs.attackPanel.classList.toggle('hidden', !visible);
  refs.attackPanel.setAttribute('aria-hidden', String(!visible));
  attackPanelState.open = visible;
  if (!visible) {
    attackPanelState.target = null;
    attackPanelState.rows = [];
    setAttackPanelError('');
  }
}

function renderAttackTargetBox() {
  if (!refs.apTargetName || !refs.apTargetMeta) return;
  const t = attackPanelState.target;
  if (!t) {
    refs.apTargetName.textContent = '未选择目标';
    refs.apTargetMeta.textContent = '点击地图上的城池核心格';
    if (refs.apTargetHint) refs.apTargetHint.textContent = '点击城池核心格＝攻打该城；点击领地空格＝行军驻扎（不攻城）。';
  } else if (t.mode === 'move') {
    refs.apTargetName.textContent = `「${t.city.name}」领地 (${t.hit.x}, ${t.hit.y})`;
    refs.apTargetMeta.textContent = '行军驻扎 · 抵达后在空格驻扎，不触发攻城';
    if (refs.apTargetHint) refs.apTargetHint.textContent = '勾选要出兵的城池并分别填写数量；部队抵达后在目标领地空格驻扎。';
  } else {
    const core = cityCoreOf(t.city) || t.hit;
    refs.apTargetName.textContent = `「${t.city.name}」核心 (${core.x}, ${core.y})`;
    refs.apTargetMeta.textContent = t.owner ? `守军 ${t.owner.name}` : '无守军 · 中立城池';
    if (refs.apTargetHint) refs.apTargetHint.textContent = '勾选要出兵的城池（可多选）并分别填写数量；只有本势力接壤范围内的城池能参与进攻，野外驻军可随时出动。';
  }
  if (refs.apTargetBox) refs.apTargetBox.classList.toggle('is-empty', !t);
  if (refs.apClearBtn) refs.apClearBtn.classList.toggle('hidden', !t);
}

/* 出兵来源标签页：己方（城池 / 野外驻军）与附庸（征调） */

/** 标签页视觉状态：只切换来源列表，底部出征 / 行军按钮在两个标签页都常驻 */
function syncAttackTabUI() {
  const vassal = attackPanelState.tab === 'vassal';
  if (refs.apTabOwn) {
    refs.apTabOwn.classList.toggle('is-active', !vassal);
    refs.apTabOwn.setAttribute('aria-selected', String(!vassal));
  }
  if (refs.apTabVassal) {
    refs.apTabVassal.classList.toggle('is-active', vassal);
    refs.apTabVassal.setAttribute('aria-selected', String(vassal));
  }
  if (refs.apSources) refs.apSources.classList.toggle('hidden', vassal);
  if (refs.apVassalList) refs.apVassalList.classList.toggle('hidden', !vassal);
  if (refs.apVassalHint) refs.apVassalHint.classList.toggle('hidden', !vassal);
  if (refs.apConfirmBtn) refs.apConfirmBtn.classList.remove('hidden');
}

function setAttackPanelTab(tab) {
  attackPanelState.tab = tab === 'vassal' ? 'vassal' : 'own';
  syncAttackTabUI();
  if (attackPanelState.tab === 'vassal') {
    renderAttackVassals();
    updateAttackConfirmButton();
  } else {
    updateAttackPanelTotal();
  }
}

/**
 * 可征调的附庸：宗主列表里 lordId 是自己、且还有兵力的附庸玩家。
 * 显示总兵力（其名下所有城池库存的合计）与征调按钮。
 */
function vassalRows() {
  const list = (relations.list || []).filter((row) => row && row.lordId === me.id);
  const rows = [];
  for (const row of list) {
    const player = roundRoster.players.find((item) => item && item.id === row.vassalId);
    const cities = playerCitiesOf(player);
    const cityTroops = cities.reduce((sum, city) => sum + cityTroopsOf(city), 0);
    const troops = cities.length ? cityTroops : Math.max(0, Math.round(numberOrZero(row.troops)));
    rows.push({
      vassalId: row.vassalId,
      name: row.vassalName || (player && player.name) || row.vassalId,
      online: row.online !== false,
      cityCount: cities.length,
      troops,
    });
  }
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh-Hans-CN'));
  return rows;
}

function renderAttackVassals() {
  if (!refs.apVassalList) return;
  const rows = vassalRows();
  refs.apVassalList.textContent = '';
  if (attackPanelState.tab === 'vassal' && refs.apSourceTotal) {
    refs.apSourceTotal.textContent = `附庸 ${rows.length}`;
  }
  if (!rows.length) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '暂无附庸：攻城胜利后可把守方收为附庸';
    refs.apVassalList.append(li);
    return;
  }
  for (const row of rows) {
    const li = document.createElement('li');
    li.className = 'ap-vassal-row';

    const main = document.createElement('div');
    main.className = 'ap-vassal-main';
    const name = document.createElement('strong');
    name.className = 'ap-vassal-name';
    name.textContent = row.name;
    const meta = document.createElement('span');
    meta.className = 'ap-vassal-meta';
    meta.textContent = `${row.online ? '在线' : '离线'} · ${row.cityCount} 城 · 总兵力 ${row.troops}`;
    main.append(name, meta);

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'ap-vassal-call';
    btn.dataset.vassalId = String(row.vassalId || '');
    // 征调状态：无征调→「征调」；等待决策→「待回应」；已领命→「领命」；已抗命→「抗命」
    // 状态只对当时的目标城池有效：宗主换了攻打目标，旧的领命 / 抗命一律回到「征调」
    const currentTargetId = attackPanelState.target && attackPanelState.target.mode === 'attack'
      ? String(attackPanelState.target.city.id)
      : '';
    const rawState = attackPanelState.vassalOrderStatus[row.vassalId] || null;
    const state = rawState && rawState.targetCityId === currentTargetId ? rawState : null;
    if (state && state.status === 'pending') {
      btn.textContent = '待回应';
      btn.disabled = true;
      btn.title = `等待 ${row.name} 在 ${state.decideSeconds || 15} 秒内领命或抗命`;
    } else if (state && state.status === 'obeyed') {
      btn.textContent = '领命';
      btn.disabled = true;
      btn.title = `已领命：你出征时其部队会随军进攻${state.targetCityName ? `「${state.targetCityName}」` : ''}`;
    } else if (state && state.status === 'defied') {
      btn.textContent = '抗命';
      btn.disabled = true;
      btn.title = '该附庸已抗命，本次不派兵';
    } else {
      btn.textContent = '征调';
      btn.disabled = row.troops <= 0 || !row.vassalId;
      if (btn.disabled) btn.title = '该附庸当前没有兵力';
    }

    li.append(main, btn);
    refs.apVassalList.append(li);
  }
}

/** 点「征调」：把当前攻打目标交给该附庸，由对方在征调面板里选择出兵城池与数量 */
function callVassal(vassalId) {
  const t = attackPanelState.target;
  if (!t) {
    showNotice('请先在地图上点选要攻打的城池，再征调附庸');
    return;
  }
  if (t.mode !== 'attack') {
    showNotice('征调只能用于攻打城池核心；行军驻扎请用「己方」标签页');
    return;
  }
  net.send({ t: 'vassal-mobilize', vassalId, cityId: t.city.id });
}

function attackSourceKey(src) {
  return src.type === 'garrison' ? `garrison:${src.marchId}` : `city:${src.cityId}`;
}

/** 底部出征 / 行军按钮：与当前标签页无关，只跟目标和已勾选的己方来源走 */
function updateAttackConfirmButton() {
  if (!refs.apConfirmBtn) return;
  const t = attackPanelState.target;
  const hasChosen = attackPanelState.rows.some((row) => row.checkbox.checked);
  refs.apConfirmBtn.disabled = !t || !hasChosen;
  refs.apConfirmBtn.textContent = t && t.mode === 'move' ? '行军' : '出征';
}

function updateAttackPanelTotal() {
  let selected = 0;
  let available = 0;
  for (const row of attackPanelState.rows) {
    available += row.src.troops;
    if (row.checkbox.checked) selected += Math.max(0, Math.round(numberOrZero(row.input.value)));
  }
  if (refs.apSourceTotal) refs.apSourceTotal.textContent = `已选 ${selected} / 可用 ${available}`;
  updateAttackConfirmButton();
}

/** 出兵来源行：勾选 + 名称 + 可用/格数/秒数 + 数量输入 */
function renderAttackSources(reset) {
  if (!refs.apSources) return;
  const keep = new Map();
  if (!reset) {
    for (const row of attackPanelState.rows) {
      keep.set(attackSourceKey(row.src), {
        checked: row.checkbox.checked,
        value: row.input.value,
      });
    }
  }
  attackPanelState.rows = [];
  refs.apSources.textContent = '';

  const t = attackPanelState.target;
  if (!t) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = '先选择攻打目标，再选择出兵城池。';
    refs.apSources.append(li);
    updateAttackPanelTotal();
    return;
  }

  const map = getGameMap();
  const sources = collectMarchSources(map, t.city, t.hit, t.mode === 'move', stepSecondsPerTile());
  if (!sources.length) {
    const li = document.createElement('li');
    li.className = 'pp-empty';
    li.textContent = t.mode === 'move'
      ? '当前没有可出征的城池兵力：需要城池有兵且能找到通往目标的路线。'
      : '当前没有可用于进攻的兵力：城池需要与目标接壤且在交战中/无兵的城不能出兵。';
    refs.apSources.append(li);
    updateAttackPanelTotal();
    return;
  }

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
    name.textContent = src.name;
    label.append(checkbox, name);

    const amount = document.createElement('input');
    amount.type = 'number';
    amount.className = 'ap-source-amount';
    amount.min = '1';
    amount.max = String(src.troops);
    amount.step = '1';

    const saved = keep.get(attackSourceKey(src));
    const checked = saved ? saved.checked !== false : true;
    const savedValue = saved ? Math.round(numberOrZero(saved.value)) : 0;
    const value = savedValue >= 1 ? Math.min(savedValue, src.troops) : src.troops;
    checkbox.checked = checked;
    amount.value = String(Math.max(1, value));
    amount.disabled = !checked;
    row.classList.toggle('off', !checked);

    line.append(label, amount);

    const meta = document.createElement('span');
    meta.className = 'ap-source-meta';
    meta.textContent = `可用 ${src.troops} · ${src.steps} 格${src.seconds ? ` ≈ ${src.seconds} 秒` : ''}`;

    row.append(line, meta);
    refs.apSources.append(row);
    attackPanelState.rows.push({ src, checkbox, input: amount, row });

    checkbox.addEventListener('change', () => {
      amount.disabled = !checkbox.checked;
      row.classList.toggle('off', !checkbox.checked);
      updateAttackPanelTotal();
    });
    amount.addEventListener('input', updateAttackPanelTotal);
    amount.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        submitAttackPanel();
      }
    });
  }

  updateAttackPanelTotal();
}

function renderAttackPanel(resetSources = false) {
  if (!attackPanelState.open) return;
  renderAttackTargetBox();
  renderAttackSources(resetSources);
  syncAttackTabUI();
  if (attackPanelState.tab === 'vassal') renderAttackVassals();
  setAttackPanelError('');
}

/** 选定攻打目标：mode='attack' 打城池核心，mode='move' 行军到领地空格 */
function setAttackTarget(hit, city, owner, mode) {
  attackPanelState.target = { hit: { x: hit.x, y: hit.y }, city, owner, mode };
  if (!attackState.active) {
    setAttackMode(true);
  } else if (!attackPanelState.open) {
    setAttackPanelVisible(true);
    renderAttackPanel(true);
  } else {
    renderAttackPanel(true);
  }
}

function submitAttackPanel() {
  const t = attackPanelState.target;
  if (!t) return;
  const chosen = [];
  let total = 0;
  for (const row of attackPanelState.rows) {
    if (!row.checkbox.checked) continue;
    const value = Math.round(numberOrZero(row.input.value));
    if (!Number.isFinite(value) || value < 1 || value > row.src.troops) {
      setAttackPanelError(`「${row.src.name}」出兵数量需在 1 到 ${row.src.troops} 之间。`);
      row.input.focus();
      row.input.select();
      return;
    }
    chosen.push(row.src.type === 'garrison'
      ? { type: 'garrison', marchId: row.src.marchId, troops: value }
      : { type: 'city', cityId: row.src.cityId, troops: value });
    total += value;
  }
  if (!chosen.length) {
    setAttackPanelError('请至少勾选一个出兵来源。');
    return;
  }
  if (t.mode === 'move') {
    net.send({ t: 'march-to', x: t.hit.x, y: t.hit.y, troops: total, sources: chosen });
  } else {
    net.send({ t: 'attack', x: t.hit.x, y: t.hit.y, cityId: t.city.id, troops: total, sources: chosen });
  }
  // 指令发出后保留面板（继续打下一座城），只清掉这次的目标
  attackPanelState.target = null;
  attackPanelState.rows = [];
  renderAttackPanel(true);
}

function initAttackPanel() {
  if (!refs.attackPanel || refs.attackPanel.dataset.bound === '1') return;
  refs.attackPanel.dataset.bound = '1';
  if (refs.apClearBtn) {
    refs.apClearBtn.addEventListener('click', () => {
      attackPanelState.target = null;
      renderAttackPanel(true);
      showNotice('已取消选择目标');
    });
  }
  if (refs.apConfirmBtn) refs.apConfirmBtn.addEventListener('click', submitAttackPanel);
  if (refs.apTabOwn) refs.apTabOwn.addEventListener('click', () => setAttackPanelTab('own'));
  if (refs.apTabVassal) refs.apTabVassal.addEventListener('click', () => setAttackPanelTab('vassal'));
  if (refs.apVassalList) {
    refs.apVassalList.addEventListener('click', (event) => {
      const btn = event.target instanceof Element
        ? event.target.closest('[data-vassal-id]')
        : null;
      if (!btn || btn.disabled || !refs.apVassalList.contains(btn)) return;
      callVassal(btn.dataset.vassalId);
    });
  }
  renderAttackPanel(true);
}

/**
 * view.js 点击画布时调用；返回 true 表示本模块吃掉了这次点击。
 * 非城池 / 己方城池不改目标；敌方城池和无主城池都可以出兵，无主城池显示「无守军」。
 * 选中后目标写进右侧攻打面板，出兵数量与来源都在面板里设置。
 */
export function handleAttackClick(hit) {
  if (!attackState.active) return false;
  if (!hit) {
    showNotice('请点击地图内的城池格子');
    return true;
  }
  const map = getGameMap();
  const city = cityAtCell(map, hit.x, hit.y);
  if (!city) {
    showNotice('这里不是城池领地，请点击城池领地或核心格');
    return true;
  }
  const owner = ownerOfCity(city.id);
  const factionIds = factionPlayerIds();
  if (owner && factionIds.has(owner.id)) {
    showNotice(owner.id === me.id ? '不能攻打自己的城池' : '不能攻打同一势力的城池');
    return true;
  }
  const origins = ownCities();
  if (!origins.length) {
    showNotice('你还没有城池，无法出征');
    return true;
  }
  const isCore = Number.isInteger(city.x) && Number.isInteger(city.y) && city.x === hit.x && city.y === hit.y;
  if (!isCore) {
    // 城池领地里的空格：不论是否接壤都可以行军过去并驻扎
    setAttackTarget(hit, city, owner, 'move');
    return true;
  }
  const vassal = isVassalPlayer();
  const frontCities = vassal ? origins : factionCities();
  if (!frontCities.some((front) => citiesAdjacent(map, front, city))) {
    showNotice(vassal
      ? `「${city.name}」与你的城池都不接壤：不能攻打核心，只能行军到它的领地`
      : `「${city.name}」与你的势力都不接壤：不能攻打核心，只能行军到它的领地`);
    return true;
  }
  setAttackTarget(cityCoreOf(city) || hit, city, owner, 'attack');
  return true;
}

/**
 * 追击：选中其他玩家的行军部队后，先弹出「设置追击兵力」面板。
 * 兵力 1 ~ 当前可用兵力；确认后发 {t:'chase', targetId, troops}。
 * 之后追击路线与目标位置变化全部由服务端 march-state 广播，客户端重绘即可。
 */
export function chaseMarch(targetMarch) {
  if (!inGameView()) return;
  if (!targetMarch || !targetMarch.id) return;
  if (targetMarch.status !== 'marching' && targetMarch.status !== 'returning') {
    showNotice('这支部队当前不能追击');
    return;
  }
  const maxTroops = Math.max(0, Math.floor(numberOrZero(myResources.troops)));
  if (maxTroops <= 0) {
    showNotice('当前没有可追击的兵力');
    return;
  }

  closeAttackDialog();
  const mask = document.createElement('div');
  mask.id = 'attackMask';
  mask.className = 'modal-mask';
  const card = document.createElement('div');
  card.className = 'modal-card attack-card';

  const title = document.createElement('h2');
  title.textContent = '设置追击兵力';

  const desc = document.createElement('p');
  desc.className = 'attack-desc';
  const where = targetMarch.status === 'returning'
    ? `返程中 · 返回 ${targetMarch.homeCityName || '对方城池'}`
    : `前往 ${targetMarch.targetCityName || '未知城池'}`;
  desc.textContent = `目标：${targetMarch.playerName || '其他玩家'} 的部队（${where}，${Math.max(0, numberOrZero(targetMarch.troops))} 兵）`;

  const field = document.createElement('div');
  field.className = 'attack-field';
  const label = document.createElement('label');
  label.textContent = '追击兵力';
  const input = document.createElement('input');
  input.id = 'chaseTroops';
  input.type = 'number';
  input.min = '1';
  input.max = String(maxTroops);
  input.step = '1';
  input.value = String(maxTroops);
  field.append(label, input);

  const hint = document.createElement('p');
  hint.className = 'attack-hint';
  hint.textContent = `当前兵力 ${maxTroops}，追击兵力不得小于 1、不得高于已有兵力。`;
  const error = document.createElement('p');
  error.className = 'attack-error hidden';

  const actions = document.createElement('div');
  actions.className = 'modal-actions';
  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'ghost';
  cancel.textContent = '取消';
  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'primary';
  confirm.textContent = '开始追击';

  function submit() {
    const value = Math.round(numberOrZero(input.value));
    if (!Number.isFinite(value) || value < 1 || value > maxTroops) {
      error.textContent = `追击兵力需在 1 到 ${maxTroops} 之间。`;
      error.classList.remove('hidden');
      input.focus();
      input.select();
      return;
    }
    net.send({ t: 'chase', targetId: targetMarch.id, troops: value });
    closeAttackDialog();
  }

  cancel.addEventListener('click', closeAttackDialog);
  confirm.addEventListener('click', submit);
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') submit();
  });
  mask.addEventListener('click', (event) => {
    if (event.target === mask) closeAttackDialog();
  });

  actions.append(cancel, confirm);
  card.append(title, desc, field, hint, error, actions);
  mask.append(card);
  document.body.append(mask);
  dialog = mask;
  setTimeout(() => {
    input.focus();
    input.select();
  }, 0);
}

/** 己方城池被攻打时，给地图区加红色呼吸光晕（只有发光，没有边框线） */
function updateCityAlertGlow(marches, battles) {
  const el = document.getElementById('cityAlertGlow');
  if (!el) return;
  const myCityId = roundRoster.players.find((p) => p.id === me.id && p.city)?.city?.id || '';
  const incoming = !!myCityId && (marches || []).some(
    (m) =>
      m &&
      m.role === 'attack' &&
      m.playerId !== me.id &&
      m.targetCityId === myCityId &&
      m.status !== 'returning' &&
      m.status !== 'garrison',
  );
  const fighting = (battles || []).some(
    (b) => b && !b.field && b.defender && b.defender.id === me.id,
  );
  el.classList.toggle('active', !!(inGameView() && (incoming || fighting)));
}

export function initMarch() {
  const attackBtn = refs.gameOps && refs.gameOps.querySelector('[data-action="attack"]');
  if (attackBtn) attackBtn.addEventListener('click', toggleAttackMode);
  initAttackPanel();
  // 右键取消攻打（捕获阶段处理，先于画布与窗口的右键拦截）
  document.addEventListener('contextmenu', onAttackContextMenu, true);
  // Esc 收回攻打面板
  document.addEventListener('keydown', (event) => {
    if (event.key !== 'Escape' || !attackPanelState.open) return;
    setAttackMode(false);
    showNotice('已取消攻打');
  });

  // 打开其它面板时自动退出攻击模式，避免光标状态和面板状态打架
  onPanelOpen((source) => {
    if (source !== 'attack' && attackState.active) setAttackMode(false);
  });

  net.on('march-state', (msg) => {
    if (!msg) return;
    marchView.marches = liveMarches(msg.marches);
    marchView.battles = Array.isArray(msg.battles) ? msg.battles : [];
    marchView.serverNow = numberOrZero(msg.serverNow);
    marchView.receivedAt = Date.now();
    marchView.offsetMs = marchView.serverNow ? marchView.serverNow - Date.now() : 0;
    updateCityAlertGlow(marchView.marches, marchView.battles);
    window.dispatchEvent(new Event('rts:redraw'));
  });

  // 资源/归属变化时刷新目标信息与出兵来源（不动用户正在填的数量）
  net.on('resources', () => {
    if (!attackPanelState.open) return;
    const t = attackPanelState.target;
    if (t && t.mode === 'attack') {
      const owner = ownerOfCity(t.city.id);
      if (owner && factionPlayerIds().has(owner.id)) {
        attackPanelState.target = null;
        showNotice('这座城已归入你的势力，攻打目标已清除');
      } else if (owner !== t.owner) {
        t.owner = owner;
      }
    }
    renderAttackTargetBox();
    renderAttackSources(false);
    renderAttackVassals();
  });

  // 宗主侧征调状态：等待回应 / 已领命 / 已抗命 / 已随军出发
  net.on('vassal-order-status', (msg) => {
    if (!msg || !msg.vassalId) return;
    if (msg.status === 'dispatched' || !msg.status) {
      delete attackPanelState.vassalOrderStatus[msg.vassalId];
    } else {
      attackPanelState.vassalOrderStatus[msg.vassalId] = {
        status: msg.status,
        targetCityId: String(msg.targetCityId || ''),
        targetCityName: msg.targetCityName || '',
        decideSeconds: 15,
      };
    }
    if (attackPanelState.open) renderAttackVassals();
  });

  net.on('game-start', (msg) => {
    if (msg && Array.isArray(msg.marches)) {
      const isOwnRow = (row) => row.isOwn === true
        || String(row.playerId) === String(me.id)
        || String(row.uid) === String(me.uid);
      marchView.marches = liveMarches(msg.marches).map((row) => ({ ...row, isOwn: isOwnRow(row) }));
      marchView.battles = Array.isArray(msg.battles) ? msg.battles : [];
      marchView.serverNow = numberOrZero(msg.serverNow) || Date.now();
      marchView.receivedAt = Date.now();
      marchView.offsetMs = marchView.serverNow - Date.now();
      updateCityAlertGlow(marchView.marches, marchView.battles);
    } else {
      marchView.marches = [];
      marchView.battles = [];
      marchView.serverNow = 0;
      marchView.receivedAt = 0;
      marchView.offsetMs = 0;
      updateCityAlertGlow([], []);
    }
    setAttackMode(false);
  });

  net.on('lobby', () => {
    if (!inGameView()) cancelAttackMode();
  });
}
