import { net } from '../net.js';
import { createMapEditor, fitCanvas, loadHiddenAssets } from '../mapEditorCore.js';
import { createRuleEditor } from '../ruleEditorCore.js';
import { fitRadius, hexMetrics, hexPath } from '../hex.js';
import { openPage, setHallPageTitle, showHallHome } from './generals.js';
import { showGameToast } from './modals.js';
import { tileCodeAt, tileIndexOfCode } from './state.js';

function el(id) {
  return document.getElementById(id);
}

let tab = 'warehouse';
let kind = 'map';
let editorApi = null;
let ruleEditor = null;
let currentDraft = null;
let currentWarehouse = null;
let currentFavorite = null;
let mineRows = [];
let browseRows = [];
let favoriteByKey = new Map();
const WORKSHOP_PAGE_SIZE = 8;
let listPage = 0;
let browseKind = 'warehouse';

function workshopPageSize() {
  return document.getElementById('mobileStage') ? 4 : WORKSHOP_PAGE_SIZE;
}

function isRule() {
  return kind === 'rule';
}

function paintKind() {
  el('workshopKindMapBtn')?.classList.toggle('active', kind === 'map');
  el('workshopKindRuleBtn')?.classList.toggle('active', kind === 'rule');
  const page = el('workshopPage');
  if (page && !page.hidden) setHallPageTitle(isRule() ? '创意工坊·规则' : '创意工坊·地图');
}

async function ensureRuleEditor() {
  if (ruleEditor) return ruleEditor;
  const root = el('workshopRuleEditor');
  ruleEditor = createRuleEditor({ root, allowHiddenFromPlayers: false });
  await ruleEditor.mount();
  return ruleEditor;
}

function ruleSummaryText(row) {
  const rule = (row && (row.rule || row)) || {};
  const fixed = rule.fixed && typeof rule.fixed === 'object' ? rule.fixed : {};
  const version = row.version || row.latestVersion || row.sourceVersion || 0;
  return [
    row.name || rule.name || '未命名规则',
    row.authorName ? `作者 ${row.authorName}` : '',
    version ? `第 ${version} 版` : '',
    fixed.startMoney != null ? `初始金钱 ${fixed.startMoney}` : '',
    fixed.startFood != null ? `初始粮草 ${fixed.startFood}` : '',
    fixed.daySeconds != null ? `产出周期 ${fixed.daySeconds} 秒` : '',
  ].filter(Boolean).join('\n');
}

function tokenQuery() {
  return `token=${encodeURIComponent(net.token || '')}`;
}

async function workshopFetch(path, options = {}) {
  const headers = { ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  const res = await fetch(path, { ...options, headers, cache: 'no-store' });
  const data = await res.json().catch(() => null);
  if (!res.ok || !data || data.ok === false) throw new Error((data && data.error) || '工坊请求失败');
  return data;
}

function setStatus(text) {
  if (!text) return;
  workshopToast(text, /失败|没有/.test(text) ? 'error' : '');
}

function drawWorkshopPreview(map) {
  const preview = el('workshopPreview');
  if (!preview) return;
  if (!map || !Number(map.width) || !Number(map.height) || !Array.isArray(map.grid) || !map.grid.length) {
    preview.hidden = true;
    return;
  }
  preview.hidden = false;
  const cssW = preview.clientWidth || 320;
  const cssH = preview.clientHeight || 180;
  const dpr = Math.min(2, Math.max(1, Number(window.devicePixelRatio) || 1));
  preview.width = Math.round(cssW * dpr);
  preview.height = Math.round(cssH * dpr);
  const ctx = preview.getContext('2d');
  if (!ctx) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, cssW, cssH);
  ctx.fillStyle = '#08110f';
  ctx.fillRect(0, 0, cssW, cssH);
  const radius = fitRadius(map.width, map.height, cssW - 6, cssH - 6, 2, Math.max(cssW, cssH));
  const hex = hexMetrics(map.width, map.height, radius);
  const ox = Math.round((cssW - hex.totalW) / 2);
  const oy = Math.round((cssH - hex.totalH) / 2);
  const cityAt = new Map();
  for (const city of Array.isArray(map.cities) ? map.cities : []) {
    cityAt.set(`${Number(city.x) || 0},${Number(city.y) || 0}`, city);
  }
  for (let y = 0; y < map.height; y += 1) {
    const row = String(map.grid[y] || '');
    for (let x = 0; x < map.width; x += 1) {
      const code = tileCodeAt(row, x);
      const city = cityAt.get(`${x},${y}`);
      const owned = tileIndexOfCode(code) >= 0;
      const cx = ox + hex.centerX(x, y);
      const cy = oy + hex.centerY(y);
      hexPath(ctx, cx, cy, radius, 1.03);
      ctx.fillStyle = city && /^#[0-9a-f]{6}$/i.test(String(city.color || ''))
        ? city.color
        : owned ? '#1d4f48' : '#132824';
      ctx.fill();
    }
  }
}

