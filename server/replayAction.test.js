import test from 'node:test';
import assert from 'node:assert/strict';
import { replayActionText } from './replayFormat.js';

test('出兵、建造、购买、计谋各有一句固定文案', () => {
  assert.equal(replayActionText('attack', { from: '甲城', to: '乙城', troops: 100 }), '从甲城向乙城出兵 100');
  assert.equal(replayActionText('build', { name: '农田' }), '建造农田');
  assert.equal(replayActionText('demolish', { name: '农田' }), '拆除农田');
  assert.equal(replayActionText('buy', { name: '粮', qty: 2 }), '购买粮 2 份');
  assert.equal(replayActionText('scheme', { name: '放火' }), '使用计谋放火');
  assert.equal(replayActionText('recall', { troops: 12 }), '召回 12 兵');
  assert.equal(replayActionText('tax', { name: '乙', money: 10, food: 20 }), '把乙的钱税率设为 10、粮税率设为 20');
  assert.equal(replayActionText('recruit', { city: '甲城', troops: 30 }), '在甲城招兵 30');
  assert.equal(replayActionText('transport', { from: '甲城', to: '乙城' }), '从甲城向乙城运输');
  assert.equal(replayActionText('trade', { name: '乙' }), '与乙达成交易');
  assert.equal(replayActionText('vassal', { name: '乙', choice: '附庸' }), '对乙选择附庸');
  assert.equal(replayActionText('fortress', {}), '建造堡垒');
  assert.equal(replayActionText('estate', { name: '农庄' }), '建造农庄');
});
