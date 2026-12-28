import { api, readJsonBody, ruleSets, sendJson } from '../runtime.js';
import {
  deleteWorkshopDraft,
  deleteWorkshopFavorite,
  deleteWorkshopRuleDraft,
  deleteWorkshopRuleFavorite,
  getMatchSettings,
  insertWorkshopRuleVersion,
  insertWorkshopVersion,
  loadWorkshopDrafts,
  loadWorkshopFavorites,
  loadWorkshopRuleDrafts,
  loadWorkshopRuleFavorites,
  loadWorkshopRuleVersions,
  loadWorkshopVersions,
  saveWorkshopDraft,
  saveWorkshopFavorite,
  saveWorkshopRuleDraft,
  saveWorkshopRuleFavorite,
} from '../db/index.js';
import {
  WORKSHOP_DRAFT_MAX,
  favoriteCopy,
  favoriteCountOf,
  nextPublishVersion,
  normalizeWorkshopDescription,
  normalizeWorkshopVersionLabel,
  warehouseList,
  workshopPublishError,
  workshopPublishMetaError,
  workshopSaveError,
} from '../workshopMaps.js';
import {
  WORKSHOP_RULE_MAX,
  normalizeRuleName,
  ruleFavoriteCopy,
  ruleWarehouseList,
  workshopRuleNameError,
  workshopRulePublishError,
  workshopRuleSaveError,
} from '../workshopRules.js';
import { createdLevelNumbers, ensureLevelMarkers, normalizeDecorGrid } from '../../client/js/decor.js';
import { normalizeCellAttrGrid } from '../../client/js/cellAttrs.js';

const LOGIN_ERROR = '账号无效或不存在，请重新登录';

export const wsHandlers = {};
export const httpClaims = [
  { method: '*', pathname: '/api/workshop', prefix: true },
];

function accountOf(token) {
  return typeof api.findAccount === 'function' ? api.findAccount(token) : null;
}

function authorNameOf(uid) {
  if (typeof api.findUserByUid === 'function') {
    const hit = api.findUserByUid(uid);
    if (hit && hit.user && hit.user.name) return String(hit.user.name);
  }
  return '';
}

function withAuthorName(row) {
  const uid = row && (row.authorUid || row.ownerUid);
  return { ...row, authorName: authorNameOf(uid) || String((row && row.authorName) || '') };
}

function withFavoriteCount(row, favorites) {
  const draftId = row && (row.draftId || row.sourceDraftId || row.id);
  return { ...row, favoriteCount: favoriteCountOf(favorites, draftId) };
}

function readToken(req, url, body) {
  if (body && body.token) return String(body.token);
  return String(url.searchParams.get('token') || '');
}

function ownDraft(id, uid) {
  return loadWorkshopDrafts().find((row) => String(row.id) === String(id) && Number(row.ownerUid) === Number(uid)) || null;
}

function ownRuleDraft(id, uid) {
  return loadWorkshopRuleDrafts().find((row) => String(row.id) === String(id) && Number(row.ownerUid) === Number(uid)) || null;
}

function defaultRuleSet() {
  if (typeof api.playerRoomDefaultRuleSet === 'function') return api.playerRoomDefaultRuleSet();
  const id = String((getMatchSettings() && getMatchSettings().playerRoomRuleId) || '');
  if (!id) return null;
  return ruleSets.find((item) => item && String(item.id) === id) || null;
}

function ownerRuleDrafts(uid) {
  return loadWorkshopRuleDrafts().filter((row) => Number(row.ownerUid) === Number(uid));
}

function normalizeWorkshopRule(body, fallback, name) {
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  let fixed = body && body.fixed !== undefined ? body.fixed : (body && body.config !== undefined ? body.config : base.fixed);
  if (typeof api.normalizeConfig === 'function' && fixed) {
    fixed = api.normalizeConfig(fixed, base.fixed || fixed);
  }
  const cityLevels = Array.isArray(body && body.cityLevels) ? body.cityLevels : (Array.isArray(base.cityLevels) ? base.cityLevels : []);
  let buildings = body && body.buildings !== undefined ? body.buildings : (base.buildings || []);
  if (typeof api.normalizeRuleBuildings === 'function') buildings = api.normalizeRuleBuildings(buildings);
  const match = body && body.match !== undefined ? body.match : (base.match || null);
  return {
    name,
    fixed: fixed || null,
    cityLevels,
    buildings,
    match,
  };
}

