import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultDrawRates, normalizeDrawRates, pickWeightedId } from './drawRates.js';

test('defaults keep the current general rates and even NPC qualities', () => {
  const rates = defaultDrawRates();
  assert.deepEqual(rates.starRates, { star5: 8, star4: 30, star3: 62 });
  assert.deepEqual(rates.generals, { white: 0, green: 0, blue: 62, purple: 30, orange: 8 });
  assert.equal(rates.pityMax, 20);
  assert.equal(rates.pityStar4, 5);
  assert.match(rates.rateNote, /20抽必出橙色/);
  assert.equal(normalizeDrawRates(rates).ok, true);
});

test('missing draw prices stay at 80 and 390', () => {
  const rates = defaultDrawRates();
  delete rates.costs;
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.costs, { single: 80, five: 390 });
});

test('general draw prices can be configured', () => {
  const rates = defaultDrawRates();
  rates.costs = { single: 50, five: 200 };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.costs, { single: 50, five: 200 });
});

test('old saves without star rates use 8, 30 and 62', () => {
  const rates = defaultDrawRates();
  delete rates.starRates;
  rates.generals = { white: 45, green: 30, blue: 15, purple: 8, orange: 2 };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starRates, { star5: 8, star4: 30, star3: 62 });
  assert.deepEqual(parsed.rates.generals.orange, 8);
  assert.deepEqual(parsed.rates.generals.blue, 62);
});

test('star weights are relative and need not add up to 100', () => {
  const rates = defaultDrawRates();
  rates.starRates = { star5: 10, star4: 10, star3: 10 };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starRates, { star5: 10, star4: 10, star3: 10 });
  assert.equal(parsed.rates.generals.orange, 10);
  assert.equal(parsed.rates.generals.blue, 10);
});

test('star weights cannot all be zero', () => {
  const rates = defaultDrawRates();
  rates.starRates = { star5: 0, star4: 0, star3: 0 };
  assert.equal(normalizeDrawRates(rates).ok, false);
});

test('a missing four-star pity stays at 5 and a blank note keeps the default', () => {
  const rates = defaultDrawRates();
  delete rates.pityStar4;
  rates.rateNote = '   ';
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rates.pityStar4, 5);
  assert.match(parsed.rates.rateNote, /5抽必出紫色/);
});

test('missing star pools keep the current three groups', () => {
  const rates = defaultDrawRates();
  delete rates.starPools;
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starPools.star5.map((row) => row.targetId), ['liu-bei', 'xiang-yu', 'jiang-ziya']);
  assert.deepEqual(parsed.rates.starPools.star4.map((row) => row.targetId), ['zhou-wang', 'shang-yang', 'tian-dan', 'jing-ke']);
  assert.deepEqual(parsed.rates.starPools.star3.map((row) => row.targetId), ['deng-ai', 'shen-wansan']);
  assert.equal(parsed.rates.starPools.star5.every((row) => row.type === 'general' && row.amount === 1), true);
});

test('a general can sit in only one star pool', () => {
  const rates = defaultDrawRates();
  rates.starPools = {
    star5: ['liu-bei'],
    star4: ['liu-bei'],
    star3: [],
  };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /只能放在一个档位/);
});

test('repeated ids in one star pool add up the amount', () => {
  const rates = defaultDrawRates();
  rates.starPools = { star5: ['liu-bei', 'liu-bei', 'xiang-yu'], star4: [], star3: [] };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starPools.star5.map((row) => [row.targetId, row.amount]), [['liu-bei', 2], ['xiang-yu', 1]]);
});

test('a pool prize can be premium, a token, a skin or a disk', () => {
  const rates = defaultDrawRates();
  rates.starPools = {
    star5: [
      { type: 'premium', amount: 80 },
      { type: 'disk', amount: 1 },
    ],
    star4: [{ type: 'token', targetId: 'deng-ai', amount: 3 }],
    star3: [{ type: 'skin', targetName: '龙纹', amount: 1 }, { type: 'voucher', amount: 2 }, { type: 'frame', targetName: '金框', amount: 1 }],
  };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starPools.star5.map((row) => row.type), ['premium', 'disk']);
  assert.equal(parsed.rates.starPools.star4[0].targetName, '邓艾');
  assert.equal(parsed.rates.starPools.star3[0].targetId, '龙纹');
});

test('a pool amount above 999999 is rejected', () => {
  const rates = defaultDrawRates();
  rates.starPools = { star5: [{ type: 'premium', amount: 1000000 }], star4: [], star3: [] };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, false);
  assert.match(parsed.error, /1–999999/);
});

test('any lord in the roster can be a pool general', () => {
  const rates = defaultDrawRates();
  rates.starPools = {
    star5: [{ type: 'general', targetId: 'guan-yu', amount: 1 }],
    star4: [{ type: 'token', targetId: 'yi-yin', amount: 2 }],
    star3: [],
  };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rates.starPools.star5[0].targetId, 'guan-yu');
  assert.equal(parsed.rates.starPools.star5[0].targetName, '关羽');
  assert.equal(parsed.rates.starPools.star4[0].targetName, '伊尹');
});

test('a custom star pool is kept', () => {
  const rates = defaultDrawRates();
  rates.starPools = { star5: ['sun-wu'], star4: ['deng-ai'], star3: [] };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.deepEqual(parsed.rates.starPools.star5.map((row) => row.targetId), ['sun-wu']);
  assert.deepEqual(parsed.rates.starPools.star4.map((row) => row.targetId), ['deng-ai']);
  assert.deepEqual(parsed.rates.starPools.star3, []);
});

test('a custom rate note is kept', () => {
  const rates = defaultDrawRates();
  rates.pityStar4 = 8;
  rates.rateNote = '第一行\n第二行';
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.rates.pityStar4, 8);
  assert.equal(parsed.rates.rateNote, '第一行\n第二行');
});

test('a negative draw price is rejected', () => {
  const rates = defaultDrawRates();
  rates.costs = { single: -1, five: 390 };
  assert.equal(normalizeDrawRates(rates).ok, false);
});

test('normalize rejects an all-zero quality row', () => {
  const rates = defaultDrawRates();
  rates.npc = { N: 0, R: 0, SR: 0, SSR: 0 };
  const parsed = normalizeDrawRates(rates);
  assert.equal(parsed.ok, false);
});

test('pickWeightedId follows the weights', () => {
  const id = pickWeightedId([
    { id: 'N', weight: 0 },
    { id: 'SSR', weight: 1 },
  ], () => 0);
  assert.equal(id, 'SSR');
});
