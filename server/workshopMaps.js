export const WORKSHOP_DRAFT_MAX = 20;

export function levelOneCount(map) {
  const cities = map && Array.isArray(map.cities) ? map.cities : [];
  return cities.filter((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1)) === 1).length;
}

export function workshopSaveError(map) {
  if (!map || typeof map !== 'object') return '地图数据无效';
  const width = Math.round(Number(map.width) || 0);
  const height = Math.round(Number(map.height) || 0);
  if (width < 1 || height < 1 || width > 400 || height > 400) return '地图尺寸不合法';
  const name = String(map.name || '').trim();
  if (!name) return '请填写地图名称';
  if (name.length > 24) return '地图名称最长 24 字';
  const missing = (Array.isArray(map.cities) ? map.cities : []).filter((city) => city.x == null || city.y == null);
  if (missing.length) return `${missing.map((city) => `「${city.name}」`).join('、')} 还没有设置核心点，不能保存`;
  return '';
}

export function workshopPublishError(map) {
  const saveError = workshopSaveError(map);
  if (saveError) return saveError;
  if (levelOneCount(map) < 1) return '至少要有 1 座 1 级城才能发布';
  return '';
}

export function nextPublishVersion(currentVersion) {
  return Math.max(0, Math.round(Number(currentVersion) || 0)) + 1;
}

export const WORKSHOP_DESC_MAX = 80;
export const WORKSHOP_VERSION_LABEL_MAX = 16;

export function normalizeWorkshopDescription(text) {
  return String(text || '').trim().slice(0, WORKSHOP_DESC_MAX);
}

export function normalizeWorkshopVersionLabel(text) {
  return String(text || '').trim().slice(0, WORKSHOP_VERSION_LABEL_MAX);
}

export function workshopPublishMetaError(meta) {
  const versionLabel = String((meta && meta.versionLabel) || '').trim();
  if (!versionLabel) return '请填写版本';
  if (versionLabel.length > WORKSHOP_VERSION_LABEL_MAX) return '版本最长 16 字';
  const description = String((meta && meta.description) || '').trim();
  if (description.length > WORKSHOP_DESC_MAX) return '描述最长 80 字';
  return '';
}

export function favoriteCountOf(favorites, draftId) {
  const key = String(draftId || '');
  if (!key) return 0;
  return (Array.isArray(favorites) ? favorites : []).filter((row) => String(row && row.sourceDraftId) === key).length;
}

export function warehouseList(drafts, versions) {
  const latest = new Map();
  for (const row of Array.isArray(versions) ? versions : []) {
    const key = String(row.draftId || '');
    const prev = latest.get(key);
    if (!prev || Number(row.version) > Number(prev.version)) latest.set(key, row);
  }
  return (Array.isArray(drafts) ? drafts : [])
    .filter((draft) => draft && draft.listed === true && Number(draft.latestVersion) > 0)
    .map((draft) => {
      const version = latest.get(String(draft.id));
      if (!version || Number(version.version) !== Number(draft.latestVersion)) return null;
      const map = version.map || {};
      return {
        draftId: draft.id,
        ownerUid: draft.ownerUid,
        name: map.name || draft.name,
        version: Number(version.version),
        versionLabel: String(version.versionLabel || ''),
        description: String(version.description || ''),
        width: Number(map.width) || 0,
        height: Number(map.height) || 0,
        levelOne: levelOneCount(map),
        map,
      };
    })
    .filter(Boolean);
}

export function favoriteCopy({ uid, draft, version, authorName, now }) {
  const map = structuredClone(version.map || {});
  return {
    id: `fav-${uid}-${draft.id}-v${version.version}`,
    ownerUid: Number(uid),
    sourceDraftId: String(draft.id),
    sourceVersion: Number(version.version),
    authorUid: Number(draft.ownerUid),
    authorName: String(authorName || ''),
    name: String(map.name || draft.name || ''),
    description: String(version.description || ''),
    versionLabel: String(version.versionLabel || ''),
    map,
    createdAt: Number(now) || Date.now(),
  };
}

export function resolvePlayerRoomMap({ uid, kind, id, officialMaps, drafts, favorites }) {
  const self = Number(uid);
  const key = String(id || '');
  if (kind === 'official') {
    const map = (officialMaps || []).find((item) => String(item.id) === key);
    return map ? { map } : { error: '官方地图不存在' };
  }
  if (kind === 'draft') {
    const draft = (drafts || []).find((item) => String(item.id) === key);
    if (!draft) return { error: '地图不存在' };
    if (Number(draft.ownerUid) !== self) return { error: '只能使用自己保存的地图' };
    return { map: draft.map || draft };
  }
  if (kind === 'favorite') {
    const fav = (favorites || []).find((item) => String(item.id) === key);
    if (!fav) return { error: '收藏不存在' };
    if (Number(fav.ownerUid) !== self) return { error: '只能使用自己收藏的地图' };
    return { map: fav.map };
  }
  return { error: '请选择游戏地图' };
}
