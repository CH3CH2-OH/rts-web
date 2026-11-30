import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(import.meta.url);

if (process.env.RTS_RANK_SETTLE_CHILD === '1') {
  const db = await import('./db/index.js');

  test('同一个结算键只写入一次', () => {
    const row = {
      uid: 41, tier: 1, stars: 1, progress: 4000, unlocked: 2, titleId: 'nan-tingzhang', titleText: '',
    };
    assert.equal(db.settleMatchStanding('room-a:1:41', [{ uid: 41, points: 10000 }], [row]), true);
    assert.equal(db.settleMatchStanding('room-a:1:41', [{ uid: 41, points: 10000 }], [{
      ...row, stars: 9, progress: 1,
    }]), false);
    const saved = db.getPlayerRank(41);
    assert.equal(saved.stars, 1);
    assert.equal(saved.progress, 4000);
    assert.equal(saved.titleId, 'nan-tingzhang');
    const scored = db.listLeaderboard().find((item) => item.uid === 41);
    assert.equal(scored.points, 10000);
  });

  test('排行榜按爵位、星数、进度排，称号修改不改星', () => {
    db.settleMatchStanding('room-a:2:42', [], [
      { uid: 42, tier: 0, stars: 2, progress: 100, unlocked: 0, titleId: '', titleText: '' },
    ]);
    db.settleMatchStanding('room-a:2:43', [], [
      { uid: 43, tier: 2, stars: 0, progress: 0, unlocked: 4, titleId: 'zi-zhenzhang', titleText: '' },
    ]);
    const board = db.listRankBoard().map((item) => item.uid);
    assert.deepEqual(board.slice(0, 2), [43, 41]);
    db.savePlayerTitle(43, 'zi-lizhang', '镇东');
    const updated = db.getPlayerRank(43);
    assert.equal(updated.titleId, 'zi-lizhang');
    assert.equal(updated.titleText, '镇东');
    assert.equal(updated.stars, 0);
    assert.equal(db.userExists(41), false);
  });

  test('奖励行和结算键一起写入，领券只成功一次', () => {
    const row = {
      uid: 51, tier: 0, stars: 1, progress: 0, unlocked: 0, titleId: '', titleText: '',
    };
    assert.equal(db.settleMatchStanding('room-b:1:51', [], [row], [
      { uid: 51, tierPeak: 0, starPeaks: [1, 0, 0, 0, 0, 0, 0, 0] },
    ]), true);
    assert.equal(db.settleMatchStanding('room-b:1:51', [], [row], [
      { uid: 51, tierPeak: 4, starPeaks: [3, 4, 5, 6, 4, 0, 0, 0] },
    ]), false);
    const saved = db.getRewardRecord(51);
    assert.equal(saved.tierPeak, 0);
    assert.equal(saved.starPeaks[0], 1);
    assert.equal(db.claimRewardTickets(51, 'star:0:1', 2), 2);
    assert.equal(db.claimRewardTickets(51, 'star:0:1', 2), null);
    assert.equal(db.getRewardRecord(51).tickets, 2);
    db.saveMatchSettings({
      matchDraftId: 'room-draft-1',
      rankedDraftId: 'room-draft-2',
      rewards: { wangPerStar: 3 },
    });
    const settings = db.getMatchSettings();
    assert.equal(settings.matchDraftId, 'room-draft-1');
    assert.equal(settings.rankedDraftId, 'room-draft-2');
    assert.equal(settings.rewards.wangPerStar, 3);
  });
} else {
  test('段位结算使用临时数据库', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rts-rank-'));
    const result = spawnSync(process.execPath, ['--test', here], {
      env: { ...process.env, RTS_DATA_DIR: dir, RTS_RANK_SETTLE_CHILD: '1' },
      encoding: 'utf8',
    });
    fs.rmSync(dir, { recursive: true, force: true });
    assert.equal(result.status, 0, `${result.stdout}\n${result.stderr}`);
  });
}
