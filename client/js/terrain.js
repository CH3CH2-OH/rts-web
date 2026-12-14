/**
 * 地形语义与素材注册表。
 *
 * 新模型不再给每种地形准备一张六边形贴图，而是拆成两层：
 *   - 地面层：草/平原/沙/苔原/雪/海岸/海洋等可重复平铺的材质；
 *   - 自然特征层：森林、沼泽、丘陵、雪山等，决定这一格的语义。
 *
 * TERRAIN_LIST 里的旧地形码继续作为语义标准，ground / feature 决定实际画什么。
 * 具体绘制在 mapGround.js，管理后台和游戏前端共用。
 */
export const TERRAIN_EMPTY = '.';

export const GROUND_LIST = Object.freeze([
  { id: 'grass', name: '草地', file: 'grass.png' },
  { id: 'plains', name: '旱地', file: 'plains.png' },
  { id: 'desert', name: '沙漠', file: 'desert.png' },
  { id: 'tundra', name: '苔原', file: 'tundra.png' },
  { id: 'snow', name: '雪地', file: 'snow.png' },
  { id: 'coast', name: '海岸', file: 'coast.png' },
  { id: 'ocean', name: '海洋', file: 'ocean.png' },
  { id: 'ocean-shallow', name: '浅海', file: 'ocean-shallow.png' },
  { id: 'ocean-deep', name: '深海', file: 'ocean-deep.png' },
  { id: 'void', name: '虚空', file: 'void.png' },
]);

export const FEATURE_LIST = Object.freeze([
  { id: 'forest', name: '阔叶林', file: 'forest.png' },
  { id: 'jungle', name: '雨林', file: 'jungle.png' },
  { id: 'scrub', name: '灌木', file: 'scrub.png' },
  { id: 'marsh', name: '沼泽', file: 'marsh.png' },
  { id: 'floodplains', name: '泛滥平原', file: 'floodplains.png' },
  { id: 'oasis', name: '绿洲', file: 'oasis.png' },
  { id: 'icecaps', name: '冰川', file: 'icecaps.png' },
  { id: 'volcano', name: '火山', file: 'volcano.png' },
  { id: 'reef', name: '礁石', file: 'reef.png' },
]);

/**
 * 语义类型。a–o 为旧版沿用，p 裸岩山、q 高原为新增。
 * scrub / woodland 没有独立的 Civ6 特征图，复用森林贴图，用更小的尺寸表现灌木/疏林。
 */
export const TERRAIN_LIST = Object.freeze([
  { code: 'a', id: 'base', name: '基地', ground: 'plains', feature: null },
  { code: 'b', id: 'dirt', name: '泥土', ground: 'plains', feature: null },
  { code: 'c', id: 'dunes', name: '沙丘', ground: 'desert', feature: null },
  { code: 'd', id: 'highlands', name: '高地', ground: 'tundra', feature: 'hills' },
  { code: 'e', id: 'forest', name: '阔叶林', ground: 'grass', feature: 'forest' },
  { code: 'f', id: 'marsh', name: '沼泽', ground: 'grass', feature: 'marsh' },
  { code: 'g', id: 'hills', name: '丘陵', ground: 'grass', feature: 'hills' },
  { code: 'o', id: 'ocean-transition', name: '过渡', ground: 'coast', feature: null },
  { code: 'h', id: 'ocean-calm', name: '静海', ground: 'coast', feature: null },
  { code: 'i', id: 'ocean', name: '海洋', ground: 'ocean', feature: null },
  { code: 'j', id: 'mountain', name: '雪山', ground: 'snow', feature: 'mountain' },
  { code: 'k', id: 'plains', name: '平原', ground: 'grass', feature: null },
  { code: 'l', id: 'scrub', name: '灌木', ground: 'plains', feature: 'scrub' },
  { code: 'm', id: 'woodlands', name: '林地', ground: 'plains', feature: 'woodland' },
  { code: 'n', id: 'void', name: '虚空', ground: 'void', feature: null },
  { code: 'p', id: 'rock-mountain', name: '裸岩山', ground: 'plains', feature: 'mountain', mountainSet: 'rock' },
  { code: 'q', id: 'plateau', name: '高原', ground: 'plains', feature: 'hills' },
]);

const byCode = new Map(TERRAIN_LIST.map((tile) => [tile.code, tile]));

const HILL_COUNTS = { grass: 3, plains: 3, desert: 3, snow: 3, tundra: 3 };
const MOUNTAIN_COUNTS = { desert: 6, grass: 5, plains: 6, snow: 6, tundra: 6, rock: 6 };

const groundImages = new Map();
const featureImages = new Map();
const hillImages = new Map();
const mountainImages = new Map();
let loading = null;
let assetVersion = 0;
let assetStamp = 0;
let imageToken = 0;

