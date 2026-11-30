import assert from 'node:assert/strict';
import test from 'node:test';
import {
  activeRankRewardItems, applyRankDelta, collectDeltas, decideRewardClaim, emptyRank, emptyRewardConfig, formatRankPoints,
  normalizeRankRewardItems, normalizeRankSettingSchemes, planStandingUpdates, publicRank, raiseRewardPeaks, rankResultLine, rewardList, rewardPeaksFromRank,
  selectTitle, setRankPromotion, settlementParticipants, tierLoss, victoryPointRule,
} from './rankTable.js';

const points = (value) => Math.round(value * 100);

function rank(partial) {
  return { ...emptyRank(), ...partial };
}

test('庶 2 星进度 10，加 100，升到男 1 星进度 40', () => {
  const after = applyRankDelta(rank({ stars: 2, progress: points(10) }), points(100));
  assert.equal(after.tier, 1);
  assert.equal(after.stars, 1);
  assert.equal(after.progress, points(40));
  assert.equal(after.titleId, 'nan-tingzhang');
  assert.equal(after.protected, false);
  assert.ok(after.stars < 4);
});

test('侯 0 星进度 10，扣 20，掉到伯 5 星进度 290', () => {
  const after = applyRankDelta(rank({ tier: 4, progress: points(10), unlocked: 1 << 4 }), -points(20));
  assert.equal(after.tier, 3);
  assert.equal(after.stars, 5);
  assert.equal(after.progress, points(290));
  assert.equal(after.unlocked & (1 << 4), 1 << 4);
  assert.equal(after.protected, false);
  assert.ok(after.stars < 6);
});

test('伯 0 星进度 10，扣 15，停在伯 0 星', () => {
  const after = applyRankDelta(rank({ tier: 3, progress: points(10), unlocked: 1 << 3 }), -points(15));
  assert.equal(after.tier, 3);
  assert.equal(after.stars, 0);
  assert.equal(after.progress, 0);
  assert.equal(after.protected, true);
  assert.equal(rankResultLine(after, -points(15), true), '-15 → 伯爵 0星，段位保护');
});

test('皇 0 星扣 40，回到王 49 星进度 1460', () => {
  const after = applyRankDelta(rank({ tier: 7, unlocked: 1 << 7, titleId: 'huang' }), -points(40));
  assert.equal(after.tier, 6);
  assert.equal(after.stars, 49);
  assert.equal(after.progress, points(1460));
  assert.equal(after.titleId, 'huang');
});

test('王 49 星进度 1490，加 100，升到皇 0 星进度 90', () => {
  const after = applyRankDelta(rank({
    tier: 6, stars: 49, progress: points(1490), unlocked: 1 << 6, titleId: 'gong-zhifu',
  }), points(100));
  assert.equal(after.tier, 7);
  assert.equal(after.stars, 0);
  assert.equal(after.progress, points(90));
  assert.equal(after.titleId, 'gong-zhifu');
  assert.equal(after.unlocked & (1 << 7), 1 << 7);
  assert.equal(rankResultLine(after, points(100), false), '+100 → 帝皇 0星（90/9000） · 知府');
});

test('男 1 星进度 5，扣 10，只掉 1 颗星', () => {
  const after = applyRankDelta(rank({ tier: 1, stars: 1, progress: points(5), unlocked: 1 << 1 }), -points(10));
  assert.equal(after.tier, 1);
  assert.equal(after.stars, 0);
  assert.equal(after.progress, points(45));
});

test('王 0 星扣 30，掉到公 6 星进度 970', () => {
  const after = applyRankDelta(rank({ tier: 6, unlocked: 1 << 6 }), -points(30));
  assert.equal(after.tier, 5);
  assert.equal(after.stars, 6);
  assert.equal(after.progress, points(970));
});

