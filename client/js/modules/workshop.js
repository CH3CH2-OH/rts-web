import { net } from '../net.js';
import { createMapEditor, fitCanvas, loadHiddenAssets } from '../mapEditorCore.js';
import { createRuleEditor } from '../ruleEditorCore.js';
import { fitRadius, hexMetrics, hexPath } from '../hex.js';
import { openPage } from './generals.js';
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

function isRule() {
  return kind === 'rule';
}

function paintKind() {
  el('workshopKindMapBtn')?.classList.toggle('active', kind === 'map');
  el('workshopKindRuleBtn')?.classList.toggle('active', kind === 'rule');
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
  const node = el('workshopStatus');
  if (node) node.textContent = text || '';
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
  const radius = fitRadius(map.width, map.height, cssW - 6, cssH - 6, 2, 18);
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
      if (!city && !owned) continue;
      const cx = ox + hex.centerX(x, y);
      const cy = oy + hex.centerY(y);
      hexPath(ctx, cx, cy, radius, 1.03);
      ctx.fillStyle = city && /^#[0-9a-f]{6}$/i.test(String(city.color || '')) ? city.color : '#1d4f48';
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
  if (el('workshopKindRow')) el('workshopKindRow').hidden = !!editing;
  el('workshopList').hidden = !!editing;
  el('workshopPreview').hidden = true;
  if (el('workshopRuleSummary')) el('workshopRuleSummary').hidden = true;
  el('workshopEditor').hidden = !mapEditing;
  if (el('workshopRuleEditor')) el('workshopRuleEditor').hidden = !ruleEditing;
  el('workshopSaveBtn').hidden = !editing || tab !== 'mine';
  el('workshopPublishBtn').hidden = !editing || tab !== 'mine';
  el('workshopUnpublishBtn').hidden = !editing || tab !== 'mine' || !(currentDraft && currentDraft.listed);
  el('workshopDeleteBtn').hidden = !editing || tab !== 'mine';
  el('workshopFavoriteBtn').hidden = editing || tab !== 'warehouse' || !currentWarehouse;
  el('workshopUnfavoriteBtn').hidden = editing || tab !== 'favorites' || !currentFavorite;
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

function renderList(rows, kind) {
  const list = el('workshopList');
  if (!list) return;
  list.innerHTML = '';
  if (!rows.length) {
    const empty = document.createElement('p');
    empty.className = 'hall-page-note';
    empty.textContent = isRule()
      ? (kind === 'mine' ? '还没有保存的规则。' : kind === 'warehouse' ? '公共仓库还没有规则。' : '还没有收藏规则。')
      : (kind === 'mine' ? '还没有保存的地图。' : kind === 'warehouse' ? '公共仓库还没有地图。' : '还没有收藏地图。');
    list.append(empty);
    return;
  }
  for (const row of rows) {
    const card = document.createElement('button');
    card.type = 'button';
    card.className = 'workshop-card';
    const map = row.map || row;
    const name = row.name || map.name || (isRule() ? '未命名规则' : '未命名地图');
    const version = row.version || row.latestVersion || row.sourceVersion || 0;
    const levelOne = row.levelOne != null ? row.levelOne : '';
    card.innerHTML = isRule()
      ? `<strong>${name}</strong><span>${version ? `第 ${version} 版` : '未发布'}${row.authorName ? ` · ${row.authorName}` : ''}</span>`
      : `<strong>${name}</strong><span>${map.width || row.width || 0}×${map.height || row.height || 0}${version ? ` · 第 ${version} 版` : ''}${row.authorName ? ` · ${row.authorName}` : ''}${levelOne !== '' ? ` · ${levelOne} 座 1 级城` : ''}</span>`;
    if (rowKey(row, kind) && rowKey(row, kind) === currentKey(kind)) card.classList.add('active');
    card.addEventListener('click', () => openRow(row, kind));
    list.append(card);
  }
}

async function loadTab() {
  currentDraft = null;
  currentWarehouse = null;
  currentFavorite = null;
  browseRows = [];
  showListChrome(false);
  try {
    if (tab === 'mine') {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/mine?${tokenQuery()}` : `/api/workshop/mine?${tokenQuery()}`);
      mineRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      browseRows = mineRows;
      renderList(mineRows, 'mine');
    } else if (tab === 'warehouse') {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/warehouse?${tokenQuery()}` : `/api/workshop/warehouse?${tokenQuery()}`);
      browseRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      renderList(browseRows, 'warehouse');
    } else {
      const data = await workshopFetch(isRule() ? `/api/workshop/rules/favorites?${tokenQuery()}` : `/api/workshop/favorites?${tokenQuery()}`);
      browseRows = Array.isArray(isRule() ? data.rules : data.maps) ? (isRule() ? data.rules : data.maps) : [];
      renderList(browseRows, 'favorites');
    }
    setStatus('');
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
  setStatus('');
  showListChrome(true);
  requestAnimationFrame(() => fitCanvas());
}

async function openRuleEditor(draft) {
  currentDraft = draft;
  const editor = await ensureRuleEditor();
  await editor.load(draft);
  editor.setMode('edit');
  showListChrome(true);
  setStatus('');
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
        el('workshopFavoriteBtn').hidden = false;
        const summary = el('workshopRuleSummary');
        if (summary) {
          summary.hidden = false;
          summary.textContent = ruleSummaryText(currentWarehouse);
        }
        setStatus(`${currentWarehouse.name} · 第 ${currentWarehouse.version} 版 · ${currentWarehouse.authorName || ''}`);
        renderList(browseRows, listKind);
      } else {
        currentFavorite = row;
        showListChrome(false);
        el('workshopUnfavoriteBtn').hidden = false;
        const summary = el('workshopRuleSummary');
        if (summary) {
          summary.hidden = false;
          summary.textContent = ruleSummaryText(row);
        }
        setStatus(`${row.name} · 第 ${row.sourceVersion} 版`);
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
      el('workshopFavoriteBtn').hidden = false;
      drawWorkshopPreview(currentWarehouse.map || currentWarehouse);
      setStatus(`${currentWarehouse.name} · 第 ${currentWarehouse.version} 版 · ${currentWarehouse.authorName || ''}`);
      renderList(browseRows, listKind);
    } else {
      currentFavorite = row;
      showListChrome(false);
      el('workshopUnfavoriteBtn').hidden = false;
      drawWorkshopPreview(row.map || row);
      setStatus(`${row.name} · 第 ${row.sourceVersion} 版`);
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
      setStatus('已保存');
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
    setStatus('已保存');
    workshopToast('已保存');
  } catch (err) {
    setStatus(err.message || '没有保存成功');
  }
}