/** 后台更换某一地形码时要覆盖的文件。丘陵和雪山会换成同一张图的全部变体。 */
export function terrainReplaceTargets(code) {
  const tile = byCode.get(String(code || '').charAt(0));
  if (!tile) return [];
  const targets = [`terrain-civ6/thumbs/${tile.code}.png`];
  if (tile.feature === 'forest' || tile.feature === 'woodland') {
    targets.push('terrain-civ6/features/forest.png');
  } else if (tile.feature === 'marsh') {
    targets.push('terrain-civ6/features/marsh.png');
  } else if (tile.feature === 'scrub') {
    targets.push('terrain-civ6/features/scrub.png');
  } else if (tile.feature === 'hills') {
    const count = HILL_COUNTS[tile.ground] || 0;
    for (let i = 1; i <= count; i += 1) targets.push(`terrain-civ6/hills/hills-${tile.ground}-${i}.png`);
  } else if (tile.feature === 'mountain') {
    const count = MOUNTAIN_COUNTS[tile.ground] || 0;
    for (let i = 1; i <= count; i += 1) targets.push(`terrain-civ6/mountains/mountain-${tile.ground}-${i}.png`);
  } else {
    const ground = GROUND_LIST.find((row) => row.id === tile.ground);
    if (ground) targets.push(`terrain-civ6/ground/${ground.file}`);
  }
  return targets;
}

export function terrainOf(code) {
  return byCode.get(code) || null;
}

export function terrainGround(code) {
  const tile = byCode.get(code);
  return tile ? tile.ground : null;
}

export function terrainFeature(code) {
  const tile = byCode.get(code);
  return tile ? tile.feature : null;
}

/** 非城池区默认地形：合法地形码，未设置时为空串。 */
export function normalizeWildTerrain(raw) {
  const ch = String(raw || '').charAt(0);
  return byCode.has(ch) ? ch : '';
}

export function terrainCodeAt(row, x) {
  const ch = String(row || '').charAt(x);
  return byCode.has(ch) ? ch : TERRAIN_EMPTY;
}

export function normalizeTerrainGrid(raw, width, height) {
  const grid = [];
  for (let y = 0; y < height; y++) {
    const src = String((raw && raw[y]) || '');
    let line = '';
    for (let x = 0; x < width; x++) {
      const ch = src.charAt(x);
      line += byCode.has(ch) ? ch : TERRAIN_EMPTY;
    }
    grid.push(line);
  }
  return grid;
}

function loadImage(src) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = assetStamp ? `${src}?v=${assetStamp}` : src;
  });
}

export function loadTerrainImages() {
  if (loading) return loading;
  const token = imageToken;
  const jobs = [];
  for (const ground of GROUND_LIST) {
    jobs.push(loadImage(`/assets/map/terrain-civ6/ground/${ground.file}`).then((img) => {
      if (token !== imageToken || !img) return;
      groundImages.set(ground.id, img);
    }));
  }
  for (const feature of FEATURE_LIST) {
    jobs.push(loadImage(`/assets/map/terrain-civ6/features/${feature.file}`).then((img) => {
      if (token !== imageToken || !img) return;
      featureImages.set(feature.id, img);
    }));
  }
  for (const [ground, count] of Object.entries(HILL_COUNTS)) {
    const list = [];
    hillImages.set(ground, list);
    for (let i = 1; i <= count; i += 1) {
      jobs.push(loadImage(`/assets/map/terrain-civ6/hills/hills-${ground}-${i}.png`).then((img) => {
        if (token !== imageToken || !img) return;
        list.push(img);
      }));
    }
  }
  for (const [ground, count] of Object.entries(MOUNTAIN_COUNTS)) {
    const list = [];
    mountainImages.set(ground, list);
    for (let i = 1; i <= count; i += 1) {
      jobs.push(loadImage(`/assets/map/terrain-civ6/mountains/mountain-${ground}-${i}.png`).then((img) => {
        if (token !== imageToken || !img) return;
        list.push(img);
      }));
    }
  }
  loading = Promise.all(jobs).then(() => {
    if (token === imageToken) assetVersion += 1;
  });
  return loading;
}

/** 素材写入磁盘后整批重读，避免旧图还留在地面缓存里。 */
export function reloadTerrainImage(code) {
  if (!terrainReplaceTargets(code).length || typeof Image === 'undefined') return Promise.resolve(false);
  imageToken += 1;
  assetStamp = Date.now();
  loading = null;
  groundImages.clear();
  featureImages.clear();
  hillImages.clear();
  mountainImages.clear();
  return loadTerrainImages().then(() => true);
}

/** 素材加载批次变化时递增，用来让地面缓存失效。 */
export function terrainAssetVersion() {
  return assetVersion;
}

export function groundImage(id) {
  return groundImages.get(id) || null;
}

export function featureImage(id) {
  if (id === 'woodland') return featureImages.get('forest') || null;
  return featureImages.get(id) || null;
}

export function hillImagesFor(ground) {
  return hillImages.get(ground) || hillImages.get('grass') || [];
}

export function mountainImagesFor(ground) {
  return mountainImages.get(ground) || mountainImages.get('snow') || mountainImages.get('grass') || [];
}
