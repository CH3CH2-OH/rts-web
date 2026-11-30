import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);

if (process.env.RTS_STARTER_GENERAL_CHILD === '1') {
  const db = await import('./db/index.js');

  function user(uid, name) {
    return {
      uid, id: String(uid), name, username: name, color: '',
      createdAt: 1, lastSeen: 1, lastIp: '', premium: 0, avatar: '',
    };
  }

  test('清空后每个账号只保留赠送主公，且只做一次', () => {
    db.saveAccounts({
      nextUid: 3,
      users: { a: user(1, '甲'), b: user(2, '乙') },
      tokens: {},
    });
    db.saveGeneralDraw(1, { pity: 4, newIds: ['liu-bei', 'xiang-yu'], tokenAdds: [{ id: 'liu-bei', count: 2 }], activeId: 'xiang-yu' });
    db.saveGeneralDraw(2, { pity: 1, newIds: ['sun-wu'], tokenAdds: [], activeId: 'sun-wu' });

    const first = db.resetOwnedGeneralsToStarter('zao-zhi');
    assert.deepEqual(first, { applied: true, accounts: 2 });
    for (const uid of [1, 2]) {
      const record = db.loadGeneralRecord(uid);
      assert.deepEqual(record.owned, [{ id: 'zao-zhi', active: true }]);
    }
    assert.equal(db.loadGeneralRecord(1).pity, 4);
    assert.deepEqual(db.loadGeneralRecord(1).tokens, [{ id: 'liu-bei', count: 2 }]);

    db.saveGeneralDraw(1, { pity: 4, newIds: ['liu-bei'], tokenAdds: [], activeId: '' });
    const second = db.resetOwnedGeneralsToStarter('zao-zhi');
    assert.deepEqual(second, { applied: false, accounts: 0 });
    assert.deepEqual(db.loadGeneralRecord(1).owned.map((row) => row.id).sort(), ['liu-bei', 'zao-zhi']);
  });

  test('没有主公的账号才获赠，已有主公的不动', () => {
    assert.equal(db.grantGeneralIfEmpty(2, 'liu-bei'), false);
    assert.deepEqual(db.loadGeneralRecord(2).owned, [{ id: 'zao-zhi', active: true }]);
    db.saveAccounts({
      nextUid: 4,
      users: { c: user(3, '丙') },
      tokens: {},
    });
    assert.equal(db.grantGeneralIfEmpty(3, 'liu-bei'), true);
    assert.equal(db.grantGeneralIfEmpty(3, 'xiang-yu'), false);
    assert.deepEqual(db.loadGeneralRecord(3).owned, [{ id: 'liu-bei', active: true }]);
  });
} else {
  test('赠送主公使用临时数据库', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-starter-'));
    const result = spawnSync(process.execPath, ['--test', here], {
      env: { ...process.env, RTS_DATA_DIR: dir, RTS_STARTER_GENERAL_CHILD: '1' },
      encoding: 'utf8',
    });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