function paintNav() {
  el('workshopMineBtn')?.classList.toggle('active', tab === 'mine');
  el('workshopFavoritesBtn')?.classList.toggle('active', tab === 'favorites');
}

function showListChrome(editing) {
  const browse = el('workshopBrowse');
  const ruleEditing = editing && isRule();
  const mapEditing = editing && !isRule();
  if (browse) {
    browse.hidden = !!editing;
    browse.classList.toggle('is-mine', tab === 'mine');
  }
  if (el('workshopKindBar')) el('workshopKindBar').hidden = !!editing;
  el('workshopList').hidden = !!editing;
  el('workshopPreview').hidden = true;
  if (el('workshopRuleSummary')) el('workshopRuleSummary').hidden = true;
  el('workshopEditor').hidden = !mapEditing;
  if (el('workshopRuleEditor')) el('workshopRuleEditor').hidden = !ruleEditing;
  el('workshopSaveBtn').hidden = !editing || tab !== 'mine';
  el('workshopPublishBtn').hidden = !editing || tab !== 'mine';
  el('workshopUnpublishBtn').hidden = !editing || tab !== 'mine' || !(currentDraft && currentDraft.listed);
  el('workshopDeleteBtn').hidden = !editing || tab !== 'mine';
  el('workshopCloseEditorBtn').hidden = !editing;
  paintNav();
  paintKind();
}

function rowKey(row, kind) {
  if (kind === 'warehouse') return String(row.draftId || '');
  return String(row.id || '');
}

function currentKey(kind) {
  if (kind === 'warehouse') return currentWarehouse ? String(currentWarehouse.draftId || '') : '';
  if (kind === 'favorites') return currentFavorite ? String(currentFavorite.id || '') : '';
  return '';
}

function workshopToast(text, kind) {
  showGameToast(text, kind === 'error' ? 'danger' : '');
}

async function workshopApi(path, options = {}) {
  if (path === '/map-assets') {
    const data = await workshopFetch(`/api/workshop/assets?${tokenQuery()}`);
    return data.hidden || { terrain: [], decor: [] };
  }
  throw new Error('工坊不能改全局素材');
}

function ensureEditor() {
  if (editorApi) return editorApi;
  editorApi = createMapEditor({
    allowAssetAdmin: false,
    allowBackground: false,
    toast: workshopToast,
    toastUnlessEditExpired: (err) => workshopToast(err && err.message ? err.message : '请求失败', 'error'),
    api: workshopApi,
    mapEditDenied: () => false,
    getActiveView: () => 'maps',
  });
  loadHiddenAssets();
  return editorApi;
}

