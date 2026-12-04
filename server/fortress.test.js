import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeConfig } from './config-defaults.js';

test('堡垒规则缺省为建造 100、兵力 10、修复 50', () => {
  const config = normalizeConfig({}, {});
  assert.deepEqual(config.fortress, { buildMoney: 100, absorb: 10, repairMoney: 50 });
});

test('堡垒规则按整数夹到范围内', () => {
  const config = normalizeConfig({
    fortress: { buildMoney: -5, absorb: 20000, repairMoney: 12.6 },
  }, {});
  assert.deepEqual(config.fortress, { buildMoney: 0, absorb: 9999, repairMoney: 13 });
});
