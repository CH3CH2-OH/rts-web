/**
 * 攻打目标是否接壤。
 * 有行军路线（跨海、穿过别的城）不算接壤；必须两城领地有六边形共边。
 */

const NEIGHBOR_DX = [
  [1, -1, 0, -1, 0, -1],
  [1, -1, 0, 1, 0, 1],
];
const NEIGHBOR_DY = [
  [0, 0, -1, -1, 1, 1],
  [0, 0, -1, -1, 1, 1],
];

export function hexNeighbors(x, y, width, height) {
  const parity = y & 1;
  const dxs = NEIGHBOR_DX[parity];
  const dys = NEIGHBOR_DY[parity];
  const out = [];
  for (let i = 0; i < 6; i += 1) {
    const nx = x + dxs[i];
    const ny = y + dys[i];
    if (nx >= 0 && ny >= 0 && nx < width && ny < height) out.push({ x: nx, y: ny });
  }
  return out;
}

function anyNeighbor(x, y, width, height, fn) {
  const parity = y & 1;
  const dxs = NEIGHBOR_DX[parity];
  const dys = NEIGHBOR_DY[parity];
  for (let i = 0; i < 6; i += 1) {
    const nx = x + dxs[i];
    const ny = y + dys[i];
    if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
    if (fn(nx, ny)) return true;
  }
  return false;
}

/** cityIndexAt(x, y) 返回城池数组下标，空地返回 -1 */
export function citiesTouch(map, cityA, cityB, cityIndexAt) {
  if (!map || !cityA || !cityB || cityA.id === cityB.id) return false;
  const indexA = map.cities.findIndex((c) => c && c.id === cityA.id);
  const indexB = map.cities.findIndex((c) => c && c.id === cityB.id);
  if (indexA < 0 || indexB < 0) return false;
  const { width, height } = map;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      if (cityIndexAt(x, y) !== indexA) continue;
      if (anyNeighbor(x, y, width, height, (nx, ny) => cityIndexAt(nx, ny) === indexB)) return true;
    }
  }
  return false;
}

/** 前线城池里只要有一座和目标共边，就可以把这座城选为攻打目标 */
export function attackFrontTouches(map, frontCities, targetCity, cityIndexAt) {
  return (frontCities || []).some((front) => citiesTouch(map, front, targetCity, cityIndexAt));
}

/**
 * 空格子驻军不区分己方和非己方。
 * 空格子上的部队攻城仍要与己方势力接壤；攻击非己方部队不看接壤。
 */
export function fieldActionAllowed({ action, factionTouches = false } = {}) {
  if (action === 'garrison' || action === 'attack-troops') return true;
  if (action === 'attack-city') return factionTouches === true;
  return false;
}