function escapeHtml(text) {
  return String(text || '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  }[ch]));
}

function nicknameOf(row) {
  return String((row && row.authorName) || '').trim();
}

function favoriteIndexKey(draftId, version) {
  return `${String(draftId || '')}:${Number(version) || 0}`;
}

async function loadFavoriteIndex() {
  const data = await workshopFetch(isRule()
    ? `/api/workshop/rules/favorites?${tokenQuery()}`
    : `/api/workshop/favorites?${tokenQuery()}`);
  const rows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
  favoriteByKey = new Map(rows.map((row) => [favoriteIndexKey(row.sourceDraftId, row.sourceVersion), row]));
}

function warehouseFavoriteOf(row) {
  return favoriteByKey.get(favoriteIndexKey(row && row.draftId, row && row.version)) || null;
}

function workshopHeartSrc(on) {
  const root = String(location.pathname || '').startsWith('/m/')
    ? '/m/assets/ui/workshop'
    : '/assets/ui/workshop';
  return `${root}/${on ? 'fav-heart-on.png' : 'fav-heart.png'}`;
}

function workshopCardField(label, value, wide) {
  return `<span class="workshop-card-field${wide ? ' is-wide' : ''}"><span class="workshop-card-k">${escapeHtml(label)}</span><span class="workshop-card-v">${escapeHtml(value)}</span></span>`;
}

function workshopCardHtml(row) {
  const map = row.map || row;
  const name = row.name || map.name || (isRule() ? '未命名规则' : '未命名地图');
  const version = row.version || row.latestVersion || row.sourceVersion || 0;
  const versionLabel = String(row.versionLabel || '').trim();
  const nickname = nicknameOf(row) || '未知';
  const fields = [];
  if (!isRule()) {
    fields.push(workshopCardField('地图大小', `${map.width || row.width || 0}×${map.height || row.height || 0}`));
  }
  fields.push(workshopCardField('作者', nickname));
  fields.push(workshopCardField('版本', versionLabel || (version ? `第 ${version} 版` : '未发布')));
  if (isRule()) {
    const rule = (row && (row.rule || row)) || {};
    const fixed = rule.fixed && typeof rule.fixed === 'object' ? rule.fixed : {};
    fields.push(workshopCardField('初始金钱', fixed.startMoney != null ? String(fixed.startMoney) : '无'));
    fields.push(workshopCardField('初始粮草', fixed.startFood != null ? String(fixed.startFood) : '无'));
    fields.push(workshopCardField('产出周期', fixed.daySeconds != null ? `${fixed.daySeconds} 秒` : '无'));
  } else {
    const cities = Array.isArray(map.cities) ? map.cities : [];
    const levelOne = row.levelOne != null
      ? Number(row.levelOne)
      : cities.filter((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1)) === 1).length;
    const detail = cities.length || row.levelOne != null ? `${levelOne} 座 1 级城` : '';
    fields.push(workshopCardField('详细', detail || '无'));
  }
  fields.push(workshopCardField('收藏率', String(Math.max(0, Math.round(Number(row.favoriteCount) || 0)))));
  const description = String(row.description || '').trim() || '作者太懒，没有添加描述';
  return `<div class="workshop-card-head"><strong class="workshop-card-title">${escapeHtml(name)}</strong></div><div class="workshop-card-grid">${fields.join('')}</div><p class="workshop-card-desc"><span class="workshop-card-k">描述</span><span class="workshop-card-v">${escapeHtml(description)}</span></p>`;
}

function fillEmptyWorkshopCells(list) {
  if (!list) return;
  list.querySelectorAll('.workshop-card.is-empty').forEach((node) => node.remove());
  const cards = [...list.querySelectorAll('.workshop-card:not(.is-empty)')];
  const note = list.querySelector('.hall-page-note');
  const used = cards.length + (note ? 2 : 0);
  for (let i = used; i < workshopPageSize(); i += 1) {
    const empty = document.createElement('div');
    empty.className = 'workshop-card is-empty';
    empty.setAttribute('aria-hidden', 'true');
    list.append(empty);
  }
}

function workshopPageCount(total) {
  return Math.max(1, Math.ceil(Math.max(0, total) / workshopPageSize()));
}

function paintWorkshopPager(total) {
  const pager = el('workshopPager');
  const pages = workshopPageCount(total);
  if (listPage >= pages) listPage = pages - 1;
  if (listPage < 0) listPage = 0;
  if (!pager) return;
  pager.hidden = false;
  const label = el('workshopPageLabel');
  if (label) label.textContent = `${listPage + 1} / ${pages}`;
  const prev = el('workshopPrevPageBtn');
  const next = el('workshopNextPageBtn');
  if (prev) prev.disabled = listPage <= 0;
  if (next) next.disabled = listPage >= pages - 1;
}

