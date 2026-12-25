import { api, readJsonBody, sendJson } from '../runtime.js';
import {
  deleteWorkshopDraft,
  deleteWorkshopFavorite,
  insertWorkshopVersion,
  loadWorkshopDrafts,
  loadWorkshopFavorites,
  loadWorkshopVersions,
  saveWorkshopDraft,
  saveWorkshopFavorite,
} from '../db/index.js';
import {
  WORKSHOP_DRAFT_MAX,
  favoriteCopy,
  nextPublishVersion,
  warehouseList,
  workshopPublishError,
  workshopSaveError,
} from '../workshopMaps.js';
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

function readToken(req, url, body) {
  if (body && body.token) return String(body.token);
  return String(url.searchParams.get('token') || '');
}

function ownDraft(id, uid) {
  return loadWorkshopDrafts().find((row) => String(row.id) === String(id) && Number(row.ownerUid) === Number(uid)) || null;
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
  return warehouseList(loadWorkshopDrafts(), loadWorkshopVersions()).map((row) => ({
    ...row,
    authorName: authorNameOf(row.ownerUid),
  }));
}

/* BEGIN API */
Object.assign(api, {
  workshopDrafts() {
    return loadWorkshopDrafts();
  },
  workshopFavorites() {
    return loadWorkshopFavorites();
  },
  normalizeWorkshopMap,
});
/* END API */

export function handleHttp(req, res, url) {
  if (!url.pathname.startsWith('/api/workshop')) return false;

  if (req.method === 'GET' && url.pathname === '/api/workshop/mine') {
    const acc = accountOf(url.searchParams.get('token') || '');
    if (!acc) sendJson(res, 401, { ok: false, error: LOGIN_ERROR });
    else sendJson(res, 200, { ok: true, maps: loadWorkshopDrafts().filter((row) => Number(row.ownerUid) === Number(acc.uid)) });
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
        const version = nextPublishVersion(draft.latestVersion);
        insertWorkshopVersion({
          draftId: draft.id,
          version,
          map: structuredClone(draft.map),
          publishedAt: Date.now(),
        });
        draft.latestVersion = version;
        draft.listed = true;
        saveWorkshopDraft(draft);
        return sendJson(res, 200, { ok: true, version });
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
        version: { draftId: listed.draftId, version: listed.version, map: listed.map },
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
    else sendJson(res, 200, { ok: true, maps: loadWorkshopFavorites().filter((row) => Number(row.ownerUid) === Number(acc.uid)) });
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

  sendJson(res, 404, { ok: false, error: '没有这个工坊接口' });
  return true;
}
