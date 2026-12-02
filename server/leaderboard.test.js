import assert from 'node:assert/strict';
import test from 'node:test';
import { composeVictoryAwards, scoresAsVassal } from './features/leaderboard.js';

test('胜方附庸不加分，胜利分只分给其余胜方', () => {
  const awards = composeVictoryAwards(
    [
      { uid: 1, name: '宗主' },
      { uid: 2, name: '附庸' },
      { uid: 3, name: '成员' },
    ],
    1,
    (uid) => Number(uid) === 2,
    { totalPoints: 100, leaderWeight: 1, memberWeight: 1 },
  );
  const points = Object.fromEntries(awards.map((row) => [row.uid, row.points]));
  assert.equal(points[2], 0);
  assert.equal(points[1] + points[3], 10000);
  assert.equal(awards.filter((row) => row.uid === 2).length, 1);
});

test('胜方内阁参与分胜利分，附庸仍是 0 分', () => {
  assert.equal(scoresAsVassal({ lordUid: 1, cabinet: false }), true);
  assert.equal(scoresAsVassal({ lordUid: 1 }), true);
  assert.equal(scoresAsVassal({ lordUid: 1, cabinet: true }), false);
  assert.equal(scoresAsVassal(null), false);
  const awards = composeVictoryAwards(
    [
      { uid: 1, name: '宗主' },
      { uid: 2, name: '附庸' },
      { uid: 3, name: '内阁' },
    ],
    1,
    (uid) => scoresAsVassal(uid === 2 ? { lordUid: 1 } : uid === 3 ? { lordUid: 1, cabinet: true } : null),
    { totalPoints: 100, leaderWeight: 1.5, memberWeight: 1 },
  );
  const points = Object.fromEntries(awards.map((row) => [row.uid, row.points]));
  assert.equal(points[2], 0);
  assert.equal(points[1], 6000);
  assert.equal(points[3], 4000);
});