function renderList(rows, kind) {
  const list = el('workshopList');
  if (!list) return;
  browseKind = kind;
  const pages = workshopPageCount(rows.length);
  if (listPage >= pages) listPage = pages - 1;
  if (listPage < 0) listPage = 0;
  const pageRows = rows.slice(listPage * workshopPageSize(), listPage * workshopPageSize() + workshopPageSize());
  list.innerHTML = '';
  paintWorkshopPager(rows.length);
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'hall-page-note';
    empty.textContent = isRule()
      ? (kind === 'mine' ? '还没有保存的规则。' : kind === 'warehouse' ? '公共仓库还没有规则。' : '还没有收藏规则。')
      : (kind === 'mine' ? '还没有保存的地图。' : kind === 'warehouse' ? '公共仓库还没有地图。' : '还没有收藏地图。');
    list.append(empty);
    fillEmptyWorkshopCells(list);
    requestAnimationFrame(() => fillEmptyWorkshopCells(list));
    return;
  }
  for (const row of pageRows) {
    const card = document.createElement('div');
    card.className = isRule() ? 'workshop-card is-rule' : 'workshop-card is-map';
    card.tabIndex = 0;
    card.setAttribute('role', 'button');
    const main = document.createElement('div');
    main.className = 'workshop-card-main';
    main.innerHTML = workshopCardHtml(row);
    card.append(main);
    if (kind === 'warehouse' || kind === 'favorites') {
      const saved = kind === 'favorites' ? row : warehouseFavoriteOf(row);
      const on = !!saved;
      const fav = document.createElement('button');
      fav.type = 'button';
      fav.className = 'workshop-card-fav';
      if (on) fav.classList.add('is-on');
      fav.setAttribute('aria-label', on ? '取消收藏' : '收藏');
      fav.title = on ? '取消收藏' : '收藏';
      fav.dataset.heart = workshopHeartSrc(on);
      fav.addEventListener('click', (event) => {
        event.stopPropagation();
        if (on) unfavoriteRow(saved);
        else favoriteRow(row);
      });
      const head = main.querySelector('.workshop-card-head');
      if (head) head.append(fav);
      else card.append(fav);
    }
    if (rowKey(row, kind) && rowKey(row, kind) === currentKey(kind)) card.classList.add('active');
    card.addEventListener('click', () => openRow(row, kind));
    card.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      openRow(row, kind);
    });
    list.append(card);
  }
  fillEmptyWorkshopCells(list);
  requestAnimationFrame(() => fillEmptyWorkshopCells(list));
}

