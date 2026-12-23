import test from 'node:test';
import assert from 'node:assert/strict';
import { neutralCityClickClosesCityOps } from './neutralCityOpsClose.js';

test('城池操作面板开着时，点中立城应收起面板', () => {
  assert.equal(neutralCityClickClosesCityOps({ cityOpsOpen: true, neutral: true }), true);
});

test('城池操作面板没开时，点中立城不用关', () => {
  assert.equal(neutralCityClickClosesCityOps({ cityOpsOpen: false, neutral: true }), false);
});

test('点自己的城或别人的城，不因这次点击关掉城池操作面板', () => {
  assert.equal(neutralCityClickClosesCityOps({ cityOpsOpen: true, neutral: false }), false);
  assert.equal(neutralCityClickClosesCityOps({ cityOpsOpen: true }), false);
});

test('还在点地图完成操作时，点中立城先留着城池操作面板', () => {
  assert.equal(neutralCityClickClosesCityOps({ cityOpsOpen: true, neutral: true, mapHold: true }), false);
});
