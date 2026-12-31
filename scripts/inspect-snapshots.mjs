import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/workspace/project/rts-prototype/server/data/rts.db');
const rows = db.prepare("SELECT k, v FROM app_meta WHERE k LIKE 'roundSnapshot%'").all();
if (!rows.length) console.log('无对局快照');
for (const r of rows) {
  const snap = JSON.parse(r.v);
  const rps = snap.roundPlayers || [];
  const humans = rps.filter((u) => Number(u) > 0);
  const bots = rps.filter((u) => Number(u) < 0);
  console.log(JSON.stringify({ k: r.k, day: snap.day, phase: snap.phase, total: rps.length, humans, bots: bots.length }));
}
db.close();
