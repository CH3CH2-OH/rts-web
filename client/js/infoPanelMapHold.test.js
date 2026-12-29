import test from 'node:test';
import assert from 'node:assert/strict';
import { mapClickHoldsInfoPanels } from './infoPanelMapHold.js';

test('普通点地图会收起势力、进程、通知', () => {
  assert.equal(mapClickHoldsInfoPanels({}), false);
  assert.equal(mapClickHoldsInfoPanels(null), false);
});

test('军事面板正在选择攻打目标时，点地图不关这些面板', () => {
  assert.equal(mapClickHoldsInfoPanels({ attackTargetPicking: true }), true);
});

test('手机点地图会收起军事面板，电脑仍留给选目标', async () => {
  const hold = await import('./infoPanelMapHold.js');
  assert.equal(typeof hold.mapClickClosesAttackPanel, 'function');
  assert.equal(hold.mapClickClosesAttackPanel(true), true);
  assert.equal(hold.mapClickClosesAttackPanel(false), false);
});

test('其它需要点地图的操作进行中，点地图也不关这些面板', () => {
  for (const key of [
    'schemeCityPick',
    'daggerCityPick',
    'fortressPick',
    'reinforcePick',
    'retargetPick',
    'lordHexPick',
    'transportPick',
    'giftPick',
  ]) {
    assert.equal(mapClickHoldsInfoPanels({ [key]: true }), true, key);
  }
});