function ruleWarehouseRows() {
  const favorites = loadWorkshopRuleFavorites();
  return ruleWarehouseList(loadWorkshopRuleDrafts(), loadWorkshopRuleVersions()).map((row) => withFavoriteCount({
    ...row,
    authorName: authorNameOf(row.ownerUid),
  }, favorites));
}

function clampSide(value, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(400, Math.max(1, n));
}

function normalizeWorkshopMap(body, fallback) {
  const base = fallback && typeof fallback === 'object' ? fallback : {};
  const width = clampSide(body && body.width, clampSide(base.width, 24));
  const height = clampSide(body && body.height, clampSide(base.height, 16));
  const grid = typeof api.normalizeGrid === 'function'
    ? api.normalizeGrid(body && body.grid !== undefined ? body.grid : base.grid, width, height)
    : (Array.isArray(body && body.grid) ? body.grid : (base.grid || []));
  const rawCities = body && body.cities !== undefined ? body.cities : base.cities;
  const normalized = typeof api.normalizeCities === 'function'
    ? api.normalizeCities(rawCities, width, height, grid)
    : { grid, cities: Array.isArray(rawCities) ? rawCities : [] };
  const name = typeof api.sanitizeMapName === 'function'
    ? api.sanitizeMapName(body && body.name, base.name || '未命名地图')
    : String((body && body.name) || base.name || '未命名地图').trim().slice(0, 24);
  const levelMarkers = ensureLevelMarkers(
    body && body.levelMarkers !== undefined ? body.levelMarkers : base.levelMarkers,
    normalized.cities,
  );
  return {
    id: String(base.id || (body && body.id) || ''),
    name,
    width,
    height,
    grid: normalized.grid,
    cities: normalized.cities,
    terrain: typeof api.normalizeTerrainGrid === 'function'
      ? api.normalizeTerrainGrid(body && body.terrain !== undefined ? body.terrain : base.terrain, width, height)
      : (body && body.terrain) || base.terrain || [],
    wildTerrain: typeof api.normalizeWildTerrain === 'function'
      ? api.normalizeWildTerrain(body && body.wildTerrain !== undefined ? body.wildTerrain : base.wildTerrain)
      : String((body && body.wildTerrain) || base.wildTerrain || ''),
    background: '',
    backgroundMode: '',
    decor: normalizeDecorGrid(body && body.decor !== undefined ? body.decor : base.decor, width, height),
    cellAttrs: normalizeCellAttrGrid(body && body.cellAttrs !== undefined ? body.cellAttrs : base.cellAttrs, width, height),
    levelMarkers,
    levels: createdLevelNumbers(levelMarkers).map((level) => ({ level })),
    updatedAt: Date.now(),
  };
}

function warehouseRows() {
  const favorites = loadWorkshopFavorites();
  return warehouseList(loadWorkshopDrafts(), loadWorkshopVersions()).map((row) => withFavoriteCount({
    ...row,
    authorName: authorNameOf(row.ownerUid),
  }, favorites));
}

/* BEGIN API */
Object.assign(api, {
  workshopDrafts() {
    return loadWorkshopDrafts();
  },
  workshopFavorites() {
    return loadWorkshopFavorites();
  },
  workshopRuleDrafts() {
    return loadWorkshopRuleDrafts();
  },
  workshopRuleFavorites() {
    return loadWorkshopRuleFavorites();
  },
  normalizeWorkshopMap,
});
/* END API */