test('庶扣 0，星和进度不变，仍能生成段位行', () => {
  const before = emptyRank();
  const after = applyRankDelta(before, tierLoss(0));
  assert.deepEqual(
    { tier: after.tier, stars: after.stars, progress: after.progress, protected: after.protected },
    { tier: 0, stars: 0, progress: 0, protected: false },
  );
  const planned = planStandingUpdates([{ uid: 4, delta: 0, name: '甲' }], () => null);
  assert.equal(planned.rankRows.length, 1);
  assert.equal(planned.rankRows[0].tier, 0);
  assert.equal(planned.changes[0].line, '庶民 0星（0/20）');
});

test('胜方附庸记 0 分，不再被当成失败扣分', () => {
  const deltas = collectDeltas({
    awards: [
      { uid: 1, points: points(100), name: '宗主' },
      { uid: 2, points: 0, name: '胜方附庸' },
    ],
    participants: [
      { uid: 1, name: '宗主', loss: points(10) },
      { uid: 2, name: '胜方附庸', loss: points(10) },
      { uid: 3, name: '败方附庸', loss: points(8) },
    ],
    userExists: () => true,
  });
  assert.deepEqual(deltas, [
    { uid: 1, delta: points(100), name: '宗主' },
    { uid: 2, delta: 0, name: '胜方附庸' },
    { uid: 3, delta: -points(8), name: '败方附庸' },
  ]);
});

test('胜方不再扣分，没有账号的人不记', () => {
  const deltas = collectDeltas({
    awards: [{ uid: 1, points: points(60), name: '甲' }, { uid: 9, points: points(40), name: '无账号' }],
    participants: [
      { uid: 1, name: '甲', loss: points(5) },
      { uid: 2, name: '乙', loss: points(20) },
      { uid: 9, name: '无账号', loss: points(5) },
    ],
    userExists: (uid) => uid !== 9,
  });
  assert.deepEqual(deltas, [
    { uid: 1, delta: points(60), name: '甲' },
    { uid: 2, delta: -points(20), name: '乙' },
  ]);
});

test('中途退出的人，势力赢了不扣分，输了仍按爵位扣分', () => {
  const people = [
    { uid: 1, name: '胜方留下', loss: points(10) },
    { uid: 2, name: '胜方退出', loss: points(20) },
    { uid: 3, name: '败方退出', loss: points(15) },
    { uid: 4, name: '败方留下', loss: points(5) },
  ];
  const exitFaction = new Map([[2, 1], [3, 9]]);
  assert.deepEqual(
    settlementParticipants(people, 1, exitFaction).map((person) => person.uid),
    [1, 3, 4],
  );
});

test('称号校验', () => {
  const locked = emptyRank();
  assert.deepEqual(selectTitle(locked, 'nan-tingzhang', ''), { ok: false, error: '这个称号还没解锁' });
  const nan = rank({ tier: 1, unlocked: 1 << 1, titleText: '镇东' });
  assert.deepEqual(selectTitle(nan, 'nan-tingzhang', ''), {
    ok: true, titleId: 'nan-tingzhang', titleText: '镇东',
  });
  const hou = rank({ tier: 4, unlocked: 1 << 4 });
  assert.deepEqual(selectTitle(hou, 'hou-general', ''), { ok: false, error: '称号要填 1 到 4 个汉字' });
  assert.deepEqual(selectTitle(hou, 'hou-general', '镇东'), {
    ok: true, titleId: 'hou-general', titleText: '镇东',
  });
  assert.equal(selectTitle(hou, 'hou-general', '镇东大将军').ok, false);
  assert.equal(selectTitle(hou, 'hou-general', '东A').ok, false);
  const view = publicRank(rank({
    tier: 4, stars: 2, progress: points(120), unlocked: 1 << 4, titleId: 'hou-general', titleText: '镇东',
  }));
  assert.equal(view.line, '侯爵 · 2星 · 镇东将军');
  assert.equal(view.progressLine, '120/600');
  assert.equal(formatRankPoints(points(60.5)), '60.5');
});

test('庶 2 星进度 10，加 100，跨过庶第 3 星、男和男第 1 星', () => {
  const after = applyRankDelta(rank({ stars: 2, progress: points(10) }), points(100));
  assert.deepEqual(after.milestones, [
    { kind: 'star', tier: 0, star: 3 },
    { kind: 'tier', tier: 1 },
    { kind: 'star', tier: 1, star: 1 },
  ]);
});