async function loadTab() {
  currentDraft = null;
  currentWarehouse = null;
  currentFavorite = null;
  browseRows = [];
  listPage = 0;
  showListChrome(false);
  try {
    if (tab === 'mine') {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/mine?${tokenQuery()}` : `/api/workshop/mine?${tokenQuery()}`);
      mineRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      browseRows = mineRows;
      renderList(mineRows, 'mine');
    } else if (tab === 'warehouse') {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/warehouse?${tokenQuery()}` : `/api/workshop/warehouse?${tokenQuery()}`);
      await loadFavoriteIndex();
      browseRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      renderList(browseRows, 'warehouse');
    } else {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/favorites?${tokenQuery()}` : `/api/workshop/favorites?${tokenQuery()}`);
      browseRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      favoriteByKey = new Map(browseRows.map((row) => [favoriteIndexKey(row.sourceDraftId, row.sourceVersion), row]));
      renderList(browseRows, 'favorites');
    }
    if ((tab === 'warehouse' || tab === 'favorites') && browseRows.length) {
      await openRow(browseRows[0], tab);
      renderList(browseRows, tab);
    }
  } catch (err) {
    setStatus(err.message || '加载失败');
  }
}

function openEditor(map, name) {
  const apiEditor = ensureEditor();
  apiEditor.load({
    ...map,
    name: name || map.name || '未命名地图',
    background: '',
    backgroundMode: '',
  });
  const nameInput = el('workshopMapName');
  if (nameInput) nameInput.value = name || map.name || '';
  showListChrome(true);
  requestAnimationFrame(() => fitCanvas());
}

async function openRuleEditor(draft) {
  currentDraft = draft;
  const editor = await ensureRuleEditor();
  await editor.load(draft);
  editor.setMode('edit');
  showListChrome(true);
}

async function openRow(row, listKind) {
  try {
    if (isRule()) {
      if (listKind === 'mine') {
        const data = await workshopFetch(`/api/workshop/rules/${encodeURIComponent(row.id)}?${tokenQuery()}`);
        await openRuleEditor(data.rule);
      } else if (listKind === 'warehouse') {
        const data = await workshopFetch(`/api/workshop/rules/warehouse/${encodeURIComponent(row.draftId)}?${tokenQuery()}`);
        currentWarehouse = data.rule;
        showListChrome(false);
        const summary = el('workshopRuleSummary');
        if (summary) {
          summary.hidden = false;
          summary.textContent = ruleSummaryText(currentWarehouse);
        }
        renderList(browseRows, listKind);
      } else {
        currentFavorite = row;
        showListChrome(false);
        const summary = el('workshopRuleSummary');
        if (summary) {
          summary.hidden = false;
          summary.textContent = ruleSummaryText(row);
        }
        renderList(browseRows, listKind);
      }
      return;
    }
    if (listKind === 'mine') {
      const data = await workshopFetch(`/api/workshop/maps/${encodeURIComponent(row.id)}?${tokenQuery()}`);
      currentDraft = data.map;
      openEditor(currentDraft.map || {}, currentDraft.name);
    } else if (listKind === 'warehouse') {
      const data = await workshopFetch(`/api/workshop/warehouse/${encodeURIComponent(row.draftId)}?${tokenQuery()}`);
      currentWarehouse = data.map;
      showListChrome(false);
      requestAnimationFrame(() => drawWorkshopPreview(currentWarehouse.map || currentWarehouse));
      renderList(browseRows, listKind);
    } else {
      currentFavorite = row;
      showListChrome(false);
      requestAnimationFrame(() => drawWorkshopPreview(row.map || row));
      renderList(browseRows, listKind);
    }
  } catch (err) {
    setStatus(err.message || '打开失败');
  }
}

function closeNewModal() {
  el('workshopNewModal')?.classList.add('hidden');
}

function openNewModal() {
  el('workshopNewModal')?.classList.remove('hidden');
}

async function createDraft() {
  const name = window.prompt('新地图名称', '未命名地图');
  if (name === null) return;
  try {
    const data = await workshopFetch('/api/workshop/maps', {
      method: 'POST',
      body: JSON.stringify({ token: net.token, name: String(name).trim().slice(0, 24) || '未命名地图', width: 24, height: 16 }),
    });
    kind = 'map';
    currentDraft = data.map;
    tab = 'mine';
    openEditor(currentDraft.map || {}, currentDraft.name);
  } catch (err) {
    setStatus(err.message || '没有创建成功');
  }
}

async function createRuleDraft() {
  const name = window.prompt('新规则名称', '未命名规则');
  if (name === null) return;
  try {
    const data = await workshopFetch('/api/workshop/rules', {
      method: 'POST',
      body: JSON.stringify({ token: net.token, name: String(name).trim().slice(0, 12) || '未命名规则' }),
    });
    kind = 'rule';
    tab = 'mine';
    await openRuleEditor(data.rule);
  } catch (err) {
    setStatus(err.message || '没有创建成功');
  }
}

async function saveDraft() {
  if (!currentDraft) return;
  try {
    if (isRule()) {
      const editor = await ensureRuleEditor();
      const payload = editor.read();
      const data = await workshopFetch(`/api/workshop/rules/${encodeURIComponent(currentDraft.id)}`, {
        method: 'PUT',
        body: JSON.stringify({
          token: net.token,
          name: payload.name,
          fixed: payload.config,
          cityLevels: payload.cityLevels,
          buildings: payload.buildings,
          match: payload.match,
        }),
      });
      currentDraft = data.rule;
      workshopToast('已保存');
      return;
    }
    const payload = ensureEditor().toJSON();
    const name = String(el('workshopMapName')?.value || payload.name || '').trim().slice(0, 24);
    const data = await workshopFetch(`/api/workshop/maps/${encodeURIComponent(currentDraft.id)}`, {
      method: 'PUT',
      body: JSON.stringify({ token: net.token, ...payload, name, background: '', backgroundMode: '' }),
    });
    currentDraft = data.map;
    workshopToast('已保存');
  } catch (err) {
    setStatus(err.message || '没有保存成功');
  }
}

function closePublishModal() {
  el('workshopPublishModal')?.classList.add('hidden');
}

function openPublishModal() {
  if (!currentDraft) return;
  const next = (Number(currentDraft.latestVersion) || 0) + 1;
  if (el('workshopPublishVersion')) el('workshopPublishVersion').value = String(next);
  if (el('workshopPublishDesc')) el('workshopPublishDesc').value = String(currentDraft.description || '');
  el('workshopPublishModal')?.classList.remove('hidden');
  el('workshopPublishVersion')?.focus();
}

async function publishDraft() {
  if (!currentDraft) return;
  const versionLabel = String(el('workshopPublishVersion')?.value || '').trim();
  const description = String(el('workshopPublishDesc')?.value || '').trim();
  if (!versionLabel) {
    setStatus('请填写版本');
    return;
  }
  try {
    await saveDraft();
    const data = await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(currentDraft.id)}/publish`
      : `/api/workshop/maps/${encodeURIComponent(currentDraft.id)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ token: net.token, versionLabel, description }),
    });
    currentDraft.latestVersion = data.version;
    currentDraft.versionLabel = data.versionLabel || versionLabel;
    currentDraft.description = data.description || description;
    currentDraft.listed = true;
    closePublishModal();
    showListChrome(true);
    setStatus(`已发布 ${currentDraft.versionLabel}`);
  } catch (err) {
    setStatus(err.message || '没有发布成功');
  }
}

async function unpublishDraft() {
  if (!currentDraft) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(currentDraft.id)}/unpublish`
      : `/api/workshop/maps/${encodeURIComponent(currentDraft.id)}/unpublish`, {
      method: 'POST',
      body: JSON.stringify({ token: net.token }),
    });
    currentDraft.listed = false;
    showListChrome(true);
    setStatus('已下架');
  } catch (err) {
    setStatus(err.message || '没有下架成功');
  }
}

