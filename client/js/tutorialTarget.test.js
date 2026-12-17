import test from 'node:test';
import assert from 'node:assert/strict';
import { tutorialClicks, nextSub } from './tutorialTarget.js';

const ctx = { cityA: 'a', cityN: 'n', botId: 'bot', tagOpen: false };

test('四步各自只指向当前目标', () => {
  assert.equal(tutorialClicks('farm', 0, ctx).cityId, 'a');
  assert.equal(tutorialClicks('farm', 1, ctx).selector, '#cityInfoTools [data-city-view="build"]');
  assert.equal(tutorialClicks('farm', 2, ctx).selector, '[data-building-id="field"] [data-build-go]');
  assert.equal(tutorialClicks('recruit', 0, ctx).cityId, 'a');
  assert.equal(tutorialClicks('recruit', 0, { ...ctx, tagOpen: true }).selector, '#cityInfoTools [data-city-view="detail"]');
  assert.equal(tutorialClicks('recruit', 1, { ...ctx, tagOpen: true }).selector, '#recruitModalMask [data-recruit-confirm]');
  assert.equal(tutorialClicks('wait', 0, ctx).kind, 'none');
  assert.equal(tutorialClicks('march', 0, ctx).cityId, 'n');
  assert.equal(tutorialClicks('march', 3, ctx).selector, '#apSources [data-tutorial-troop="infantry"] .ap-stepper');
  assert.equal(tutorialClicks('march', 4, ctx).selector, '#apActionBtn');
  assert.equal(tutorialClicks('occupy', 0, ctx).kind, 'none');
  assert.match(tutorialClicks('cabinet', 2, ctx).selector, /data-id="bot"/);
  assert.equal(tutorialClicks('cabinet', 3, ctx).selector, '#playerActionMask [data-vassal-kind="invite"]');
  assert.equal(tutorialClicks('high', 0, { ...ctx, cityHigh: 'jy' }).cityId, 'jy');
  assert.equal(tutorialClicks('high', 2, ctx).selector, '#apTabCabinet');
  assert.equal(tutorialClicks('high', 3, ctx).selector, '#apActionBtn');
  assert.equal(tutorialClicks('own', 0, { ...ctx, cityHigh: 'jy' }).cityId, 'jy');
  assert.equal(tutorialClicks('own', 2, ctx).selector, '#apTabOwn');
  assert.equal(tutorialClicks('own', 5, ctx).selector, '#apActionBtn');
  assert.equal(tutorialClicks('highOccupy', 0, ctx).kind, 'none');
  assert.equal(tutorialClicks('finish', 0, ctx).kind, 'none');
});

test('点对了才进入下一步', () => {
  assert.equal(nextSub('farm', 0), 1);
  assert.equal(nextSub('farm', 2), 2);
  assert.equal(nextSub('wait', 0), 0);
});