async function publishDraft() {
  if (!currentDraft) return;
  try {
    await saveDraft();
    const data = await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(currentDraft.id)}/publish`
      : `/api/workshop/maps/${encodeURIComponent(currentDraft.id)}/publish`, {
      method: 'POST',
      body: JSON.stringify({ token: net.token }),
    });
    currentDraft.latestVersion = data.version;
    currentDraft.listed = true;
    showListChrome(true);
    setStatus(`已发布第 ${data.version} 版`);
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

async function favoriteCurrent() {
  if (!currentWarehouse) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/${encodeURIComponent(currentWarehouse.draftId)}/favorite`
      : '/api/workshop/favorites', {
      method: 'POST',
      body: JSON.stringify({ token: net.token, draftId: currentWarehouse.draftId }),
    });
    setStatus('已收藏');
  } catch (err) {
    setStatus(err.message || '没有收藏成功');
  }
}

async function unfavoriteCurrent() {
  if (!currentFavorite) return;
  try {
    await workshopFetch(isRule()
      ? `/api/workshop/rules/favorites/${encodeURIComponent(currentFavorite.id)}`
      : `/api/workshop/favorites/${encodeURIComponent(currentFavorite.id)}`, {
      method: 'DELETE',
      body: JSON.stringify({ token: net.token }),
    });
    currentFavorite = null;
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
    if (location.pathname.startsWith('/m/')) {
      showGameToast('请到电脑打开创意工坊');
      return;
    }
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
  el('workshopSaveBtn')?.addEventListener('click', () => saveDraft());
  el('workshopPublishBtn')?.addEventListener('click', () => publishDraft());
  el('workshopUnpublishBtn')?.addEventListener('click', () => unpublishDraft());
  el('workshopDeleteBtn')?.addEventListener('click', () => deleteDraft());
  el('workshopFavoriteBtn')?.addEventListener('click', () => favoriteCurrent());
  el('workshopUnfavoriteBtn')?.addEventListener('click', () => unfavoriteCurrent());
  el('workshopCloseEditorBtn')?.addEventListener('click', () => closeEditorToMine());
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
    openPage('settingsPage');
  }, true);
}