test('伯 4 星第一次补记只到当前爵位和当前星', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 3, stars: 4 }));
  assert.equal(peaks.tierPeak, 3);
  assert.deepEqual(peaks.starPeaks, [3, 4, 5, 4, 0, 0, 0, 0]);
});

test('掉段不降低已经达到的星', () => {
  const reached = raiseRewardPeaks(
    { tierPeak: 4, starPeaks: [3, 4, 5, 6, 4, 0, 0, 0] },
    [],
  );
  assert.equal(reached.tierPeak, 4);
  assert.equal(reached.starPeaks[4], 4);
});

test('张数为 0 不能领，领过一次不能再领', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 0, stars: 1 }));
  const config = emptyRewardConfig();
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:1'), {
    ok: false,
    error: '这个条件没有奖励',
  });
  config.stars[0][0] = 2;
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:1'), { ok: true, tickets: 2 });
  assert.deepEqual(decideRewardClaim(peaks, ['star:0:1'], config, 'star:0:1'), {
    ok: false,
    error: '已经领过',
  });
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'star:0:2'), {
    ok: false,
    error: '还没达到',
  });
});

test('配置的段位奖励按条目发放', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 2, stars: 1 }));
  const config = {
    items: [
      { id: 'reward-zi-1', tier: 2, stars: 1, rewardType: 'ticket', amount: 3 },
      { id: 'reward-zi-2', tier: 2, stars: 2, rewardType: 'premium', amount: 10 },
    ],
  };
  const rows = rewardList(peaks, config, []);
  assert.deepEqual(rows.map((row) => [row.id, row.state, row.rewardType, row.amount]), [
    ['reward-zi-1', 'ready', 'ticket', 3],
    ['reward-zi-2', 'locked', 'premium', 10],
  ]);
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'reward-zi-1'), {
    ok: true,
    tickets: 3,
    amount: 3,
    rewardType: 'ticket',
  });
  assert.deepEqual(decideRewardClaim(peaks, [], config, 'reward-zi-2').error, '还没达到');
});

test('只发放勾选的奖励方案', () => {
  const peaks = rewardPeaksFromRank(rank({ tier: 0, stars: 0 }));
  const saved = {
    activeId: 'scheme-b',
    schemes: [
      { id: 'scheme-a', name: '甲', items: [{ id: 'reward-a1', tier: 0, stars: 0, rewardType: 'ticket', amount: 1 }] },
      {
        id: 'scheme-b',
        name: '乙',
        items: [{ id: 'reward-b1', tier: 0, stars: 0, rewardType: 'general', amount: 1, targetId: 'zao-zhi', targetName: '枣祗' }],
      },
    ],
  };
  const rows = rewardList(peaks, { items: activeRankRewardItems(saved) }, []);
  assert.deepEqual(rows.map((row) => [row.id, row.rewardType, row.targetName]), [
    ['reward-b1', 'general', '枣祗'],
  ]);
  const avatar = normalizeRankRewardItems([
    { id: 'reward-skin-1', tier: 1, stars: 0, rewardType: 'skin', amount: 2, targetName: '龙纹' },
    { id: 'reward-lord-0', tier: 1, stars: 0, rewardType: 'general', amount: 1 },
    { id: 'reward-disk-1', tier: 1, stars: 0, rewardType: 'disk', amount: 4 },
  ]);
  assert.deepEqual(avatar.map((row) => row.rewardType), ['skin', 'disk']);
  assert.deepEqual(avatar.map((row) => row.targetName), ['龙纹', '']);
});

test('王只列出已达到的星和下一星', () => {
  const peaks = { tierPeak: 6, starPeaks: [3, 4, 5, 6, 6, 7, 2, 0] };
  const rows = rewardList(peaks, emptyRewardConfig(), []);
  const wang = rows.filter((row) => row.id.startsWith('star:6:'));
  assert.deepEqual(wang.map((row) => row.id), ['star:6:1', 'star:6:2', 'star:6:3']);
  assert.equal(wang[2].state, 'locked');
});

