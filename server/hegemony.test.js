import test from 'node:test';
import assert from 'node:assert/strict';
import { hegemonyCitiesLeft, hegemonyWinnerFromOwners, occupationBroadcastText, victoryCountdownClosed } from './hegemony.js';

function lordOf(links) {
  return (uid) => links[uid] || '';
}

test('独立玩家占完全部最高等级城时由其获胜', () => {
  const winner = hegemonyWinnerFromOwners(['A', 'A'], lordOf({}));
  assert.equal(winner, 'A');
});

test('两名独立玩家各占一座最高等级城时无人获胜', () => {
  const winner = hegemonyWinnerFromOwners(['A', 'B'], lordOf({}));
  assert.equal(winner, '');
});

test('附庸的最高等级城算宗主占领，宗主凑齐后获胜', () => {
  const winner = hegemonyWinnerFromOwners(['A', 'B'], lordOf({ A: 'B' }));
  assert.equal(winner, 'B');
});

test('宗主自己没有最高等级城、附庸占完全部时仍由宗主获胜', () => {
  const winner = hegemonyWinnerFromOwners(['A', 'A'], lordOf({ A: 'B' }));
  assert.equal(winner, 'B');
});

test('下级附庸占领的最高等级城算到最上层宗主', () => {
  const winner = hegemonyWinnerFromOwners(['C', 'B'], lordOf({ C: 'A', A: 'B' }));
  assert.equal(winner, 'B');
});

test('最高等级城里仍有无主城时不结算', () => {
  const winner = hegemonyWinnerFromOwners(['B', ''], lordOf({ A: 'B' }));
  assert.equal(winner, '');
});

test('附庸占领最高等级城后，宗主势力按剩余座数计胜利', () => {
  const left = hegemonyCitiesLeft(['A', 'B', ''], 'A', lordOf({ A: 'B' }));
  assert.equal(left, 1);
});

test('占领者自己的最高等级城计入还差的座数', () => {
  const left = hegemonyCitiesLeft(['A', '', 'C'], 'A', lordOf({}));
  assert.equal(left, 2);
});

test('非一级城占领广播写明城池、占领者和剩余座数', () => {
  assert.equal(
    occupationBroadcastText('洛阳', '曹操', 3),
    '【洛阳】被曹操占领，再占有3座即可取得胜利',
  );
});

test('关闭时限为 0 时不关闭胜利倒计时', () => {
  assert.equal(victoryCountdownClosed(0, 1_000, 9_000_000), false);
  assert.equal(victoryCountdownClosed(undefined, 1_000, 9_000_000), false);
  assert.equal(victoryCountdownClosed(-5, 1_000, 9_000_000), false);
});

test('开局未满关闭时限时仍走胜利倒计时', () => {
  assert.equal(victoryCountdownClosed(60_000, 1_000, 60_999), false);
  assert.equal(victoryCountdownClosed(60_000, 0, 120_000), false);
});

test('开局达到关闭时限后不再开胜利倒计时', () => {
  assert.equal(victoryCountdownClosed(60_000, 1_000, 61_000), true);
  assert.equal(victoryCountdownClosed(60_000, 1_000, 61_001), true);
});

test('最高等级城已经占满时广播改为宣布凑齐', () => {
  assert.equal(
    occupationBroadcastText('长安', '刘备', 0),
    '【长安】被刘备占领，已占有全部最高等级城池',
  );
});