async function deleteDraft() {
  if (!currentDraft) return;
  if (!window.confirm(isRule() ? `删除规则「${currentDraft.name}」？` : `删除地图「${currentDraft.name}」？`)) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(currentDraft.id)}`
      : `/api/workshop/maps/${encodeURIComponent(currentDraft.id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ token: net.token }),
    });
    currentDraft = null;
    tab = 'mine';
    await loadTab();
  } catch (err) {
    setStatus(err.message || '没有删除成功');
  }
}

async function favoriteRow(row) {
  if (!row || !row.draftId) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(row.draftId)}/favorite`
      : '/api/workshop/favorites', {
      method: 'POST',
      body: JSON.stringify({ token: net.token, draftId: row.draftId }),
    });
    setStatus('已收藏');
    await loadFavoriteIndex();
    const hit = browseRows.find((item) => String(item.draftId) === String(row.draftId));
    if (hit) hit.favoriteCount = Math.max(0, Math.round(Number(hit.favoriteCount) || 0)) + 1;
    if (tab === 'warehouse') renderList(browseRows, 'warehouse');
  } catch (err) {
    setStatus(err.message || '没有收藏成功');
  }
}

async function unfavoriteRow(row) {
  if (!row || !row.id) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/favorites/${encodeURIComponent(row.id)}`
      : `/api/workshop/favorites/${encodeURIComponent(row.id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ token: net.token }),
    });
    if (currentFavorite && String(currentFavorite.id) === String(row.id)) currentFavorite = null;
    await loadTab();
  } catch (err) {
    setStatus(err.message || '没有取消成功');
  }
}

function closeEditorToMine() {
  currentDraft = null;
  tab = 'mine';
  loadTab();
}

function showWarehouse() {
  currentDraft = null;
  tab = 'warehouse';
  loadTab();
}

export function initWorkshop() {
  el('workshopOpenBtn')?.addEventListener('click', () => {
    openPage('workshopPage');
    tab = 'warehouse';
    loadTab();
  });
  function editorOpen() {
    return (el('workshopEditor') && !el('workshopEditor').hidden)
      || (el('workshopRuleEditor') && !el('workshopRuleEditor').hidden);
  }
  el('workshopMineBtn')?.addEventListener('click', () => {
    if (tab === 'mine' && !editorOpen()) {
      showWarehouse();
      return;
    }
    currentDraft = null;
    tab = 'mine';
    loadTab();
  });
  el('workshopFavoritesBtn')?.addEventListener('click', () => {
    if (tab === 'favorites' && !editorOpen()) {
      showWarehouse();
      return;
    }
    currentDraft = null;
    tab = 'favorites';
    loadTab();
  });
  el('workshopNewBtn')?.addEventListener('click', () => openNewModal());
  el('workshopNewCancelBtn')?.addEventListener('click', () => closeNewModal());
  el('workshopNewMapBtn')?.addEventListener('click', () => {
    closeNewModal();
    kind = 'map';
    createDraft();
  });
  el('workshopNewRuleBtn')?.addEventListener('click', () => {
    closeNewModal();
    kind = 'rule';
    createRuleDraft();
  });
  el('workshopKindMapBtn')?.addEventListener('click', () => {
    kind = 'map';
    loadTab();
  });
  el('workshopKindRuleBtn')?.addEventListener('click', () => {
    kind = 'rule';
    loadTab();
  });
  el('workshopPrevPageBtn')?.addEventListener('click', () => {
    if (listPage <= 0) return;
    listPage -= 1;
    renderList(browseRows, browseKind);
  });
  el('workshopNextPageBtn')?.addEventListener('click', () => {
    if (listPage >= workshopPageCount(browseRows.length) - 1) return;
    listPage += 1;
    renderList(browseRows, browseKind);
  });
  el('workshopSaveBtn')?.addEventListener('click', () => saveDraft());
  el('workshopPublishBtn')?.addEventListener('click', () => openPublishModal());
  el('workshopPublishCancelBtn')?.addEventListener('click', () => closePublishModal());
  el('workshopPublishConfirmBtn')?.addEventListener('click', () => publishDraft());
  el('workshopUnpublishBtn')?.addEventListener('click', () => unpublishDraft());
  el('workshopDeleteBtn')?.addEventListener('click', () => deleteDraft());
  el('workshopCloseEditorBtn')?.addEventListener('click', () => closeEditorToMine());
  window.addEventListener('resize', () => {
    const page = el('workshopPage');
    if (!page || page.hidden) return;
    fillEmptyWorkshopCells(el('workshopList'));
    if (isRule()) return;
    if (currentWarehouse) drawWorkshopPreview(currentWarehouse.map || currentWarehouse);
    else if (currentFavorite) drawWorkshopPreview(currentFavorite.map || currentFavorite);
  });
  el('hallPageBack')?.addEventListener('click', (event) => {
    const page = el('workshopPage');
    if (!page || page.hidden) return;
    event.stopImmediatePropagation();
    if ((el('workshopEditor') && !el('workshopEditor').hidden) || (el('workshopRuleEditor') && !el('workshopRuleEditor').hidden)) {
      closeEditorToMine();
      return;
    }
    if (tab !== 'warehouse') {
      showWarehouse();
      return;
    }
    showHallHome();
  }, true);
}
