import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('大厅列表和房间号查找都排除教学房', () => {
  const source = fs.readFileSync(new URL('./features/rooms.js', import.meta.url), 'utf8');
  assert.match(source, /origin !== 'tutorial'/);
  assert.match(source, /function openTutorialRoom/);
});

test('教学模块已登记', () => {
  const source = fs.readFileSync(new URL('./index.js', import.meta.url), 'utf8');
  assert.match(source, /features\/tutorial\.js/);
  assert.match(source, /tutorial\.wsHandlers/);
  assert.match(source, /tutorial\.handleHttp/);
});
