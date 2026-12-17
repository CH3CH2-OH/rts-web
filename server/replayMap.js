function cityRow(city) {
  if (!city || !city.id) return null;
  const x = Number(city.x);
  const y = Number(city.y);
  return {
    id: city.id,
    name: city.name || '',
    x: Number.isInteger(x) ? x : null,
    y: Number.isInteger(y) ? y : null,
    level: Math.max(1, Math.round(Number(city.level) || 1)),
    color: city.color || '',
  };
}

/** 回放文件里的地图：格子、地形和城池坐标，够单独画出来。 */
export function replayMapSnapshot(map) {
  const cities = ((map && map.cities) || []).map(cityRow).filter(Boolean);
  if (!map || !Array.isArray(map.grid) || !(Number(map.width) > 0) || !(Number(map.height) > 0)) {
    return { cities };
  }
  return {
    id: String(map.id || ''),
    name: String(map.name || ''),
    width: Number(map.width),
    height: Number(map.height),
    grid: map.grid.slice(),
    terrain: Array.isArray(map.terrain) ? map.terrain.slice() : [],
    wildTerrain: typeof map.wildTerrain === 'string' ? map.wildTerrain : '',
    background: typeof map.background === 'string' ? map.background : '',
    backgroundMode: map.backgroundMode === 'wild' || map.backgroundMode === 'full' ? map.backgroundMode : '',
    updatedAt: Number(map.updatedAt) || 0,
    decor: Array.isArray(map.decor) ? map.decor.slice() : [],
    levelMarkers: map.levelMarkers || null,
    cities,
  };
}

function sameSpot(city, found) {
  return found && Number(found.x) === Number(city.x) && Number(found.y) === Number(city.y);
}

/** 旧回放只有城池坐标时，按编号和坐标对上服务器上还在的那张地图。 */
export function findReplayMap(candidates, cities) {
  const wanted = (cities || []).filter((city) => city && city.id && Number.isInteger(Number(city.x)) && Number.isInteger(Number(city.y)));
  if (!wanted.length) return null;
  for (const map of candidates || []) {
    if (!map || !Array.isArray(map.grid)) continue;
    const byId = new Map();
    for (const city of map.cities || []) {
      if (city && city.id) byId.set(String(city.id), city);
    }
    if (wanted.every((city) => sameSpot(city, byId.get(String(city.id))))) return replayMapSnapshot(map);
  }
  return null;
}
