import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('房间座位卡片在随机主公时仍能取到玩家头像函数', () => {
  const src = fs.readFileSync(new URL('./modules/seatCard.js', import.meta.url), 'utf8');
  const imports = src.slice(0, src.indexOf('const flipped'));
  const card = src.slice(src.indexOf('export function createRoomSeatCard'), src.indexOf('function emptySeatAvatar'));
  assert.match(card, /lordName/);
  assert.match(card, /avatarOf\(seat\)|applyAvatar\(/);
  if (/\bavatarOf\(/.test(card)) {
    assert.match(imports, /\bavatarOf\b/);
  }
});