export function handleHttp(req, res, url) {
  if (!url.pathname.startsWith('/api/workshop')) return false;

  if (req.method === 'GET' && url.pathname === '/api/workshop/mine') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: loadWorkshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid)).map(withAuthorName).map((row) => withFavoriteCount(row, loadWorkshopFavorites())) });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/warehouse') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: warehouseRows() });
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/workshop/maps') {
    readJsonBody(req, 64 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const mine = loadWorkshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid));
      if (mine.length >= WORKSHOP_DRAFT_MAX) return sendJson(res, 400, { ok: false, error: '最多保存 20 张地图' });
      const id = `draft-${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
      const made = typeof api.makeMap === 'function'
        ? api.makeMap(id, body && body.name, body && body.width, body && body.height)
        : { id, name: String((body && body.name) || '未命名地图'), width: 24, height: 16, grid: [], cities: [] };
      made.background = '';
      made.backgroundMode = '';
      const map = normalizeWorkshopMap(made, made);
      map.background = '';
      map.backgroundMode = '';
      const draft = {
        id: map.id,
        ownerUid: acc.uid,
        name: map.name,
        map,
        listed: false,
        latestVersion: 0,
        updatedAt: Date.now(),
      };
      saveWorkshopDraft(draft);
      sendJson(res, 200, { ok: true, map: draft });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有创建成功' }));
    return true;
  }

  const mapMatch = url.pathname.match(/^\/api\/workshop\/maps\/([^/]+)(?:\/(publish|unpublish))?$/);
  if (mapMatch) {
    const draftId = decodeURIComponent(mapMatch[1]);
    const action = mapMatch[2] || '';
    if (req.method === 'GET' && !action) {
      const acc = accountOf(url.searchParams.get('token') || '');
      if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      else {
        const draft = ownDraft(draftId, acc.uid);
        if (!draft) sendJson(res, 404, { ok: false, error: '地图不存在' });
        else sendJson(res, 200, { ok: true, map: draft });
      }
      return true;
    }
    readJsonBody(req, 8 * 1024 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const draft = ownDraft(draftId, acc.uid);
      if (!draft) return sendJson(res, 404, { ok: false, error: '只能修改自己的地图' });
      if (req.method === 'PUT' && !action) {
        const next = normalizeWorkshopMap(body || {}, { ...draft.map, id: draft.id });
        next.background = '';
        next.backgroundMode = '';
        const error = workshopSaveError(next);
        if (error) return sendJson(res, 400, { ok: false, error });
        draft.map = next;
        draft.name = next.name;
        draft.updatedAt = Date.now();
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true, map: draft });
      }
      if (req.method === 'POST' && action === 'publish') {
        const error = workshopPublishError(draft.map);
        if (error) return sendJson(res, 400, { ok: false, error });
        const metaError = workshopPublishMetaError(body || {});
        if (metaError) return sendJson(res, 400, { ok: false, error: metaError });
        const version = nextPublishVersion(draft.latestVersion);
        const description = normalizeWorkshopDescription(body && body.description);
        const versionLabel = normalizeWorkshopVersionLabel(body && body.versionLabel);
        insertWorkshopVersion({
          draftId: draft.id,
          version,
          versionLabel,
          description,
          map: structuredClone(draft.map),
          publishedAt: Date.now(),
        });
        draft.latestVersion = version;
        draft.versionLabel = versionLabel;
        draft.description = description;
        draft.listed = true;
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true, version, versionLabel, description });
      }
      if (req.method === 'POST' && action === 'unpublish') {
        draft.listed = false;
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && !action) {
        deleteWorkshopDraft(draft.id);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有保存成功' }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/workshop/favorites') {
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const listed = warehouseRows().find((row) => String(row.draftId) === String(body && body.draftId));
      if (!listed) return sendJson(res, 404, { ok: false, error: '这张地图不在公共仓库里' });
      const exists = loadWorkshopFavorites().find((row) => (
        Number(row.ownerUid) === Number(acc.uid)
        && String(row.sourceDraftId) === String(listed.draftId)
        && Number(row.sourceVersion) === Number(listed.version)
      ));
      if (exists) return sendJson(res, 200, { ok: true, favorite: exists });
      const draft = loadWorkshopDrafts().find((row) => String(row.id) === String(listed.draftId));
      const favorite = favoriteCopy({
        uid: acc.uid,
        draft,
        version: { draftId: listed.draftId, version: listed.version, versionLabel: listed.versionLabel, description: listed.description, map: listed.map },
        authorName: listed.authorName || authorNameOf(draft && draft.ownerUid),
        now: Date.now(),
      });
      saveWorkshopFavorite(favorite);
      sendJson(res, 200, { ok: true, favorite });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有收藏成功' }));
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/favorites') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: loadWorkshopFavorites().filter((row) => Number(row.ownerUid) === Number(acc.uid)).map(withAuthorName).map((row) => withFavoriteCount(row, loadWorkshopFavorites())) });
    return true;
  }

  const favMatch = url.pathname.match(/^\/api\/workshop\/favorites\/([^/]+)$/);
  if (favMatch) {
    const favId = decodeURIComponent(favMatch[1]);
    if (req.method === 'GET') {
      const acc = accountOf(url.searchParams.get('token') || '');
      const fav = loadWorkshopFavorites().find((row) => String(row.id) === favId);
      if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      else if (!fav || Number(fav.ownerUid) !== Number(acc.uid)) sendJson(res, 404, { ok: false, error: '收藏不存在' });
      else sendJson(res, 200, { ok: true, favorite: fav });
      return true;
    }
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      const fav = loadWorkshopFavorites().find((row) => String(row.id) === favId);
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      if (!fav || Number(fav.ownerUid) !== Number(acc.uid)) return sendJson(res, 404, { ok: false, error: '收藏不存在' });
      if (req.method !== 'DELETE') return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
      deleteWorkshopFavorite(fav.id);
      sendJson(res, 200, { ok: true });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有取消成功' }));
    return true;
  }

  const warehouseOne = url.pathname.match(/^\/api\/workshop\/warehouse\/([^/]+)$/);
  if (req.method === 'GET' && warehouseOne) {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else {
      const listed = warehouseRows().find((row) => String(row.draftId) === decodeURIComponent(warehouseOne[1]));
      if (!listed) sendJson(res, 404, { ok: false, error: '这张地图不在公共仓库里' });
      else sendJson(res, 200, { ok: true, map: listed });
    }
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/assets') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, hidden: typeof api.hiddenMapAssets === 'function' ? api.hiddenMapAssets() : { terrain: [], decor: [] } });
    return true;
  }

  if (url.pathname.startsWith('/api/workshop/rules')) {
    return handleRuleHttp(req, res, url);
  }

  sendJson(res, 404, { ok: false, error: '没有这个工坊接口' });
  return true;
}

function handleRuleHttp(req, res, url) {
  if (req.method === 'GET' && url.pathname === '/api/workshop/rules/mine') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, rules: ownerRuleDrafts(acc.uid).map(withAuthorName).map((row) => withFavoriteCount(row, loadWorkshopRuleFavorites())) });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/rules/warehouse') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, rules: ruleWarehouseRows() });
    return true;
  }

  if (req.method === 'GET' && url.pathname === '/api/workshop/rules/favorites') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, rules: loadWorkshopRuleFavorites().filter((row) => Number(row.ownerUid) === Number(acc.uid)).map(withAuthorName).map((row) => withFavoriteCount(row, loadWorkshopRuleFavorites())) });
    return true;
  }

  const warehouseOne = url.pathname.match(/^\/api\/workshop\/rules\/warehouse\/([^/]+)$/);
  if (req.method === 'GET' && warehouseOne) {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else {
      const listed = ruleWarehouseRows().find((row) => String(row.draftId) === decodeURIComponent(warehouseOne[1]));
      if (!listed) sendJson(res, 404, { ok: false, error: '这套规则不在公共仓库里' });
      else sendJson(res, 200, { ok: true, rule: listed });
    }
    return true;
  }

  const favMatch = url.pathname.match(/^\/api\/workshop\/rules\/favorites\/([^/]+)$/);
  if (favMatch) {
    const favId = decodeURIComponent(favMatch[1]);
    readJsonBody(req, 16 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      const fav = loadWorkshopRuleFavorites().find((row) => String(row.id) === favId);
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      if (!fav || Number(fav.ownerUid) !== Number(acc.uid)) return sendJson(res, 404, { ok: false, error: '收藏不存在' });
      if (req.method !== 'DELETE') return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
      deleteWorkshopRuleFavorite(fav.id);
      sendJson(res, 200, { ok: true });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有取消成功' }));
    return true;
  }

  if (req.method === 'POST' && url.pathname === '/api/workshop/rules') {
    readJsonBody(req, 128 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      const template = defaultRuleSet();
      if (!template) return sendJson(res, 400, { ok: false, error: '请先到管理后台指定自创房间规则' });
      const mine = ownerRuleDrafts(acc.uid);
      if (mine.length >= WORKSHOP_RULE_MAX) return sendJson(res, 400, { ok: false, error: '最多保存 20 套规则' });
      const name = normalizeRuleName(body && body.name) || '未命名规则';
      const nameError = workshopRuleNameError(name, mine, '');
      if (nameError) return sendJson(res, 400, { ok: false, error: nameError });
      const id = `rdraft-${Date.now().toString(36)}${Math.floor(Math.random() * 1000)}`;
      const rule = normalizeWorkshopRule({
        fixed: template.fixed,
        cityLevels: template.cityLevels,
        buildings: template.buildings,
        match: template.match,
      }, template, name);
      const draft = {
        id,
        ownerUid: acc.uid,
        name,
        rule,
        listed: false,
        latestVersion: 0,
        updatedAt: Date.now(),
      };
      saveWorkshopRuleDraft(draft);
      sendJson(res, 200, { ok: true, rule: draft });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有创建成功' }));
    return true;
  }

  const ruleMatch = url.pathname.match(/^\/api\/workshop\/rules\/([^/]+)(?:\/(publish|unpublish|favorite))?$/);
  if (ruleMatch) {
    const draftId = decodeURIComponent(ruleMatch[1]);
    const action = ruleMatch[2] || '';
    if (req.method === 'GET' && !action) {
      const acc = accountOf(url.searchParams.get('token') || '');
      if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      else {
        const draft = ownRuleDraft(draftId, acc.uid);
        if (!draft) sendJson(res, 404, { ok: false, error: '规则不存在' });
        else sendJson(res, 200, { ok: true, rule: draft });
      }
      return true;
    }
    readJsonBody(req, 128 * 1024).then((body) => {
      const acc = accountOf(readToken(req, url, body));
      if (!acc) return sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
      if (req.method === 'POST' && action === 'favorite') {
        const listed = ruleWarehouseRows().find((row) => String(row.draftId) === String(draftId));
        if (!listed) return sendJson(res, 404, { ok: false, error: '这套规则不在公共仓库里' });
        const exists = loadWorkshopRuleFavorites().find((row) => (
          Number(row.ownerUid) === Number(acc.uid)
          && String(row.sourceDraftId) === String(listed.draftId)
          && Number(row.sourceVersion) === Number(listed.version)
        ));
        if (exists) return sendJson(res, 200, { ok: true, favorite: exists });
        const draft = loadWorkshopRuleDrafts().find((row) => String(row.id) === String(listed.draftId));
        const favorite = ruleFavoriteCopy({
          uid: acc.uid,
          draft: draft || { id: listed.draftId, ownerUid: listed.ownerUid, name: listed.name },
          version: { draftId: listed.draftId, version: listed.version, versionLabel: listed.versionLabel, description: listed.description, rule: listed.rule },
          authorName: listed.authorName || authorNameOf(listed.ownerUid),
          now: Date.now(),
        });
        saveWorkshopRuleFavorite(favorite);
        return sendJson(res, 200, { ok: true, favorite });
      }
      const draft = ownRuleDraft(draftId, acc.uid);
      if (!draft) return sendJson(res, 404, { ok: false, error: '只能修改自己的规则' });
      if (req.method === 'PUT' && !action) {
        const name = normalizeRuleName(body && body.name);
        const nameError = workshopRuleNameError(name, ownerRuleDrafts(acc.uid), draft.id);
        if (nameError) return sendJson(res, 400, { ok: false, error: nameError });
        const next = normalizeWorkshopRule(body || {}, draft.rule, name);
        const error = workshopRuleSaveError(next);
        if (error) return sendJson(res, 400, { ok: false, error });
        draft.rule = next;
        draft.name = next.name;
        draft.updatedAt = Date.now();
        saveWorkshopRuleDraft(draft);
        return sendJson(res, 200, { ok: true, rule: draft });
      }
      if (req.method === 'POST' && action === 'publish') {
        const error = workshopRulePublishError(draft.rule);
        if (error) return sendJson(res, 400, { ok: false, error });
        const metaError = workshopPublishMetaError(body || {});
        if (metaError) return sendJson(res, 400, { ok: false, error: metaError });
        const version = nextPublishVersion(draft.latestVersion);
        const description = normalizeWorkshopDescription(body && body.description);
        const versionLabel = normalizeWorkshopVersionLabel(body && body.versionLabel);
        insertWorkshopRuleVersion({
          draftId: draft.id,
          version,
          versionLabel,
          description,
          rule: structuredClone(draft.rule),
          publishedAt: Date.now(),
        });
        draft.latestVersion = version;
        draft.versionLabel = versionLabel;
        draft.description = description;
        draft.listed = true;
        saveWorkshopRuleDraft(draft);
        return sendJson(res, 200, { ok: true, version, versionLabel, description });
      }
      if (req.method === 'POST' && action === 'unpublish') {
        draft.listed = false;
        saveWorkshopRuleDraft(draft);
        return sendJson(res, 200, { ok: true });
      }
      if (req.method === 'DELETE' && !action) {
        deleteWorkshopRuleDraft(draft.id);
        return sendJson(res, 200, { ok: true });
      }
      return sendJson(res, 405, { ok: false, error: '不支持这个操作' });
    }).catch(() => sendJson(res, 400, { ok: false, error: '没有保存成功' }));
    return true;
  }

  sendJson(res, 404, { ok: false, error: '没有这个工坊接口' });
  return true;
}
