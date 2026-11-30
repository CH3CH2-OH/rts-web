import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const root = path.resolve('server/data-ranked-sim');
fs.mkdirSync(root, { recursive: true });
const target = path.join(root, 'rts.db');
fs.copyFileSync('server/data/rts.db', target);
for (const suffix of ['-wal', '-shm']) {
  const side = `server/data/rts.db${suffix}`;
  if (fs.existsSync(side)) fs.copyFileSync(side, `${target}${suffix}`);
}

const db = new DatabaseSync(target);
const rooms = JSON.parse(db.prepare("SELECT payload FROM game_rules WHERE scope = 'rooms'").get().payload);
const source = rooms.find((room) => room.mode === 'hegemony' && room.fixed && Number(room.fixed.capacity) === 12);
if (!source) throw new Error('数据里没有 12 人争霸房间可以当作排位预设');
const cities = source.fixedMap && Array.isArray(source.fixedMap.cities) ? source.fixedMap.cities : [];
const levelOne = cities.filter((city) => Math.max(1, Math.min(10, Number(city && city.level) || 1)) === 1).length;
if (levelOne < 12) throw new Error(`源房间一级城只有 ${levelOne} 座`);
const draft = {
  id: 'room-draft-1',
  name: '排位测试',
  createdAt: Date.now(),
  sourceLabel: source.ruleLabel || source.name,
  ruleId: source.ruleId || 'template',
  ruleLabel: source.ruleLabel || '当前规则模板',
  mapId: source.mapId || '',
  mapLabel: source.mapLabel || (source.fixedMap && source.fixedMap.name) || '',
  mode: 'hegemony',
  publishedRoomId: '',
  fixed: source.fixed,
  fixedMap: source.fixedMap,
  cityLevels: source.cityLevels || [],
  runtime: source.runtime || {},
};
db.prepare("INSERT OR REPLACE INTO game_rules (scope, payload) VALUES ('room_drafts', ?)").run(JSON.stringify([draft]));
db.prepare(`
  INSERT INTO match_settings (id, match_draft_id, ranked_draft_id, rewards)
  VALUES (1, 'room-draft-1', 'room-draft-1', '{}')
  ON CONFLICT(id) DO UPDATE SET
    match_draft_id = excluded.match_draft_id,
    ranked_draft_id = excluded.ranked_draft_id,
    rewards = excluded.rewards
`).run();
db.prepare("DELETE FROM app_meta WHERE k LIKE 'roundSnapshot%'").run();
db.prepare("INSERT OR REPLACE INTO game_rules (scope, payload) VALUES ('rooms', '[]')").run();
console.log(`preset ${draft.id} from ${source.id} ${source.name} level1=${levelOne}`);
db.close();
