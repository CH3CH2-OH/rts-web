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

test('我的地图和规则列表带上玩家昵称', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /\/api\/workshop\/mine[\s\S]*?withAuthorName/);
  assert.match(source, /\/api\/workshop\/rules\/mine[\s\S]*?withAuthorName/);
  assert.match(source, /\/api\/workshop\/favorites[\s\S]*?withAuthorName/);
  assert.match(source, /\/api\/workshop\/rules\/favorites[\s\S]*?withAuthorName/);
});

test('工坊规则接口路径齐全', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /\/api\/workshop\/rules\/mine/);
  assert.match(source, /\/api\/workshop\/rules\/warehouse/);
  assert.match(source, /\/api\/workshop\/rules\/favorites/);
  assert.match(source, /\/api\/workshop\/rules/);
  assert.match(source, /workshopRuleDrafts/);
  assert.match(source, /最多保存 20 套规则/);
  assert.match(source, /请先到管理后台指定自创房间规则/);
});

test('仓库我的和收藏列表带上收藏数量', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /favoriteCountOf/);
  assert.match(source, /favoriteCount/);
  assert.match(source, /function warehouseRows\(\)[\s\S]*withFavoriteCount/);
  assert.match(source, /function ruleWarehouseRows\(\)[\s\S]*withFavoriteCount/);
  assert.match(source, /\/api\/workshop\/mine[\s\S]*withFavoriteCount/);
  assert.match(source, /\/api\/workshop\/rules\/mine[\s\S]*withFavoriteCount/);
  assert.match(source, /\/api\/workshop\/favorites[\s\S]*withFavoriteCount/);
  assert.match(source, /\/api\/workshop\/rules\/favorites[\s\S]*withFavoriteCount/);
});

test('发布接口收下描述和作者版本', () => {
  const source = fs.readFileSync(new URL('./features/workshop.js', import.meta.url), 'utf8');
  assert.match(source, /workshopPublishMetaError/);
  assert.match(source, /versionLabel/);
  assert.match(source, /description/);
});

test('后台可以只读列出玩家规则', () => {
  const source = fs.readFileSync(new URL('./features/admin.js', import.meta.url), 'utf8');
  assert.match(source, /\/workshop-rules/);
  assert.match(source, /workshopRuleDrafts/);
  assert.doesNotMatch(source, /workshop-rules[\s\S]{0,200}method === 'PUT'/);
});