test('后台晋级条件改星级和积分后，按新条件升星', () => {
  setRankPromotion([{ starCap: 1, costPoints: 10 }]);
  try {
    const after = applyRankDelta(rank({ stars: 0, progress: 0 }), points(10));
    assert.equal(after.tier, 1);
    assert.equal(after.stars, 0);
    assert.equal(publicRank(rank({ stars: 0, progress: points(4) })).costText, '10');
  } finally {
    setRankPromotion(null);
  }
  const restored = applyRankDelta(rank({ stars: 2, progress: points(10) }), points(100));
  assert.equal(restored.tier, 1);
  assert.equal(restored.stars, 1);
});

test('同一段位不同星级按各自积分升降', () => {
  setRankPromotion([{ starCap: 3, starCosts: [10, 20, 40] }]);
  try {
    const first = applyRankDelta(rank({ stars: 0, progress: 0 }), points(10));
    assert.equal(first.tier, 0);
    assert.equal(first.stars, 1);
    assert.equal(first.progress, 0);
    assert.equal(publicRank(first).costText, '20');
    const dropped = applyRankDelta(rank({ stars: 2, progress: 0 }), points(-5));
    assert.equal(dropped.stars, 1);
    assert.equal(dropped.progress, points(15));
    const promoted = applyRankDelta(rank({ stars: 2, progress: 0 }), points(40));
    assert.equal(promoted.tier, 1);
    assert.equal(promoted.stars, 0);
  } finally {
    setRankPromotion(null);
  }
});

test('旧的排位设置会变成一套默认方案，勾选的方案决定实际规则', () => {
  const legacy = normalizeRankSettingSchemes({
    tiers: [{ starCap: 2, starCosts: [11, 12], lossPoints: 3 }],
    protectThrough: 1,
    victory: { totalPoints: 80, leaderWeight: 2, memberWeight: 1 },
  }, 8);
  assert.equal(legacy.schemes.length, 1);
  assert.equal(legacy.schemes[0].name, '方案1');
  assert.equal(legacy.playerCount, 8);
  assert.equal(legacy.protectThrough, 1);
  assert.equal(legacy.tiers[0].starCap, 2);
  const picked = normalizeRankSettingSchemes({
    activeId: 'scheme-b',
    schemes: [
      { id: 'scheme-a', name: '甲', playerCount: 4, protectThrough: 0, ladder: [] },
      { id: 'scheme-b', name: '乙', playerCount: 6, protectThrough: 2, victory: { totalPoints: 50, leaderWeight: 1.5, memberWeight: 1 }, ladder: [] },
    ],
  }, 12);
  assert.equal(picked.activeId, 'scheme-b');
  assert.equal(picked.playerCount, 6);
  assert.equal(picked.protectThrough, 2);
  assert.equal(picked.victory.totalPoints, 50);
  assert.equal(picked.schemes[0].playerCount, 4);
});

test('保护等级及以下失败不掉段，失败扣分和胜利规则按设置', () => {
  setRankPromotion({
    tiers: [
      { starCap: 3, starCosts: [20, 20, 20], lossPoints: 0 },
      { starCap: 4, starCosts: [50, 50, 50, 50], lossPoints: 8 },
      { starCap: 5, costPoints: 100, lossPoints: 12 },
    ],
    protectThrough: 1,
    victory: { totalPoints: 80, leaderWeight: 2, memberWeight: 1 },
  });
  try {
    const held = applyRankDelta(rank({ tier: 1, stars: 0, progress: 0 }), points(-8));
    assert.equal(held.tier, 1);
    assert.equal(held.stars, 0);
    assert.equal(held.protected, true);
    assert.equal(tierLoss(1), points(8));
    const dropped = applyRankDelta(rank({ tier: 2, stars: 0, progress: 0 }), points(-1));
    assert.equal(dropped.tier, 1);
    assert.equal(victoryPointRule().totalPoints, 80);
    assert.equal(victoryPointRule().leaderWeight, 2);
  } finally {
    setRankPromotion(null);
  }
  assert.equal(tierLoss(1), points(5));
  assert.equal(victoryPointRule().totalPoints, 100);
});
