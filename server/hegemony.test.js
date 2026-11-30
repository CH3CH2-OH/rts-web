import test from 'node:test';
import assert from 'node:assert/strict';
import { hegemonyWinnerFromOwners } from './hegemony.js';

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
