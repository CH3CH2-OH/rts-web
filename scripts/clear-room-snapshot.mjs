import { DatabaseSync } from 'node:sqlite';
const db = new DatabaseSync('D:/workspace/project/rts-prototype/server/data/rts.db');
const before = db.prepare("SELECT k FROM app_meta WHERE k LIKE 'roundSnapshot%'").all().map((r) => r.k);
console.log('删除前快照:', before);
const del = db.prepare('DELETE FROM app_meta WHERE k = ?').run('roundSnapshot:room-12');
console.log('删除行数:', del.changes);
const after = db.prepare("SELECT k FROM app_meta WHERE k LIKE 'roundSnapshot%'").all().map((r) => r.k);
console.log('删除后快照:', after);
db.close();
