import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('工坊模块已登记', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /features\/workshop\.js/);
  assert.match(source, /workshop\.wsHandlers/);
  assert.match(source, /workshop\.httpClaims/);
  assert.match(source, /workshop\.handleHttp/);
});

test('工坊模块不改素材、不收背景', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /\/api\/workshop/);
  assert.doesNotMatch(source, /map-assets/);
  assert.match(source, /background.*=.*''/);
});

test('公共仓库带上作者昵称', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /hit\.user\.name/);
});
